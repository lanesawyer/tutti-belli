import {
  db,
  eq,
  or,
  and,
  ne,
  not,
  inArray,
  sql,
  alias,
  exists,
  Ensemble,
  EnsembleMember,
  EnsembleInvite,
  EnsembleLink,
  Group,
  GroupMembership,
  MemberPart,
  Part,
  Season,
  SeasonMembership,
  User,
  runBatch,
} from "@db";
import type { BatchItem } from "drizzle-orm/batch";
import { canManageEnsemble, isSiteAdmin } from "./permissions";
import { deleteImage } from "./storage";
import { hashPassword, passwordResetTokenInsert, personNameError } from "./auth";
import { getEnsembleUrlId } from "./slug";

/**
 * Look up an ensemble by either its slug or its UUID id. An ID wins over a slug that looks the same.
 */
export async function getEnsembleBySlugOrId(slugOrId: string) {
  const matches = await db
    .select()
    .from(Ensemble)
    .where(or(eq(Ensemble.slug, slugOrId), eq(Ensemble.id, slugOrId)))
    .all();
  return matches.find((e) => e.id === slugOrId) ?? matches[0] ?? null;
}

/**
 * Fetch the EnsembleMember record for a given user in a given ensemble, or null if not a member.
 */
export async function getEnsembleMembership(ensembleId: string, userId: string) {
  return (
    (await db
      .select()
      .from(EnsembleMember)
      .where(and(eq(EnsembleMember.ensembleId, ensembleId), eq(EnsembleMember.userId, userId)))
      .get()) ?? null
  );
}

/**
 * Fetch membership and derive isAdmin for a user in an ensemble.
 * Returns null if the user has no access: not a site admin, and not an active member.
 * Pending members only get access with `allowPending`, for the page that tells them they're waiting.
 */
export async function getEnsembleAccess(
  user: { id: string; role: string },
  ensembleId: string,
  { allowPending = false } = {},
) {
  const membership = await getEnsembleMembership(ensembleId, user.id);
  if (!isSiteAdmin(user)) {
    if (!membership) return null;
    if (membership.status !== "active" && !allowPending) return null;
  }
  const isAdmin = canManageEnsemble(user, membership);
  return { membership, isAdmin };
}

/** The parts of a page's `Astro` that say who asked for what. */
interface PageRequest {
  locals: Pick<App.Locals, "user">;
  params: Record<string, string | undefined>;
  request: Request;
  url: URL;
}

/** What `loadEnsemblePage` gives a page that may be shown. `EnsemblePageLayout` takes it as is. */
export type EnsemblePage = Exclude<
  Awaited<ReturnType<typeof loadEnsemblePage>>,
  { response: Response }
>;

/**
 * The checks every page under /ensembles/[id] starts with. Pass it `Astro`. Returns a `response` to send instead
 * of the page when the ensemble doesn't exist or the viewer can't see it (both redirect to
 * /ensembles, so the answer doesn't reveal which ensembles exist), when a GET used a URL other
 * than the canonical one, or when `adminOnly` is set and the viewer isn't an admin.
 */
export async function loadEnsemblePage(
  { locals, params, request, url }: PageRequest,
  { allowPending = false, adminOnly = false } = {},
) {
  const user = locals.user!; // The middleware sends anyone signed out to /login.
  const id = params.id;
  const ensemble = id ? await getEnsembleBySlugOrId(id) : null;
  const access = ensemble && (await getEnsembleAccess(user, ensemble.id, { allowPending }));
  if (!ensemble || !access) return { response: redirect("/ensembles") };

  const canonicalId = getEnsembleUrlId(ensemble);
  if (request.method === "GET" && id !== canonicalId) {
    return {
      response: redirect(
        url.pathname.replace(`/ensembles/${id}`, `/ensembles/${canonicalId}`),
        301,
      ),
    };
  }
  if (adminOnly && !access.isAdmin) {
    return { response: new Response("Unauthorized", { status: 403 }) };
  }
  return { user, ensemble, canonicalId, ...access };
}

/** The checks of a download for ensemble admins. Pass it the route's context. */
export async function loadEnsembleForAdmin({
  locals,
  params,
}: Pick<PageRequest, "locals" | "params">) {
  const refuse = (message: string, status: number) => ({
    ensemble: null,
    response: new Response(message, { status }),
  });
  const user = locals.user;
  if (!user) return refuse("Unauthorized", 401);

  const ensemble = params.id ? await getEnsembleBySlugOrId(params.id) : null;
  if (!ensemble) return refuse("Not found", 404);

  const access = await getEnsembleAccess(user, ensemble.id);
  if (!access?.isAdmin) return refuse("Forbidden", 403);
  return { ensemble, response: null };
}

function redirect(location: string, status = 302) {
  return new Response(null, { status, headers: { Location: location } });
}

/**
 * Look up an invite by code (case-insensitive). Returns null if not found.
 */
export async function getInviteByCode(code: string) {
  return (
    (await db
      .select()
      .from(EnsembleInvite)
      .where(eq(EnsembleInvite.code, code.toUpperCase()))
      .get()) ?? null
  );
}

/**
 * Look up the ensemble associated with an invite code. Returns null if the code is invalid.
 */
export async function getEnsembleByInviteCode(code: string) {
  const invite = await getInviteByCode(code);
  if (!invite) return null;
  return (await db.select().from(Ensemble).where(eq(Ensemble.id, invite.ensembleId)).get()) ?? null;
}

/**
 * Get all links for an ensemble, ordered by sortOrder then createdAt.
 */
export async function getEnsembleLinks(ensembleId: string) {
  return await db
    .select()
    .from(EnsembleLink)
    .where(eq(EnsembleLink.ensembleId, ensembleId))
    .orderBy(EnsembleLink.sortOrder, EnsembleLink.createdAt)
    .all();
}

/**
 * Check if a slug is taken by another ensemble. Returns true if taken.
 */
export async function isSlugTaken(slug: string, excludeId: string): Promise<boolean> {
  const conflict = await db
    .select({ id: Ensemble.id })
    .from(Ensemble)
    .where(and(eq(Ensemble.slug, slug), ne(Ensemble.id, excludeId)))
    .get();
  return !!conflict;
}

/**
 * Update ensemble fields.
 */
export async function updateEnsemble(
  ensembleId: string,
  data: {
    name: string;
    slug: string | null;
    description: string | null;
    discordLink: string | null;
    discordWebhookUrl: string | null;
    codeOfConduct: string | null;
    imageUrl?: string | null;
    checkInStartMinutes: number;
    checkInEndMinutes: number;
    timezone?: string;
  },
) {
  const before = await db
    .select({ imageUrl: Ensemble.imageUrl })
    .from(Ensemble)
    .where(eq(Ensemble.id, ensembleId))
    .get();
  await db.update(Ensemble).set(data).where(eq(Ensemble.id, ensembleId));
  if (data.imageUrl !== undefined && before?.imageUrl !== data.imageUrl)
    await deleteImage(before?.imageUrl);
}

/**
 * Add a link to an ensemble.
 */
export async function addEnsembleLink(
  ensembleId: string,
  label: string,
  url: string,
  sortOrder: number,
) {
  await db.insert(EnsembleLink).values({
    id: crypto.randomUUID(),
    ensembleId,
    label,
    url,
    sortOrder,
  });
}

/**
 * Delete a link from an ensemble (scoped to ensemble for safety).
 */
export async function deleteEnsembleLink(linkId: string, ensembleId: string) {
  await db
    .delete(EnsembleLink)
    .where(and(eq(EnsembleLink.id, linkId), eq(EnsembleLink.ensembleId, ensembleId)));
}

/**
 * Get all active members (with user info and membership details) for an ensemble.
 */
export async function getEnsembleMembersWithUsers(ensembleId: string) {
  return await db
    .select({
      id: User.id,
      name: User.name,
      email: User.email,
      avatarUrl: User.avatarUrl,
      role: EnsembleMember.role,
      status: EnsembleMember.status,
      joinedAt: EnsembleMember.joinedAt,
      membershipId: EnsembleMember.id,
    })
    .from(EnsembleMember)
    .innerJoin(User, eq(EnsembleMember.userId, User.id))
    .where(and(eq(EnsembleMember.ensembleId, ensembleId), eq(EnsembleMember.status, "active")))
    .all();
}

/**
 * Get all parts for an ensemble, sorted by sortOrder.
 */
export async function getEnsembleParts(ensembleId: string) {
  const parts = await db.select().from(Part).where(eq(Part.ensembleId, ensembleId)).all();
  return parts.sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Get MemberPart assignments for a set of membership IDs.
 */
export async function getMemberPartAssignments(membershipIds: string[]) {
  if (membershipIds.length === 0) return [];
  return await db
    .select()
    .from(MemberPart)
    .where(inArray(MemberPart.membershipId, membershipIds))
    .all();
}

export const LAST_ADMIN_MESSAGE = "An ensemble needs at least one admin.";

/** Matches any membership except its ensemble's only active admin. */
function notLastAdmin() {
  const other = alias(EnsembleMember, "other");
  return or(
    ne(EnsembleMember.role, "admin"),
    ne(EnsembleMember.status, "active"),
    exists(
      db
        .select({ id: other.id })
        .from(other)
        .where(
          and(
            eq(other.ensembleId, EnsembleMember.ensembleId),
            ne(other.id, EnsembleMember.id),
            eq(other.role, "admin"),
            eq(other.status, "active"),
          ),
        ),
    ),
  );
}

/** True when the user is the only active admin of at least one ensemble. */
export async function isLastAdminOfAnEnsemble(userId: string): Promise<boolean> {
  const membership = await db
    .select({ id: EnsembleMember.id })
    .from(EnsembleMember)
    .where(and(eq(EnsembleMember.userId, userId), not(notLastAdmin()!)))
    .get();
  return membership !== undefined;
}

/**
 * Remove a member from an ensemble.
 * Returns false when nothing was removed, including when they are the ensemble's last admin.
 */
export async function removeMember(membershipId: string): Promise<boolean> {
  const result = await db
    .delete(EnsembleMember)
    .where(and(eq(EnsembleMember.id, membershipId), notLastAdmin()));
  return result.rowsAffected > 0;
}

/**
 * Set the role of a member.
 */
/**
 * Returns false when nothing changed: only an active membership can be made admin, and the
 * ensemble's last admin can't be made a member.
 */
export async function setMemberRole(
  membershipId: string,
  role: "admin" | "member",
): Promise<boolean> {
  const result = await db
    .update(EnsembleMember)
    .set({ role })
    .where(
      and(
        eq(EnsembleMember.id, membershipId),
        role === "admin" ? eq(EnsembleMember.status, "active") : notLastAdmin(),
      ),
    );
  return result.rowsAffected > 0;
}

export type JoinResult = { ok: true; ensembleId: string } | { ok: false; error: string };

/**
 * Attempt to join an ensemble using an invite code.
 * Validates the code, expiry, code-of-conduct agreement, and duplicate membership.
 * On success, inserts a pending EnsembleMember and returns the ensembleId.
 */
/**
 * Get all ensembles a user is a member of (with role info).
 */
export async function getUserEnsembles(userId: string) {
  return await db
    .select({
      id: Ensemble.id,
      slug: Ensemble.slug,
      name: Ensemble.name,
      description: Ensemble.description,
      role: EnsembleMember.role,
      status: EnsembleMember.status,
      joinedAt: EnsembleMember.joinedAt,
    })
    .from(EnsembleMember)
    .innerJoin(Ensemble, eq(EnsembleMember.ensembleId, Ensemble.id))
    .where(eq(EnsembleMember.userId, userId))
    .all();
}

/**
 * Get the currently active season for an ensemble, or null if none.
 */
export async function getActiveSeasonForEnsemble(ensembleId: string) {
  return (
    (await db
      .select()
      .from(Season)
      .where(and(eq(Season.ensembleId, ensembleId), eq(Season.isActive, 1)))
      .get()) ?? null
  );
}

/**
 * Get all active members (with user info) for an ensemble.
 */
export async function getActiveEnsembleMembers(ensembleId: string) {
  return await db
    .select({ id: User.id, name: User.name, avatarUrl: User.avatarUrl })
    .from(EnsembleMember)
    .innerJoin(User, eq(EnsembleMember.userId, User.id))
    .where(and(eq(EnsembleMember.ensembleId, ensembleId), eq(EnsembleMember.status, "active")))
    .all();
}

export async function joinEnsembleWithCode(
  userId: string,
  code: string,
  agreedToCodeOfConduct: boolean,
): Promise<JoinResult> {
  const invite = await getInviteByCode(code);
  if (!invite) return { ok: false, error: "Invalid invite code" };
  if (invite.expiresAt && new Date(invite.expiresAt) < new Date()) {
    return { ok: false, error: "This invite code has expired" };
  }

  const ensemble =
    (await db.select().from(Ensemble).where(eq(Ensemble.id, invite.ensembleId)).get()) ?? null;

  if (ensemble?.codeOfConduct && !agreedToCodeOfConduct) {
    return { ok: false, error: "You must agree to the code of conduct to join this ensemble" };
  }

  const existing = await getEnsembleMembership(invite.ensembleId, userId);
  if (existing) return { ok: false, error: "You are already a member of this ensemble" };

  const inserted = await db
    .insert(EnsembleMember)
    .values({
      id: crypto.randomUUID(),
      ensembleId: invite.ensembleId,
      userId,
      role: "member",
      status: "pending",
      agreedToCodeOfConductAt: ensemble?.codeOfConduct ? new Date() : null,
    })
    .onConflictDoNothing({ target: [EnsembleMember.ensembleId, EnsembleMember.userId] })
    .returning({ id: EnsembleMember.id });
  if (inserted.length === 0)
    return { ok: false, error: "You are already a member of this ensemble" };

  return { ok: true, ensembleId: invite.ensembleId };
}

export async function getMembershipById(membershipId: string) {
  return (
    (await db.select().from(EnsembleMember).where(eq(EnsembleMember.id, membershipId)).get()) ??
    null
  );
}

/**
 * Activate a pending membership and add the member to the ensemble's active season, if any.
 * Returns false if the membership doesn't exist.
 */
export async function approveMember(membershipId: string): Promise<boolean> {
  const membership = await getMembershipById(membershipId);
  if (!membership) return false;

  const activeSeason = await getActiveSeasonForEnsemble(membership.ensembleId);
  await runBatch([
    db.update(EnsembleMember).set({ status: "active" }).where(eq(EnsembleMember.id, membershipId)),
    ...seasonMembershipInsert(activeSeason?.id, membership.userId),
  ]);
  return true;
}

function seasonMembershipInsert(seasonId: string | undefined, userId: string) {
  return seasonId
    ? [
        db
          .insert(SeasonMembership)
          .values({ id: crypto.randomUUID(), seasonId, userId })
          .onConflictDoNothing(),
      ]
    : [];
}

/** How long the set-password link for a newly added account stays valid. */
export const NEW_ACCOUNT_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type AddMemberResult =
  | { type: "added"; userId: string; name: string }
  | { type: "created"; userId: string; name: string; setPasswordToken: string }
  | { type: "error"; message: string };

/**
 * Adds someone to an ensemble as an active member, creating their account first if the email
 * is new. A new account has no usable password; the returned token lets them set one.
 */
export async function addMemberByEmail(
  ensembleId: string,
  input: { name: string; email: string; role: "admin" | "member" },
): Promise<AddMemberResult> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();

  let user = await db
    .select({ id: User.id, name: User.name })
    .from(User)
    .where(sql`lower(${User.email}) = ${email}`)
    .get();

  const existing = user ? await getEnsembleMembership(ensembleId, user.id) : null;
  if (user && existing?.status === "active") {
    return { type: "error", message: `${user.name} is already a member of this ensemble.` };
  }

  const writes: BatchItem<"sqlite">[] = [];
  let setPasswordToken: string | null = null;
  if (!user) {
    if (!name)
      return { type: "error", message: "A name is required for someone without an account." };
    const nameError = personNameError(name);
    if (nameError) return { type: "error", message: nameError };
    const id = crypto.randomUUID();
    writes.push(
      db
        .insert(User)
        .values({ id, email, name, passwordHash: await hashPassword(crypto.randomUUID()) }),
    );
    const reset = passwordResetTokenInsert(id, NEW_ACCOUNT_LINK_TTL_MS);
    writes.push(reset.insert);
    setPasswordToken = reset.token;
    user = { id, name };
  }

  const activeSeason = await getActiveSeasonForEnsemble(ensembleId);
  writes.push(
    db
      .insert(EnsembleMember)
      .values({
        id: crypto.randomUUID(),
        ensembleId,
        userId: user.id,
        role: input.role,
        status: "active",
      })
      .onConflictDoUpdate({
        target: [EnsembleMember.ensembleId, EnsembleMember.userId],
        set: { role: input.role, status: "active" },
        setWhere: ne(EnsembleMember.status, "active"),
      }),
    ...seasonMembershipInsert(activeSeason?.id, user.id),
  );
  await runBatch(writes);

  return setPasswordToken
    ? { type: "created", userId: user.id, name: user.name, setPasswordToken }
    : { type: "added", userId: user.id, name: user.name };
}

export async function getPendingMembers(ensembleId: string) {
  return await db
    .select({
      id: User.id,
      name: User.name,
      email: User.email,
      avatarUrl: User.avatarUrl,
      joinedAt: EnsembleMember.joinedAt,
      membershipId: EnsembleMember.id,
    })
    .from(EnsembleMember)
    .innerJoin(User, eq(EnsembleMember.userId, User.id))
    .where(and(eq(EnsembleMember.ensembleId, ensembleId), eq(EnsembleMember.status, "pending")))
    .all();
}

export async function getEnsembleInvites(ensembleId: string) {
  return await db
    .select()
    .from(EnsembleInvite)
    .where(eq(EnsembleInvite.ensembleId, ensembleId))
    .all();
}

export async function createInvite(ensembleId: string, code: string, createdBy: string) {
  await db.insert(EnsembleInvite).values({ id: crypto.randomUUID(), ensembleId, code, createdBy });
}

export async function deleteInvite(inviteId: string, ensembleId: string) {
  await db
    .delete(EnsembleInvite)
    .where(and(eq(EnsembleInvite.id, inviteId), eq(EnsembleInvite.ensembleId, ensembleId)));
}

export async function addPart(ensembleId: string, name: string, sortOrder: number) {
  await db.insert(Part).values({ id: crypto.randomUUID(), ensembleId, name, sortOrder });
}

export async function editPart(
  partId: string,
  ensembleId: string,
  name: string,
  sortOrder: number,
) {
  await db
    .update(Part)
    .set({ name, sortOrder })
    .where(and(eq(Part.id, partId), eq(Part.ensembleId, ensembleId)));
}

/** Deletes a part, unless members are still assigned to it. */
export async function deletePart(
  partId: string,
  ensembleId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const assigned = await db
    .select({ id: MemberPart.id })
    .from(MemberPart)
    .where(eq(MemberPart.partId, partId))
    .get();
  if (assigned)
    return { ok: false, error: "Cannot delete a part that has members assigned to it." };
  await db.delete(Part).where(and(eq(Part.id, partId), eq(Part.ensembleId, ensembleId)));
  return { ok: true };
}

/**
 * Active members with their part assignments and groups, for the ensemble dashboard.
 * Group memberships are limited to this ensemble's groups.
 */
export async function getEnsembleMembersOverview(ensembleId: string) {
  const members = await getEnsembleMembersWithUsers(ensembleId);
  const parts = await getEnsembleParts(ensembleId);
  const memberParts = await getMemberPartAssignments(members.map((m) => m.membershipId));
  const groups = await db.select().from(Group).where(eq(Group.ensembleId, ensembleId)).all();
  const groupMemberships =
    groups.length > 0
      ? await db
          .select({ groupId: GroupMembership.groupId, userId: GroupMembership.userId })
          .from(GroupMembership)
          .where(
            inArray(
              GroupMembership.groupId,
              groups.map((g) => g.id),
            ),
          )
          .all()
      : [];
  return { members, parts, memberParts, groups, groupMemberships };
}

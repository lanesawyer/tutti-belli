import {
  db,
  eq,
  and,
  asc,
  desc,
  inArray,
  Audition,
  AuditionSignup,
  EnsembleMember,
  Song,
  User,
} from "@db";
import { UserError } from "./errors";
import { getEnsembleTimezone } from "./events";
import { zonedTimeToInstant } from "./timezone";

type AuditionRow = typeof Audition.$inferSelect;

/** When signups stop by themselves: at the deadline or when the audition starts, whichever is first. */
export function signupCutoff(
  audition: Pick<AuditionRow, "signupDeadline" | "scheduledAt">,
): Date | null {
  const { signupDeadline, scheduledAt } = audition;
  if (!signupDeadline || !scheduledAt) return signupDeadline ?? scheduledAt;
  return signupDeadline < scheduledAt ? signupDeadline : scheduledAt;
}

/** Open for signups: not closed by an admin, and not past the cutoff. */
export function isAcceptingSignups(
  audition: Pick<AuditionRow, "status" | "signupDeadline" | "scheduledAt">,
  now = new Date(),
): boolean {
  const cutoff = signupCutoff(audition);
  return audition.status === "open" && (!cutoff || cutoff > now);
}

const RESULTS_ON_DASHBOARD_MS = 14 * 24 * 60 * 60 * 1000;

/** Worth showing on the dashboard: not closed yet, or its results were posted in the last two weeks. */
export function isCurrentAudition(
  audition: Pick<AuditionRow, "status" | "closedAt">,
  now = new Date(),
): boolean {
  if (audition.status === "open") return true;
  return (
    !!audition.closedAt && now.getTime() - audition.closedAt.getTime() < RESULTS_ON_DASHBOARD_MS
  );
}

export interface AuditionSignupView {
  id: string;
  userId: string;
  name: string;
  selected: boolean;
}

export interface AuditionView extends AuditionRow {
  songName: string | null;
  acceptingSignups: boolean;
  signupCount: number;
  mySignup: AuditionSignupView | null;
  /** Every signup for admins; for members, only the selected ones once the audition is closed. */
  signups: AuditionSignupView[];
}

/**
 * Auditions in an ensemble, newest first, optionally only those for one song. Members don't see
 * who else signed up, only the results after an admin closes the audition. Signups of people who
 * are no longer active members are left out.
 */
export async function getAuditions(params: {
  ensembleId: string;
  userId: string;
  isAdmin: boolean;
  songId?: string;
}): Promise<AuditionView[]> {
  const { ensembleId, userId, isAdmin, songId } = params;
  const rows = await db
    .select({ audition: Audition, songName: Song.name })
    .from(Audition)
    .leftJoin(Song, eq(Audition.songId, Song.id))
    .where(
      songId
        ? and(eq(Audition.ensembleId, ensembleId), eq(Audition.songId, songId))
        : eq(Audition.ensembleId, ensembleId),
    )
    .orderBy(desc(Audition.createdAt))
    .all();
  if (rows.length === 0) return [];

  const signups = await db
    .select({
      id: AuditionSignup.id,
      auditionId: AuditionSignup.auditionId,
      userId: AuditionSignup.userId,
      name: User.name,
      selected: AuditionSignup.selected,
    })
    .from(AuditionSignup)
    .innerJoin(User, eq(AuditionSignup.userId, User.id))
    .innerJoin(
      EnsembleMember,
      and(
        eq(EnsembleMember.userId, AuditionSignup.userId),
        eq(EnsembleMember.ensembleId, ensembleId),
        eq(EnsembleMember.status, "active"),
      ),
    )
    .where(
      inArray(
        AuditionSignup.auditionId,
        rows.map((r) => r.audition.id),
      ),
    )
    .orderBy(asc(AuditionSignup.createdAt), asc(User.name))
    .all();

  const now = new Date();
  return rows.map(({ audition, songName }) => {
    const forAudition = signups
      .filter((s) => s.auditionId === audition.id)
      .map(({ id, userId, name, selected }) => ({ id, userId, name, selected }));
    const visible = isAdmin
      ? forAudition
      : audition.status === "closed"
        ? forAudition.filter((s) => s.selected)
        : [];
    return {
      ...audition,
      songName,
      acceptingSignups: isAcceptingSignups(audition, now),
      signupCount: forAudition.length,
      mySignup: forAudition.find((s) => s.userId === userId) ?? null,
      signups: visible,
    };
  });
}

export interface AuditionInput {
  title: string;
  description?: string;
  songId?: string;
  date?: string;
  time?: string;
  location?: string;
  deadlineDate?: string;
  deadlineTime?: string;
}

async function toColumns(ensembleId: string, input: AuditionInput) {
  if (!input.date !== !input.time) {
    throw new UserError("Enter both a date and a start time for the audition, or neither.");
  }
  if (input.deadlineTime && !input.deadlineDate) {
    throw new UserError("Enter a date for the signup deadline, or clear its time.");
  }
  const timeZone = await getEnsembleTimezone(ensembleId);
  const scheduledAt =
    input.date && input.time ? zonedTimeToInstant(input.date, input.time, timeZone) : null;
  const signupDeadline = input.deadlineDate
    ? zonedTimeToInstant(input.deadlineDate, input.deadlineTime || "23:59", timeZone)
    : null;
  return {
    title: input.title.trim(),
    description: input.description?.trim() || null,
    songId: input.songId || null,
    scheduledAt,
    location: input.location?.trim() || null,
    signupDeadline,
  };
}

export async function createAudition(ensembleId: string, input: AuditionInput): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(Audition).values({ id, ensembleId, ...(await toColumns(ensembleId, input)) });
  return id;
}

export async function editAudition(
  auditionId: string,
  ensembleId: string,
  input: AuditionInput,
): Promise<void> {
  await db
    .update(Audition)
    .set(await toColumns(ensembleId, input))
    .where(eq(Audition.id, auditionId));
}

export async function setAuditionStatus(
  auditionId: string,
  status: "open" | "closed",
): Promise<void> {
  await db
    .update(Audition)
    .set({ status, closedAt: status === "closed" ? new Date() : null })
    .where(eq(Audition.id, auditionId));
}

export async function deleteAudition(auditionId: string): Promise<void> {
  await db.delete(Audition).where(eq(Audition.id, auditionId));
}

/** Adds the user even when signups are closed. Does nothing if they are already signed up. */
export async function addSignup(auditionId: string, userId: string): Promise<void> {
  await db
    .insert(AuditionSignup)
    .values({ id: crypto.randomUUID(), auditionId, userId })
    .onConflictDoNothing({ target: [AuditionSignup.auditionId, AuditionSignup.userId] });
}

/** Signs the user up, while signups are open. */
export async function signUpForAudition(
  auditionId: string,
  userId: string,
): Promise<{ type: "success" } | { type: "error"; message: string }> {
  const audition = await db.select().from(Audition).where(eq(Audition.id, auditionId)).get();
  if (!audition || !isAcceptingSignups(audition)) {
    return { type: "error", message: "Signups for this audition are closed." };
  }
  await addSignup(auditionId, userId);
  return { type: "success" };
}

export async function withdrawFromAudition(
  auditionId: string,
  userId: string,
): Promise<{ type: "success" } | { type: "error"; message: string }> {
  const audition = await db
    .select({ status: Audition.status })
    .from(Audition)
    .where(eq(Audition.id, auditionId))
    .get();
  if (!audition || audition.status === "closed") {
    return {
      type: "error",
      message: "This audition is closed. Ask an ensemble admin to remove you.",
    };
  }
  await db
    .delete(AuditionSignup)
    .where(and(eq(AuditionSignup.auditionId, auditionId), eq(AuditionSignup.userId, userId)));
  return { type: "success" };
}

export async function setSignupSelected(signupId: string, selected: boolean): Promise<void> {
  await db.update(AuditionSignup).set({ selected }).where(eq(AuditionSignup.id, signupId));
}

export async function removeSignup(signupId: string): Promise<void> {
  await db.delete(AuditionSignup).where(eq(AuditionSignup.id, signupId));
}

export async function getAuditionSongOptions(ensembleId: string) {
  return db
    .select({ id: Song.id, name: Song.name })
    .from(Song)
    .where(eq(Song.ensembleId, ensembleId))
    .orderBy(asc(Song.name))
    .all();
}

import {
  db,
  eq,
  and,
  or,
  Arrangement,
  ArrangementComment,
  ArrangementVersion,
  Ensemble,
  EnsembleMember,
  GroupMembership,
  User,
} from "@db";
import { sendArrangementEmail } from "./email";
import { getEnsembleUrlId } from "./slug";

type Contact = { id: string; name: string; email: string };

export type ArrangementEvent =
  | { type: "submitted" }
  | { type: "version"; notes: string | null }
  | { type: "feedback"; content: string }
  | { type: "approved" }
  | { type: "declined"; reason: string }
  | { type: "reopened" };

/** The ensemble's own reviewers: active admins, and active members in its review group. */
export async function getArrangementReviewers(ensembleId: string): Promise<Contact[]> {
  return db
    .selectDistinct({ id: User.id, name: User.name, email: User.email })
    .from(EnsembleMember)
    .innerJoin(User, eq(EnsembleMember.userId, User.id))
    .innerJoin(Ensemble, eq(EnsembleMember.ensembleId, Ensemble.id))
    .leftJoin(
      GroupMembership,
      and(
        eq(GroupMembership.groupId, Ensemble.arrangementReviewGroupId),
        eq(GroupMembership.userId, User.id),
      ),
    )
    .where(
      and(
        eq(EnsembleMember.ensembleId, ensembleId),
        eq(EnsembleMember.status, "active"),
        or(eq(EnsembleMember.role, "admin"), eq(GroupMembership.userId, User.id)),
      ),
    )
    .all();
}

/** The submitter, unless they have left the ensemble and can no longer open the arrangement. */
async function getSubmitter(arrangementId: string): Promise<Contact[]> {
  return db
    .select({ id: User.id, name: User.name, email: User.email })
    .from(Arrangement)
    .innerJoin(User, eq(Arrangement.submittedBy, User.id))
    .leftJoin(
      EnsembleMember,
      and(
        eq(EnsembleMember.ensembleId, Arrangement.ensembleId),
        eq(EnsembleMember.userId, User.id),
      ),
    )
    .where(
      and(
        eq(Arrangement.id, arrangementId),
        or(eq(EnsembleMember.status, "active"), eq(User.role, "admin")),
      ),
    )
    .all();
}

async function getCommenterIds(arrangementId: string): Promise<Set<string | null>> {
  const rows = await db
    .selectDistinct({ userId: ArrangementComment.userId })
    .from(ArrangementComment)
    .innerJoin(ArrangementVersion, eq(ArrangementComment.versionId, ArrangementVersion.id))
    .where(eq(ArrangementVersion.arrangementId, arrangementId))
    .all();
  return new Set(rows.map((row) => row.userId));
}

async function getRecipients(
  event: ArrangementEvent,
  arrangement: { id: string; ensembleId: string },
  actorId: string,
): Promise<Contact[]> {
  const others = (contacts: Contact[]) => [
    ...new Map(contacts.filter((c) => c.id !== actorId).map((c) => [c.id, c])).values(),
  ];
  const reviewers = () => getArrangementReviewers(arrangement.ensembleId);

  switch (event.type) {
    case "submitted":
      return others(await reviewers());
    case "version":
      return others([...(await getSubmitter(arrangement.id)), ...(await reviewers())]);
    case "feedback": {
      // The people already in the conversation; before there is one, everyone who reviews.
      const [submitter, all, commenters] = await Promise.all([
        getSubmitter(arrangement.id),
        reviewers(),
        getCommenterIds(arrangement.id),
      ]);
      const involved = others([...submitter, ...all.filter((r) => commenters.has(r.id))]);
      return involved.length > 0 ? involved : others(all);
    }
    case "approved":
    case "declined":
    case "reopened":
      return others(await getSubmitter(arrangement.id));
  }
}

/**
 * Emails whoever should hear about something that just happened to an arrangement, never the
 * person who did it. The change is already saved, so a failure here is only logged, and the
 * sending itself isn't awaited.
 */
export async function notifyArrangementEvent(
  arrangementId: string,
  actorId: string,
  event: ArrangementEvent,
): Promise<void> {
  try {
    const [row, actor] = await Promise.all([
      db
        .select({
          arrangement: Arrangement,
          ensemble: { id: Ensemble.id, name: Ensemble.name, slug: Ensemble.slug },
        })
        .from(Arrangement)
        .innerJoin(Ensemble, eq(Arrangement.ensembleId, Ensemble.id))
        .where(eq(Arrangement.id, arrangementId))
        .get(),
      db.select({ name: User.name }).from(User).where(eq(User.id, actorId)).get(),
    ]);
    if (!row || !actor) return;

    const recipients = await getRecipients(event, row.arrangement, actorId);
    sendArrangementEmail(recipients, {
      ensembleName: row.ensemble.name,
      path: `/ensembles/${encodeURIComponent(getEnsembleUrlId(row.ensemble))}/arrangements/${arrangementId}`,
      title: row.arrangement.title,
      actorName: actor.name,
      event,
    }).catch((error) => console.error(`Arrangement email threw for ${arrangementId}:`, error));
  } catch (error) {
    console.error(`Failed to notify about arrangement ${arrangementId}:`, error);
  }
}

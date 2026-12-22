import { db, eq, and, or, Ensemble, EnsembleMember, GroupMembership, User } from "@db";

export type Contact = { id: string; name: string; email: string };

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

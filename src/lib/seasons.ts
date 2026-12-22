import {
  db,
  eq,
  and,
  desc,
  Season,
  SeasonMembership,
  EnsembleMember,
  Event,
  User,
  runBatch,
} from "@db";

export async function getEnsembleSeasons(ensembleId: string) {
  return await db
    .select()
    .from(Season)
    .where(eq(Season.ensembleId, ensembleId))
    .orderBy(desc(Season.createdAt))
    .all();
}

export async function getSeasonMembershipsWithUsers(ensembleId: string) {
  return await db
    .select({
      seasonId: SeasonMembership.seasonId,
      userId: SeasonMembership.userId,
      userName: User.name,
    })
    .from(SeasonMembership)
    .innerJoin(Season, eq(SeasonMembership.seasonId, Season.id))
    .innerJoin(User, eq(SeasonMembership.userId, User.id))
    .where(eq(Season.ensembleId, ensembleId))
    .all();
}

export async function getEnsembleMembersBasic(ensembleId: string) {
  return await db
    .select({ id: User.id, name: User.name, email: User.email })
    .from(EnsembleMember)
    .innerJoin(User, eq(EnsembleMember.userId, User.id))
    .where(eq(EnsembleMember.ensembleId, ensembleId))
    .all();
}

export async function createSeason(
  ensembleId: string,
  name: string,
  startDate: Date | undefined,
  endDate: Date | undefined,
  setActive: boolean,
) {
  const deactivateOthers = setActive
    ? [db.update(Season).set({ isActive: 0 }).where(eq(Season.ensembleId, ensembleId))]
    : [];
  await runBatch([
    ...deactivateOthers,
    db.insert(Season).values({
      id: crypto.randomUUID(),
      ensembleId,
      name,
      startDate,
      endDate,
      isActive: setActive ? 1 : 0,
    }),
  ]);
}

export async function updateSeason(
  seasonId: string,
  ensembleId: string,
  name: string,
  startDate: Date | undefined,
  endDate: Date | undefined,
  setActive: boolean,
) {
  const deactivateOthers = setActive
    ? [db.update(Season).set({ isActive: 0 }).where(eq(Season.ensembleId, ensembleId))]
    : [];
  await runBatch([
    ...deactivateOthers,
    db
      .update(Season)
      .set({ name, startDate, endDate, isActive: setActive ? 1 : 0 })
      .where(eq(Season.id, seasonId)),
  ]);
}

export async function deleteSeason(
  seasonId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const hasEvents = await db
    .select()
    .from(Event)
    .where(eq(Event.seasonId, seasonId))
    .limit(1)
    .get();

  if (hasEvents) {
    return { ok: false, error: "Cannot delete a season that has rehearsals." };
  }

  await db.delete(Season).where(eq(Season.id, seasonId));
  return { ok: true };
}

/** Puts someone in a season or takes them out. Doing either twice changes nothing. */
export async function setSeasonMember(seasonId: string, userId: string, member: boolean) {
  if (member) {
    await db
      .insert(SeasonMembership)
      .values({ id: crypto.randomUUID(), seasonId, userId })
      .onConflictDoNothing();
  } else {
    await db
      .delete(SeasonMembership)
      .where(and(eq(SeasonMembership.seasonId, seasonId), eq(SeasonMembership.userId, userId)));
  }
}

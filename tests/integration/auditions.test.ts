import { describe, it, expect, vi } from "vitest";
import { db, and, eq, Audition, AuditionSignup, EnsembleMember } from "@db";

vi.mock("../../src/lib/storage.ts", () => ({
  deleteStorageFile: vi.fn().mockResolvedValue(undefined),
  deleteImage: vi.fn().mockResolvedValue(undefined),
}));

import {
  addSignup,
  createAudition,
  editAudition,
  getAuditions,
  isAcceptingSignups,
  isCurrentAudition,
  setAuditionStatus,
  setSignupSelected,
  signUpForAudition,
  withdrawFromAudition,
} from "../../src/lib/auditions.ts";
import { deleteSong, editSong } from "../../src/lib/songs.ts";
import { removeMember } from "../../src/lib/ensemble.ts";
import { UserError } from "../../src/lib/errors.ts";
import { deleteAccount } from "../../src/lib/profile.ts";
import { createUser, createEnsemble, createMembership, createSong } from "./fixtures.ts";

async function setup() {
  const admin = (await createUser({ role: "admin" }))!;
  const ensemble = (await createEnsemble(admin.id))!;
  const alto = (await createUser({ name: "Alto" }))!;
  const tenor = (await createUser({ name: "Tenor" }))!;
  await createMembership(ensemble.id, alto.id);
  await createMembership(ensemble.id, tenor.id);
  const song = (await createSong(ensemble.id, { name: "Ave Maria" }))!;
  const auditionId = await createAudition(ensemble.id, { title: "Alto solo", songId: song.id });
  return { admin, ensemble, alto, tenor, song, auditionId };
}

const view = async (ensembleId: string, userId: string, isAdmin: boolean) =>
  (await getAuditions({ ensembleId, userId, isAdmin }))[0];

describe("auditions", () => {
  it("stores when and where it is held, and closes signups at the start without a deadline", async () => {
    const { ensemble, auditionId } = await setup();
    await editAudition(auditionId, ensemble.id, {
      title: "Alto solo",
      date: "2026-10-10",
      time: "18:30",
      location: " Choir room ",
    });
    const audition = (await db.select().from(Audition).where(eq(Audition.id, auditionId)).get())!;
    expect(audition.scheduledAt!.toISOString()).toBe("2026-10-11T01:30:00.000Z");
    expect(audition.location).toBe("Choir room");
    expect(isAcceptingSignups(audition, new Date("2026-10-11T01:29:00Z"))).toBe(true);
    expect(isAcceptingSignups(audition, new Date("2026-10-11T01:31:00Z"))).toBe(false);
  });

  it("closes signups at the start even when the deadline is later that day", async () => {
    const { ensemble, auditionId } = await setup();
    await editAudition(auditionId, ensemble.id, {
      title: "Alto solo",
      date: "2026-10-10",
      time: "18:30",
      deadlineDate: "2026-10-10",
    });
    const audition = (await db.select().from(Audition).where(eq(Audition.id, auditionId)).get())!;
    expect(isAcceptingSignups(audition, new Date("2026-10-11T01:29:00Z"))).toBe(true);
    expect(isAcceptingSignups(audition, new Date("2026-10-11T01:31:00Z"))).toBe(false);
  });

  it("leaves out people who were removed from the ensemble", async () => {
    const { ensemble, alto, tenor, auditionId } = await setup();
    await signUpForAudition(auditionId, alto.id);
    const [signup] = (await view(ensemble.id, tenor.id, true)).signups;
    await setSignupSelected(signup.id, true);
    const membership = (await db
      .select()
      .from(EnsembleMember)
      .where(and(eq(EnsembleMember.userId, alto.id), eq(EnsembleMember.ensembleId, ensemble.id)))
      .get())!;
    expect(await removeMember(membership.id)).toBe(true);

    const adminView = await view(ensemble.id, tenor.id, true);
    expect(adminView.signups).toEqual([]);
    expect(adminView.signupCount).toBe(0);
    await setAuditionStatus(auditionId, "closed");
    expect((await view(ensemble.id, tenor.id, false)).signups).toEqual([]);
  });

  it("lets an admin add someone after signups have closed, once", async () => {
    const { ensemble, alto, tenor, auditionId } = await setup();
    await editAudition(auditionId, ensemble.id, { title: "Alto solo", deadlineDate: "2020-01-01" });
    expect((await signUpForAudition(auditionId, alto.id)).type).toBe("error");

    await addSignup(auditionId, alto.id);
    const [signup] = (await view(ensemble.id, tenor.id, true)).signups;
    await setSignupSelected(signup.id, true);
    await addSignup(auditionId, alto.id);
    expect((await view(ensemble.id, tenor.id, true)).signups).toEqual([
      { id: signup.id, userId: alto.id, name: "Alto", selected: true },
    ]);
  });

  it("refuses a deadline time without a date", async () => {
    const { ensemble } = await setup();
    await expect(
      createAudition(ensemble.id, { title: "Solo", deadlineTime: "17:00" }),
    ).rejects.toThrow(UserError);
  });

  it("refuses an audition date without a start time", async () => {
    const { ensemble } = await setup();
    await expect(
      createAudition(ensemble.id, { title: "Solo", date: "2026-10-10" }),
    ).rejects.toThrow(UserError);
  });

  it("keeps an audition current until two weeks after its results are posted", async () => {
    const { ensemble, alto, auditionId } = await setup();
    expect(isCurrentAudition(await view(ensemble.id, alto.id, false))).toBe(true);

    await setAuditionStatus(auditionId, "closed");
    const closed = await view(ensemble.id, alto.id, false);
    const daysLater = (days: number) => new Date(closed.closedAt!.getTime() + days * 86_400_000);
    expect(isCurrentAudition(closed, daysLater(13))).toBe(true);
    expect(isCurrentAudition(closed, daysLater(14))).toBe(false);

    await setAuditionStatus(auditionId, "open");
    expect((await view(ensemble.id, alto.id, false)).closedAt).toBeNull();
  });

  it("lets members sign up once and withdraw", async () => {
    const { ensemble, alto, auditionId } = await setup();

    expect(await signUpForAudition(auditionId, alto.id)).toEqual({ type: "success" });
    expect(await signUpForAudition(auditionId, alto.id)).toEqual({ type: "success" });
    const signups = await db
      .select()
      .from(AuditionSignup)
      .where(eq(AuditionSignup.auditionId, auditionId))
      .all();
    expect(signups).toHaveLength(1);
    expect((await view(ensemble.id, alto.id, false)).mySignup).not.toBeNull();

    expect(await withdrawFromAudition(auditionId, alto.id)).toEqual({ type: "success" });
    expect((await view(ensemble.id, alto.id, false)).mySignup).toBeNull();
  });

  it("hides other signups from members until the audition closes, then shows only who was selected", async () => {
    const { ensemble, alto, tenor, auditionId } = await setup();
    await signUpForAudition(auditionId, alto.id);
    await signUpForAudition(auditionId, tenor.id);
    const altoSignup = (await view(ensemble.id, alto.id, true)).signups.find(
      (s) => s.userId === alto.id,
    )!;
    await setSignupSelected(altoSignup.id, true);

    const whileOpen = await view(ensemble.id, tenor.id, false);
    expect(whileOpen.signups).toEqual([]);
    expect(whileOpen.signupCount).toBe(2);
    expect((await view(ensemble.id, tenor.id, true)).signups.map((s) => s.name)).toEqual([
      "Alto",
      "Tenor",
    ]);

    await setAuditionStatus(auditionId, "closed");
    const afterClose = await view(ensemble.id, tenor.id, false);
    expect(afterClose.signups.map((s) => s.name)).toEqual(["Alto"]);
    expect(afterClose.mySignup?.selected).toBe(false);
  });

  it("refuses signups after closing or past the deadline, and withdrawals only after closing", async () => {
    const { ensemble, alto, tenor, auditionId } = await setup();
    await signUpForAudition(auditionId, alto.id);
    await setAuditionStatus(auditionId, "closed");
    expect((await signUpForAudition(auditionId, tenor.id)).type).toBe("error");
    expect((await withdrawFromAudition(auditionId, alto.id)).type).toBe("error");

    await setAuditionStatus(auditionId, "open");
    await editAudition(auditionId, ensemble.id, { title: "Alto solo", deadlineDate: "2020-01-01" });
    expect((await signUpForAudition(auditionId, tenor.id)).type).toBe("error");
    expect((await view(ensemble.id, tenor.id, false)).acceptingSignups).toBe(false);
    expect(await withdrawFromAudition(auditionId, alto.id)).toEqual({ type: "success" });
  });

  it("reads the deadline in the ensemble timezone, defaulting to the end of the day", async () => {
    const { ensemble, auditionId } = await setup();
    await editAudition(auditionId, ensemble.id, { title: "Alto solo", deadlineDate: "2026-10-10" });
    const audition = await db.select().from(Audition).where(eq(Audition.id, auditionId)).get();
    expect(audition!.signupDeadline!.toISOString()).toBe("2026-10-11T06:59:00.000Z");
    expect(isAcceptingSignups(audition!, new Date("2026-10-11T06:58:00Z"))).toBe(true);
    expect(isAcceptingSignups(audition!, new Date("2026-10-11T07:00:00Z"))).toBe(false);
  });

  it("keeps a song's auditions when the song is edited", async () => {
    const { song, auditionId } = await setup();
    await editSong({
      songId: song.id,
      name: "Ave Maria (Biebl)",
      runTimeMinutes: 3,
      runTimeSeconds: 0,
      parts: [],
      seasons: [],
    });
    expect(await db.select().from(Audition).where(eq(Audition.id, auditionId)).get()).toBeDefined();
  });

  it("cleans up a deleted user's signups and keeps auditions whose song is deleted", async () => {
    const { alto, song, auditionId } = await setup();
    await signUpForAudition(auditionId, alto.id);
    expect((await deleteAccount(alto.id, "user", "test123")).type).toBe("redirect");
    expect(
      await db.select().from(AuditionSignup).where(eq(AuditionSignup.userId, alto.id)).all(),
    ).toHaveLength(0);

    await deleteSong(song.id);
    const audition = await db.select().from(Audition).where(eq(Audition.id, auditionId)).get();
    expect(audition?.songId).toBeNull();
  });
});

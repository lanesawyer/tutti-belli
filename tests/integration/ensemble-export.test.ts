import { getTableName, is } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { beforeEach, describe, it, expect, vi } from "vitest";

vi.mock("../../src/lib/storage.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/storage.ts")>()),
  getFileStream: vi.fn(),
}));

import {
  db,
  eq,
  ArrangementComment,
  ArrangementFile,
  ArrangementVersion,
  Ensemble,
  EnsembleMember,
  Event,
  EventRsvp,
  SeasonMembership,
  SongPart,
  User,
} from "@db";
import * as schema from "../../db/schema.ts";
import { exportEnsemble } from "../../src/lib/ensemble-export.ts";
import { getFileStream } from "../../src/lib/storage.ts";
import { GET as exportRoute } from "../../src/pages/ensembles/[id]/export/all.ts";
import { createWorld, type World, type WorldUser } from "../support/world.ts";
import { readZip } from "../support/zip.ts";
import {
  createArrangement,
  createAttendance,
  createMemberPart,
  createPart,
  createSeasonSong,
  createSong,
  createSongFile,
  createTaskCompletion,
} from "./fixtures.ts";

// Where each table goes. A new table fails the test below until it's in one of these lists: add
// it to src/lib/ensemble-export.ts if it holds something an ensemble would want to take along.
const EXPORTED: Record<string, string> = {
  Announcement: "announcements.csv",
  Arrangement: "arrangements.csv",
  ArrangementComment: "arrangement-comments.csv",
  ArrangementFile: "arrangement-files.csv",
  ArrangementPart: "arrangements.csv",
  ArrangementVersion: "arrangement-versions.csv",
  Attendance: "attendance.csv",
  Audition: "auditions.csv",
  AuditionSignup: "audition-signups.csv",
  Ensemble: "ensemble.csv",
  EnsembleLink: "links.csv",
  EnsembleMember: "members.csv",
  Equipment: "equipment.csv",
  Event: "events.csv",
  EventProgram: "event-programs.csv",
  EventRsvp: "rsvps.csv",
  Group: "groups.csv",
  GroupMembership: "group-members.csv",
  MemberPart: "members.csv",
  Part: "parts.csv",
  Season: "seasons.csv",
  SeasonMembership: "season-members.csv",
  SeasonSong: "songs.csv",
  Song: "songs.csv",
  SongFile: "song-files.csv",
  SongPart: "songs.csv",
  Task: "tasks.csv",
  TaskCompletion: "task-completions.csv",
  User: "members.csv",
};
const LEFT_OUT = [
  "EnsembleInvite", // A code lets anyone in
  "PasswordResetToken",
  "EmailChangeToken",
  "EmailVerificationToken",
  "SiteBanner", // The site's, not an ensemble's
];

const stored = (content: string) => ({
  body: new Blob([content]).stream(),
  contentType: "application/pdf",
  status: 200,
});

let world: World;
beforeEach(async () => {
  vi.mocked(getFileStream).mockReset();
  vi.mocked(getFileStream).mockImplementation(async (key) => stored(`stored at ${key}`));
  world = await createWorld();
});

async function unzip(stream: ReadableStream<Uint8Array>) {
  const files = readZip(new Uint8Array(await new Response(stream).arrayBuffer()));
  return new Map([...files].map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]));
}

async function exportOf(ensembleId: string) {
  const ensemble = (await db.select().from(Ensemble).where(eq(Ensemble.id, ensembleId)).get())!;
  return unzip(await exportEnsemble(ensemble));
}

/** Rows of a CSV as arrays. Good enough where no cell has a comma or a line break. */
const rowsOf = (csv: string | undefined) =>
  csv!
    .split("\r\n")
    .slice(1)
    .map((line) => line.split(","));

describe("exportEnsemble", () => {
  it("has a place for every table in the database", () => {
    const tables = Object.values(schema)
      .filter((value) => is(value, SQLiteTable))
      .map(getTableName);
    expect(tables.toSorted()).toEqual([...Object.keys(EXPORTED), ...LEFT_OUT].toSorted());
  });

  it("has a row for every kind of record, and nothing from another ensemble", async () => {
    const { a } = world;
    await db
      .insert(EventRsvp)
      .values({ id: "r", eventId: a.event.id, userId: a.member.id, response: "yes" });
    await db
      .insert(SeasonMembership)
      .values({ id: "sm", seasonId: a.season.id, userId: a.member.id });
    await db.insert(ArrangementComment).values({
      id: "c",
      versionId: a.arrangement.versionId,
      userId: a.member.id,
      content: "Lovely",
    });
    await createTaskCompletion(a.task.id, a.member.id, a.admin.id);

    const files = await exportOf(a.ensemble.id);
    for (const name of new Set(Object.values(EXPORTED))) {
      expect(files.get(name), name).toBeDefined();
      expect(rowsOf(files.get(name)).length, name).toBeGreaterThan(0);
    }
    const everything = [...files].flat().join("\n");
    for (const other of ["Ensemble B", "Member B", "member-b@", "Song B", "Event B"]) {
      expect(everything).not.toContain(other);
    }
  });

  it("joins parts and seasons to their members and songs", async () => {
    const { a } = world;
    await createMemberPart(a.memberMembership.id, a.part.id);
    await createSeasonSong(a.season.id, a.song.id);
    await createSeasonSong(a.emptySeason.id, a.song.id);
    // Added before the part that comes ahead of it in the ensemble's order.
    const last = await createPart(a.ensemble.id, { name: "Bass", sortOrder: 5 });
    await db.insert(SongPart).values([
      { id: "sp1", songId: a.song.id, partId: last.id },
      { id: "sp2", songId: a.song.id, partId: a.part.id },
    ]);

    const files = await exportOf(a.ensemble.id);
    const member = rowsOf(files.get("members.csv")).find((r) => r[0] === "Member A")!;
    expect(member.slice(0, 5)).toEqual([
      "Member A",
      "member-a@test.com",
      "member",
      "active",
      "Part A",
    ]);
    const song = rowsOf(files.get("songs.csv")).find((r) => r[0] === "Song A")!;
    expect(song[4]).toBe("Part A; Bass");
    expect(song[5].split("; ").toSorted()).toEqual(["Empty season A", "Season A"]);
  });

  it("writes times in the ensemble's timezone", async () => {
    const { a } = world;
    await db
      .update(Event)
      .set({ scheduledAt: new Date("2026-03-01T03:30:00.000Z") })
      .where(eq(Event.id, a.event.id));
    const files = await exportOf(a.ensemble.id);
    const event = rowsOf(files.get("events.csv")).find((r) => r[0] === "Event A")!;
    expect(event[2]).toBe("2026-02-28 19:30");
    expect(rowsOf(files.get("attendance.csv"))[0].slice(0, 3)).toEqual([
      "Event A",
      "2026-02-28 19:30",
      "Member A",
    ]);
  });

  it("keeps the attendance of someone who left, without their address", async () => {
    const { a } = world;
    await createAttendance(a.spareEvent.id, a.member.id);
    await db.delete(EnsembleMember).where(eq(EnsembleMember.id, a.memberMembership.id));
    const files = await exportOf(a.ensemble.id);
    expect(files.get("attendance.csv")).toContain("Member A");
    expect([...files.values()].join()).not.toContain("member-a@test.com");
  });

  it("leaves out secrets and what members only keep on their own account", async () => {
    const { a } = world;
    const webhook = "https://discord.com/api/webhooks/1/secret";
    await db
      .update(Ensemble)
      .set({ discordWebhookUrl: webhook })
      .where(eq(Ensemble.id, a.ensemble.id));
    await db.update(User).set({ phone: "555-0100" }).where(eq(User.id, a.member.id));
    const everything = [...(await exportOf(a.ensemble.id)).values()].join("\n");
    for (const secret of [
      webhook,
      "555-0100",
      a.member.passwordHash,
      a.event.checkInCode,
      a.invite.code,
    ]) {
      expect(everything).not.toContain(secret);
    }
  });

  it("puts uploaded files in a folder per song, named as in song-files.csv", async () => {
    const { a } = world;
    const twin = await createSong(a.ensemble.id, { name: "song a" });
    const file = (songId: string, name: string, url: string) =>
      createSongFile(songId, a.admin.id, { name, url });
    await file(a.song.id, "Score", "key/one.pdf");
    await file(a.song.id, "score.pdf", "key/two.pdf");
    await file(twin.id, "../../Score", "key/three.mp3");

    const files = await exportOf(a.ensemble.id);
    const paths = [...files.keys()].filter((name) => name.startsWith("songs/"));
    expect(paths).toHaveLength(3);
    expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(3);
    expect(paths.every((p) => /^songs\/song a( \(2\))?\/[^/]+\.(pdf|mp3)$/i.test(p))).toBe(true);
    for (const path of paths) expect(files.get("song-files.csv")).toContain(path);
    expect(paths.map((p) => files.get(p)).toSorted()).toEqual([
      "stored at key/one.pdf",
      "stored at key/three.mp3",
      "stored at key/two.pdf",
    ]);
    // Links have nothing to download, so the sheet gives the address.
    expect(files.get("song-files.csv")).toContain("https://example.com/score");
  });

  it("includes an arrangement file carried over to the next version once", async () => {
    const { a } = world;
    const { id, versionId, url } = await createArrangement(a.ensemble.id, a.member.id, {
      title: "Carol",
    });
    const next = crypto.randomUUID();
    await db.insert(ArrangementVersion).values({ id: next, arrangementId: id, versionNumber: 2 });
    await db.insert(ArrangementFile).values([
      { id: "kept", versionId: next, fileName: "score.pdf", url },
      { id: "new", versionId: next, fileName: "alto.mp3", url: "key/alto.mp3" },
    ]);
    expect(versionId).not.toBe(next);

    const files = await exportOf(a.ensemble.id);
    expect([...files.keys()].filter((name) => name.includes("Carol")).toSorted()).toEqual([
      "arrangements/Carol/version 1/score.pdf",
      "arrangements/Carol/version 2/alto.mp3",
    ]);
    const kept = rowsOf(files.get("arrangement-files.csv")).filter(
      (r) => r[3] === "arrangements/Carol/version 1/score.pdf",
    );
    expect(kept.map((r) => r[1])).toEqual(["1", "2"]);
  });

  it("includes the ensemble's image, stored or inline", async () => {
    const { a } = world;
    const setImage = (imageUrl: string) =>
      db.update(Ensemble).set({ imageUrl }).where(eq(Ensemble.id, a.ensemble.id));

    await setImage(`/images/ensembles/${crypto.randomUUID()}.webp`);
    expect((await exportOf(a.ensemble.id)).get("ensemble-image.webp")).toContain("stored at");

    await setImage(`data:image/jpeg;base64,${btoa("pixels")}`);
    expect((await exportOf(a.ensemble.id)).get("ensemble-image.jpg")).toBe("pixels");
  });

  it("lists files that are gone from storage", async () => {
    vi.mocked(getFileStream).mockResolvedValue(null);
    const files = await exportOf(world.a.ensemble.id);
    expect(files.get("missing-files.txt")).toContain(
      "arrangements/Arrangement A/version 1/score.pdf",
    );
  });

  it("breaks the download off when storage fails", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    vi.mocked(getFileStream).mockRejectedValue(new Error("storage is down"));
    await expect(exportOf(world.a.ensemble.id)).rejects.toThrow("storage is down");
  });
});

describe("GET /ensembles/[id]/export/all", () => {
  const get = (user: WorldUser | null, id: string) =>
    exportRoute({
      params: { id },
      locals: { user },
    } as unknown as Parameters<typeof exportRoute>[0]) as Promise<Response>;

  it("is only for the ensemble's admins and site admins", async () => {
    const { a, b, outsider, siteAdmin } = world;
    const id = a.ensemble.id;
    expect((await get(null, id)).status).toBe(401);
    for (const user of [outsider, a.member, a.pending, b.admin]) {
      expect((await get(user, id)).status, user.name).toBe(403);
    }
    expect((await get(a.admin, "nope")).status).toBe(404);
    expect(getFileStream).not.toHaveBeenCalled();

    for (const user of [a.admin, siteAdmin]) {
      const response = await get(user, id);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(response.headers.get("Content-Disposition")).toMatch(
        /^attachment; filename=".+-export-\d{4}-\d\d-\d\d\.zip"/,
      );
      expect((await unzip(response.body!)).has("members.csv")).toBe(true);
    }
  });
});

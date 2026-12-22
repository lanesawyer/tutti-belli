import { beforeEach, describe, it, expect, vi } from "vitest";
import type { APIContext, APIRoute } from "astro";
import {
  db,
  eq,
  Arrangement,
  ArrangementComment,
  ArrangementPart,
  ArrangementVersion,
  Song,
  SongFile,
  SongPart,
} from "@db";

vi.mock("../../src/lib/storage.ts", () => ({
  validateSongFile: vi.fn(),
  uploadArrangementFile: vi.fn(),
  copyArrangementToSongs: vi.fn(),
  deleteStorageFile: vi.fn(),
  deleteImage: vi.fn(),
  getFileStream: vi.fn(),
}));

import {
  copyArrangementToSongs,
  deleteStorageFile,
  getFileStream,
  uploadArrangementFile,
  validateSongFile,
} from "../../src/lib/storage.ts";
import {
  addArrangementComment,
  addArrangementVersion,
  approveArrangement,
  canReviewArrangements,
  declineArrangement,
  deleteArrangement,
  getArrangementById,
  getArrangementDetail,
  getArrangementFileWithAccess,
  getArrangementPermissions,
  getEnsembleArrangements,
  isAudioFile,
  isPdfFile,
  setArrangementReviewGroup,
  submitArrangement,
  toRunTime,
  type SubmitArrangementInput,
} from "../../src/lib/arrangements.ts";
import { deletePart } from "../../src/lib/ensemble.ts";
import { deleteGroup } from "../../src/lib/groups.ts";
import { adminDeleteUser } from "../../src/lib/profile.ts";
import { deleteSong } from "../../src/lib/songs.ts";
import { GET as downloadRoute } from "../../src/pages/arrangement-files/[versionId].ts";
import { POST as submitRoute } from "../../src/pages/ensembles/[id]/arrangements/submit.ts";
import { POST as uploadRoute } from "../../src/pages/ensembles/[id]/arrangements/[arrangementId]/upload.ts";
import {
  createArrangement,
  createEnsemble,
  createGroup,
  createGroupMembership,
  createMembership,
  createPart,
  createUser,
} from "./fixtures.ts";

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(validateSongFile).mockReturnValue({ valid: true });
  vi.mocked(uploadArrangementFile).mockImplementation(
    async (file) => `arrangements/${crypto.randomUUID()}-${file.name}`,
  );
  vi.mocked(copyArrangementToSongs).mockResolvedValue("songs/copy.pdf");
});

const pdfFile = (name = "score.pdf") =>
  new File([new Uint8Array(16)], name, { type: "application/pdf" });

async function setup() {
  const admin = await createUser({ name: "Ad Min" });
  const submitter = await createUser({ name: "Sub Mitter" });
  const ensemble = await createEnsemble(admin.id);
  await createMembership(ensemble.id, admin.id, { role: "admin" });
  await createMembership(ensemble.id, submitter.id);
  return { admin, submitter, ensemble };
}

async function submit(
  ensembleId: string,
  userId: string,
  input: Partial<SubmitArrangementInput> = {},
) {
  const result = await submitArrangement(ensembleId, userId, {
    title: "Test",
    file: pdfFile(),
    ...input,
  });
  if (result.error !== undefined) throw new Error(result.error);
  return result.arrangementId;
}

/** An active member who is in the ensemble's review group. */
async function addReviewer(ensembleId: string) {
  const reviewer = await createUser({ name: "Re Viewer" });
  await createMembership(ensembleId, reviewer.id);
  const group = await createGroup(ensembleId, { name: "Artistic Guild" });
  await createGroupMembership(group.id, reviewer.id);
  await setArrangementReviewGroup(ensembleId, group.id);
  return { reviewer, group };
}

async function latestVersionId(arrangementId: string) {
  return (await getArrangementDetail(arrangementId))!.versions[0].id;
}

describe("helpers", () => {
  it("detects PDFs and audio files case-insensitively", () => {
    expect(isPdfFile("SCORE.PDF")).toBe(true);
    expect(isPdfFile("track.mp3")).toBe(false);
    expect(isAudioFile("track.MP3")).toBe(true);
    expect(isAudioFile("score.pdf")).toBe(false);
  });

  it("toRunTime converts minutes and seconds, treating zero as unset", () => {
    expect(toRunTime(3, 45)).toBe(225);
    expect(toRunTime(undefined, 30)).toBe(30);
    expect(toRunTime(2, undefined)).toBe(120);
    expect(toRunTime(0, 0)).toBeNull();
    expect(toRunTime()).toBeNull();
  });
});

describe("submitArrangement", () => {
  it("creates an arrangement in review with parts and a first version", async () => {
    const { submitter, ensemble } = await setup();
    const bass = await createPart(ensemble.id, { name: "Bass", sortOrder: 3 });
    const soprano = await createPart(ensemble.id, { name: "Soprano", sortOrder: 0 });

    const id = await submit(ensemble.id, submitter.id, {
      title: "  My Arrangement  ",
      composer: "Bach",
      arranger: " ",
      runTimeMinutes: 3,
      runTimeSeconds: 45,
      parts: [bass.id, soprano.id, bass.id],
    });

    const detail = await getArrangementDetail(id);
    expect(detail).toMatchObject({
      title: "My Arrangement",
      composer: "Bach",
      arranger: null,
      runTime: 225,
      status: "in_review",
      submitterName: "Sub Mitter",
    });
    expect(detail!.parts.map((p) => p.name)).toEqual(["Soprano", "Bass"]);
    expect(detail!.versions).toHaveLength(1);
    expect(detail!.versions[0]).toMatchObject({ versionNumber: 1, fileName: "score.pdf" });
  });

  it("rejects a missing title, a missing or invalid file, and another ensemble's parts", async () => {
    const { submitter, ensemble } = await setup();
    const other = await createEnsemble(submitter.id);
    const foreignPart = await createPart(other.id);
    const attempt = (input: SubmitArrangementInput) =>
      submitArrangement(ensemble.id, submitter.id, input);

    expect(await attempt({ title: " ", file: pdfFile() })).toEqual({
      error: "A title is required.",
    });
    expect(await attempt({ title: "T" })).toEqual({ error: "An arrangement file is required." });
    expect(await attempt({ title: "T", file: pdfFile(), parts: [foreignPart.id] })).toEqual({
      error: "Unknown voice part.",
    });
    vi.mocked(validateSongFile).mockReturnValueOnce({ valid: false, error: "Only PDF and MP3." });
    expect(await attempt({ title: "T", file: pdfFile("bad.txt") })).toEqual({
      error: "Only PDF and MP3.",
    });

    expect(await db.select().from(Arrangement).all()).toHaveLength(0);
    expect(uploadArrangementFile).not.toHaveBeenCalled();
  });
});

describe("addArrangementVersion", () => {
  it("numbers versions in order and lists the newest first", async () => {
    const { submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id);

    expect(
      await addArrangementVersion(id, submitter.id, { notes: "Fixed altos", file: pdfFile() }),
    ).toEqual({});

    const { versions } = (await getArrangementDetail(id))!;
    expect(versions.map((v) => [v.versionNumber, v.notes])).toEqual([
      [2, "Fixed altos"],
      [1, null],
    ]);
  });

  it("gives uploads that arrive together different numbers", async () => {
    const { submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id);

    await Promise.all([
      addArrangementVersion(id, submitter.id, { file: pdfFile() }),
      addArrangementVersion(id, submitter.id, { file: pdfFile() }),
    ]);

    const { versions } = (await getArrangementDetail(id))!;
    expect(versions.map((v) => v.versionNumber)).toEqual([3, 2, 1]);
  });

  it("puts a declined arrangement back in review", async () => {
    const { submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id);
    await declineArrangement(id);

    await addArrangementVersion(id, submitter.id, { file: pdfFile() });

    expect((await getArrangementById(id))!.status).toBe("in_review");
  });

  it("rejects an approved arrangement", async () => {
    const { submitter, ensemble } = await setup();
    const { id } = await createArrangement(ensemble.id, submitter.id, { status: "approved" });
    expect(await addArrangementVersion(id, submitter.id, { file: pdfFile() })).toEqual({
      error: "This arrangement has already been approved.",
    });
    expect(uploadArrangementFile).not.toHaveBeenCalled();
  });

  it("discards the upload if the arrangement is approved while it's in progress", async () => {
    const { submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id);
    vi.mocked(uploadArrangementFile).mockImplementationOnce(async () => {
      await db.update(Arrangement).set({ status: "approved" }).where(eq(Arrangement.id, id));
      return "arrangements/late.pdf";
    });

    expect(await addArrangementVersion(id, submitter.id, { file: pdfFile() })).toEqual({
      error: "This arrangement has already been approved.",
    });

    expect(deleteStorageFile).toHaveBeenCalledWith("arrangements/late.pdf");
    expect((await getArrangementDetail(id))!.versions).toHaveLength(1);
  });
});

describe("approveArrangement", () => {
  it("adds a song with the details, parts and its own copy of the latest file", async () => {
    const { admin, submitter, ensemble } = await setup();
    const part = await createPart(ensemble.id);
    const id = await submit(ensemble.id, submitter.id, {
      title: "Adopted",
      composer: "Composer",
      runTimeMinutes: 2,
      parts: [part.id],
    });
    await addArrangementVersion(id, submitter.id, { file: pdfFile("score-v2.pdf") });

    const result = await approveArrangement(id, await latestVersionId(id), admin.id);

    expect(result.error).toBeUndefined();
    const song = await db.select().from(Song).where(eq(Song.ensembleId, ensemble.id)).get();
    expect(song).toMatchObject({ name: "Adopted", composer: "Composer", runTime: 120 });
    expect(result).toEqual({ songId: song!.id });
    expect((await db.select().from(SongPart).all()).map((p) => p.partId)).toEqual([part.id]);
    expect(await db.select().from(SongFile).all()).toMatchObject([
      { name: "score-v2.pdf", url: "songs/copy.pdf", category: "sheet_music" },
    ]);
    expect(await getArrangementById(id)).toMatchObject({
      status: "approved",
      approvedSongId: song!.id,
    });
  });

  it("files an mp3 as a rehearsal track", async () => {
    const { admin, submitter, ensemble } = await setup();
    const { id, versionId } = await createArrangement(ensemble.id, submitter.id, {
      fileName: "demo.MP3",
    });
    await approveArrangement(id, versionId, admin.id);
    expect((await db.select().from(SongFile).get())!.category).toBe("rehearsal_track");
  });

  it("refuses when a newer version was uploaded after the reviewer opened the page", async () => {
    const { admin, submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id);
    const seen = await latestVersionId(id);
    await addArrangementVersion(id, submitter.id, { file: pdfFile() });

    expect((await approveArrangement(id, seen, admin.id)).error).toMatch(/newer version/);
    expect(await db.select().from(Song).all()).toHaveLength(0);
  });

  it("adds one song when two reviewers approve at the same moment", async () => {
    const { admin, submitter, ensemble } = await setup();
    const { id, versionId } = await createArrangement(ensemble.id, submitter.id);
    vi.mocked(copyArrangementToSongs)
      .mockResolvedValueOnce("songs/first.pdf")
      .mockResolvedValueOnce("songs/second.pdf");

    const results = await Promise.all([
      approveArrangement(id, versionId, admin.id),
      approveArrangement(id, versionId, admin.id),
    ]);

    expect(results.filter((r) => r.error === undefined)).toHaveLength(1);
    expect(results.find((r) => r.error !== undefined)!.error).toBe(
      "This arrangement has already been approved.",
    );
    expect(await db.select().from(Song).all()).toHaveLength(1);
    const files = await db.select().from(SongFile).all();
    expect(files).toHaveLength(1);
    expect(deleteStorageFile).toHaveBeenCalledTimes(1);
    expect(deleteStorageFile).not.toHaveBeenCalledWith(files[0].url);
  });

  it("changes nothing when the file can't be copied", async () => {
    const { admin, submitter, ensemble } = await setup();
    const { id, versionId } = await createArrangement(ensemble.id, submitter.id);
    vi.mocked(copyArrangementToSongs).mockRejectedValueOnce(new Error("storage is down"));

    await expect(approveArrangement(id, versionId, admin.id)).rejects.toThrow("storage is down");

    expect(await db.select().from(Song).all()).toHaveLength(0);
    expect((await getArrangementById(id))!.status).toBe("in_review");
  });
});

describe("deciding only while in review", () => {
  it.each([
    ["approved", "This arrangement has already been approved."],
    ["declined", "This arrangement has already been declined."],
  ] as const)("refuses an arrangement that is %s", async (status, error) => {
    const { admin, submitter, ensemble } = await setup();
    const { id, versionId } = await createArrangement(ensemble.id, submitter.id, { status });
    expect(await approveArrangement(id, versionId, admin.id)).toEqual({ error });
    expect(await declineArrangement(id)).toEqual({ error });
    expect((await getArrangementById(id))!.status).toBe(status);
  });

  it("declines one in review", async () => {
    const { submitter, ensemble } = await setup();
    const { id } = await createArrangement(ensemble.id, submitter.id);
    expect(await declineArrangement(id)).toEqual({});
    expect((await getArrangementById(id))!.status).toBe("declined");
  });
});

describe("queries", () => {
  it("lists everyone's submissions or just one person's", async () => {
    const { admin, submitter, ensemble } = await setup();
    const part = await createPart(ensemble.id, { name: "Alto" });
    const mine = await submit(ensemble.id, submitter.id, { title: "Mine", parts: [part.id] });
    await submit(ensemble.id, admin.id, { title: "Theirs" });
    await addArrangementVersion(mine, submitter.id, { file: pdfFile() });

    expect(await getEnsembleArrangements(ensemble.id, submitter.id)).toMatchObject([
      { title: "Mine", submitterName: "Sub Mitter", versionCount: 2, parts: ["Alto"] },
    ]);
    const all = await getEnsembleArrangements(ensemble.id);
    expect(all.map((a) => a.title).sort()).toEqual(["Mine", "Theirs"]);
  });

  it("returns comments with the version they were left on", async () => {
    const { admin, submitter, ensemble } = await setup();
    const { id, versionId } = await createArrangement(ensemble.id, submitter.id);
    await addArrangementComment(versionId, admin.id, "  Needs work  ");
    await addArrangementVersion(id, submitter.id, { file: pdfFile() });

    expect((await getArrangementDetail(id))!.comments).toMatchObject([
      { content: "Needs work", versionNumber: 1, authorName: "Ad Min" },
    ]);
  });
});

describe("permissions", () => {
  const NONE = { canView: false, canReview: false, canUpload: false, canDelete: false };

  async function permissionsOf(
    user: { id: string; role: string },
    arrangement: { id: string; versionId: string },
  ) {
    const permissions = await getArrangementPermissions(
      (await getArrangementById(arrangement.id))!,
      user,
    );
    // Opening a file follows the same rule as seeing the page.
    const file = await getArrangementFileWithAccess(arrangement.versionId, user);
    expect(file !== null).toBe(permissions.canView);
    return permissions;
  }

  it("gives admins everything, reviewers review rights, submitters their own, others nothing", async () => {
    const { admin, submitter, ensemble } = await setup();
    const { reviewer } = await addReviewer(ensemble.id);
    const siteAdmin = await createUser({ role: "admin" });
    const member = await createUser();
    await createMembership(ensemble.id, member.id);
    const outsider = await createUser();
    const arrangement = await createArrangement(ensemble.id, submitter.id);

    const all = { canView: true, canReview: true, canUpload: true, canDelete: true };
    expect(await permissionsOf(admin, arrangement)).toEqual(all);
    expect(await permissionsOf(siteAdmin, arrangement)).toEqual(all);
    expect(await permissionsOf(submitter, arrangement)).toEqual({ ...all, canReview: false });
    expect(await permissionsOf(reviewer, arrangement)).toEqual({
      ...NONE,
      canView: true,
      canReview: true,
    });
    expect(await permissionsOf(member, arrangement)).toEqual(NONE);
    expect(await permissionsOf(outsider, arrangement)).toEqual(NONE);
  });

  it("gives pending and former members nothing, even as submitter in the review group", async () => {
    const { submitter, ensemble } = await setup();
    const { group } = await addReviewer(ensemble.id);
    const pending = await createUser();
    await createMembership(ensemble.id, pending.id, { status: "pending" });
    const former = await createUser();
    for (const user of [pending, former]) {
      await createGroupMembership(group.id, user.id);
      const arrangement = await createArrangement(ensemble.id, user.id);
      expect(await permissionsOf(user, arrangement)).toEqual(NONE);
      expect(await canReviewArrangements(ensemble.id, user)).toBe(false);
    }
    expect(await canReviewArrangements(ensemble.id, submitter)).toBe(false);
  });

  it("doesn't carry a review group over to another ensemble", async () => {
    const { ensemble, submitter } = await setup();
    const { reviewer } = await addReviewer(ensemble.id);
    const other = await createEnsemble(submitter.id);
    await createMembership(other.id, reviewer.id);
    expect(await canReviewArrangements(ensemble.id, reviewer)).toBe(true);
    expect(await canReviewArrangements(other.id, reviewer)).toBe(false);
  });

  it("ends review rights when the group is unassigned or deleted", async () => {
    const { ensemble } = await setup();
    const { reviewer, group } = await addReviewer(ensemble.id);
    await setArrangementReviewGroup(ensemble.id, null);
    expect(await canReviewArrangements(ensemble.id, reviewer)).toBe(false);

    await setArrangementReviewGroup(ensemble.id, group.id);
    await deleteGroup(group.id);
    expect(await canReviewArrangements(ensemble.id, reviewer)).toBe(false);
  });

  it("returns no file for a version that doesn't exist", async () => {
    const { admin } = await setup();
    expect(await getArrangementFileWithAccess(crypto.randomUUID(), admin)).toBeNull();
  });
});

describe("deleting", () => {
  async function approved() {
    const { admin, submitter, ensemble } = await setup();
    const part = await createPart(ensemble.id);
    const id = await submit(ensemble.id, submitter.id, { parts: [part.id] });
    const versionId = await latestVersionId(id);
    await addArrangementComment(versionId, submitter.id, "Lovely");
    const result = await approveArrangement(id, versionId, admin.id);
    if (result.error !== undefined) throw new Error(result.error);
    return { submitter, ensemble, part, id, songId: result.songId };
  }

  it("removes an arrangement with its rows and files but keeps the adopted song", async () => {
    const { id, songId } = await approved();
    const { url } = (await db.select().from(ArrangementVersion).get())!;

    await deleteArrangement(id);

    expect(await getArrangementById(id)).toBeNull();
    for (const table of [ArrangementVersion, ArrangementPart, ArrangementComment]) {
      expect(await db.select().from(table).all()).toHaveLength(0);
    }
    expect(vi.mocked(deleteStorageFile).mock.calls).toEqual([[url]]);
    expect(await db.select().from(Song).where(eq(Song.id, songId)).get()).toBeDefined();
  });

  it("keeps the arrangement when its song or a voice part is deleted", async () => {
    const { id, songId, part, ensemble } = await approved();
    await deleteSong(songId);
    expect(await deletePart(part.id, ensemble.id)).toEqual({ ok: true });
    expect(await getArrangementDetail(id)).toMatchObject({ approvedSongId: null, parts: [] });
  });

  it("keeps a deleted user's arrangements and comments without their name", async () => {
    const { id, submitter } = await approved();
    await adminDeleteUser(submitter.id);
    expect(await getArrangementDetail(id)).toMatchObject({
      submitterName: null,
      versions: [{ uploaderName: null }],
      comments: [{ authorName: null, content: "Lovely" }],
    });
  });
});

describe("file routes", () => {
  type TestUser = { id: string; role: string };

  function call(
    route: APIRoute,
    user: TestUser | null,
    params: Record<string, string>,
    fields?: Record<string, string | File>,
  ) {
    const body = fields && new FormData();
    for (const [name, value] of Object.entries(fields ?? {})) body!.append(name, value);
    return route({
      params,
      locals: { user },
      request: new Request("http://localhost/", { method: body ? "POST" : "GET", body }),
      redirect: (location: string) =>
        new Response(null, { status: 302, headers: { Location: location } }),
    } as unknown as APIContext) as Promise<Response>;
  }

  it("submit is open to active members only", async () => {
    const { submitter, ensemble } = await setup();
    const pending = await createUser();
    await createMembership(ensemble.id, pending.id, { status: "pending" });
    const outsider = await createUser();
    const params = { id: ensemble.id };
    const fields = { title: "New", file: pdfFile(), runTimeMinutes: "-5", runTimeSeconds: "30" };

    expect((await call(submitRoute, null, params, fields)).status).toBe(401);
    expect((await call(submitRoute, pending, params, fields)).status).toBe(403);
    expect((await call(submitRoute, outsider, params, fields)).status).toBe(403);
    expect(await db.select().from(Arrangement).all()).toHaveLength(0);

    const response = await call(submitRoute, submitter, params, fields);
    const created = (await db.select().from(Arrangement).get())!;
    expect(created).toMatchObject({ title: "New", runTime: 30, submittedBy: submitter.id });
    expect(response.headers.get("Location")).toBe(
      `/ensembles/${ensemble.id}/arrangements/${created.id}`,
    );
  });

  it("submit sends errors back to the list", async () => {
    const { submitter, ensemble } = await setup();
    const response = await call(submitRoute, submitter, { id: ensemble.id }, { title: "No file" });
    expect(response.headers.get("Location")).toContain("/arrangements?submitError=");
  });

  it("upload is for the submitter and admins, within the arrangement's own ensemble", async () => {
    const { admin, submitter, ensemble } = await setup();
    const { reviewer } = await addReviewer(ensemble.id);
    const other = await createEnsemble(submitter.id);
    await createMembership(other.id, submitter.id, { role: "admin" });
    const { id } = await createArrangement(ensemble.id, submitter.id);
    const upload = async (user: TestUser | null, ensembleId = ensemble.id) =>
      (await call(uploadRoute, user, { id: ensembleId, arrangementId: id }, { file: pdfFile() }))
        .status;

    expect(await upload(null)).toBe(401);
    expect(await upload(reviewer)).toBe(403);
    expect(await upload(submitter, other.id)).toBe(404);
    expect(await upload(submitter)).toBe(302);
    expect(await upload(admin)).toBe(302);
    expect((await getArrangementDetail(id))!.versions).toHaveLength(3);
  });

  it("download hides arrangements the user can't see", async () => {
    const { submitter, ensemble } = await setup();
    const member = await createUser();
    await createMembership(ensemble.id, member.id);
    const { versionId } = await createArrangement(ensemble.id, submitter.id);
    vi.mocked(getFileStream).mockResolvedValue({
      body: new Blob(["%PDF"]).stream(),
      contentType: "application/pdf",
      status: 200,
    });

    expect((await call(downloadRoute, null, { versionId })).status).toBe(401);
    expect((await call(downloadRoute, member, { versionId })).status).toBe(404);
    expect(getFileStream).not.toHaveBeenCalled();
    expect((await call(downloadRoute, submitter, { versionId })).status).toBe(200);
  });
});

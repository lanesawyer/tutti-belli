import { beforeEach, describe, it, expect, vi } from "vitest";
import type { APIContext, APIRoute } from "astro";
import {
  db,
  eq,
  Arrangement,
  ArrangementComment,
  ArrangementFile,
  ArrangementPart,
  ArrangementVersion,
  EnsembleMember,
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

vi.mock("../../src/lib/email.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/email.ts")>()),
  sendArrangementEmail: vi.fn(),
}));

import {
  copyArrangementToSongs,
  deleteStorageFile,
  getFileStream,
  uploadArrangementFile,
  validateSongFile,
} from "../../src/lib/storage.ts";
import { sendArrangementEmail } from "../../src/lib/email.ts";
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
  getDashboardArrangements,
  getEnsembleArrangements,
  reopenArrangement,
  setArrangementReviewGroup,
  submitArrangement,
  toRunTime,
  updateArrangement,
  type SubmitArrangementInput,
} from "../../src/lib/arrangements.ts";
import { deletePart } from "../../src/lib/ensemble.ts";
import { deleteGroup } from "../../src/lib/groups.ts";
import { adminDeleteUser } from "../../src/lib/profile.ts";
import { deleteSong } from "../../src/lib/songs.ts";
import { GET as downloadRoute } from "../../src/pages/arrangement-files/[fileId].ts";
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
  vi.mocked(sendArrangementEmail).mockResolvedValue({ success: true });
});

const pdfFile = (name = "score.pdf", label?: string) => ({
  file: new File([new Uint8Array(16)], name, { type: "application/pdf" }),
  label,
});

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
    files: [pdfFile()],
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
    expect(detail!.versions[0]).toMatchObject({
      versionNumber: 1,
      files: [{ fileName: "score.pdf" }],
    });
  });

  it("rejects a missing title, a missing or invalid file, and another ensemble's parts", async () => {
    const { submitter, ensemble } = await setup();
    const other = await createEnsemble(submitter.id);
    const foreignPart = await createPart(other.id);
    const attempt = (input: SubmitArrangementInput) =>
      submitArrangement(ensemble.id, submitter.id, input);

    expect(await attempt({ title: " ", files: [pdfFile()] })).toEqual({
      error: "A title is required.",
    });
    expect(await attempt({ title: "T", files: [] })).toEqual({
      error: "Add at least one PDF or MP3.",
    });
    expect(await attempt({ title: "T", files: [pdfFile()], parts: [foreignPart.id] })).toEqual({
      error: "Unknown voice part.",
    });
    vi.mocked(validateSongFile).mockReturnValueOnce({ valid: false, error: "Only PDF and MP3." });
    expect(await attempt({ title: "T", files: [pdfFile("bad.pdf")] })).toEqual({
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
      await addArrangementVersion(id, submitter.id, { notes: "Fixed altos", files: [pdfFile()] }),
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
      addArrangementVersion(id, submitter.id, { files: [pdfFile()] }),
      addArrangementVersion(id, submitter.id, { files: [pdfFile()] }),
    ]);

    const { versions } = (await getArrangementDetail(id))!;
    expect(versions.map((v) => v.versionNumber)).toEqual([3, 2, 1]);
  });

  it("puts a declined arrangement back in review", async () => {
    const { submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id);
    await declineArrangement(id, submitter.id, "Too high");

    await addArrangementVersion(id, submitter.id, { files: [pdfFile()] });

    expect((await getArrangementById(id))!.status).toBe("in_review");
  });

  it("rejects an approved arrangement", async () => {
    const { submitter, ensemble } = await setup();
    const { id } = await createArrangement(ensemble.id, submitter.id, { status: "approved" });
    expect(await addArrangementVersion(id, submitter.id, { files: [pdfFile()] })).toEqual({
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

    expect(await addArrangementVersion(id, submitter.id, { files: [pdfFile()] })).toEqual({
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
    await addArrangementVersion(id, submitter.id, { files: [pdfFile("score-v2.pdf")] });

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
    await addArrangementVersion(id, submitter.id, { files: [pdfFile()] });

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
    expect(await declineArrangement(id, admin.id, "Too high")).toEqual({ error });
    expect((await getArrangementById(id))!.status).toBe(status);
  });

  it("declines with a reason, which stays in the feedback after a reopen", async () => {
    const { admin, submitter, ensemble } = await setup();
    const { id } = await createArrangement(ensemble.id, submitter.id);
    expect((await declineArrangement(id, admin.id, "  ")).error).toMatch(/reason/);
    expect((await getArrangementById(id))!.status).toBe("in_review");

    expect(await declineArrangement(id, admin.id, " Too high ")).toEqual({});
    expect(await getArrangementDetail(id)).toMatchObject({
      status: "declined",
      declineReason: "Too high",
      comments: [{ kind: "decline", content: "Too high", authorName: "Ad Min" }],
    });

    expect(await reopenArrangement(id, admin.id)).toEqual({});
    expect(await getArrangementDetail(id)).toMatchObject({
      status: "in_review",
      declineReason: null,
      comments: [{ kind: "decline" }],
    });
    expect((await reopenArrangement(id, admin.id)).error).toMatch(/Only a declined/);
  });
});

describe("sending the same form twice", () => {
  it("creates one arrangement and one round of emails, even at the same moment", async () => {
    const { submitter, ensemble } = await setup();
    const id = crypto.randomUUID();
    const send = () =>
      submitArrangement(ensemble.id, submitter.id, { id, title: "Twice", files: [pdfFile()] });

    expect(await Promise.all([send(), send()])).toEqual([
      { arrangementId: id },
      { arrangementId: id },
    ]);
    expect(await send()).toEqual({ arrangementId: id });

    expect(await db.select().from(Arrangement).all()).toHaveLength(1);
    const files = await db.select().from(ArrangementFile).all();
    expect(files).toHaveLength(1);
    // The losing upload is cleaned up; the one in use is not.
    expect(deleteStorageFile).toHaveBeenCalledTimes(1);
    expect(deleteStorageFile).not.toHaveBeenCalledWith(files[0].url);
    expect(sendArrangementEmail).toHaveBeenCalledTimes(1);
  });

  it("adds one version", async () => {
    const { submitter, ensemble } = await setup();
    const arrangementId = await submit(ensemble.id, submitter.id);
    const id = crypto.randomUUID();
    const send = () =>
      addArrangementVersion(arrangementId, submitter.id, { id, files: [pdfFile()] });
    expect(await Promise.all([send(), send()])).toEqual([{}, {}]);
    expect((await getArrangementDetail(arrangementId))!.versions).toHaveLength(2);
  });

  it("won't accept an ID that is malformed or already someone else's", async () => {
    const { admin, submitter, ensemble } = await setup();
    const taken = await createArrangement(ensemble.id, admin.id);
    const other = await createArrangement(ensemble.id, submitter.id);
    for (const id of [taken.id, "../nope"]) {
      const result = await submitArrangement(ensemble.id, submitter.id, {
        id,
        title: "T",
        files: [pdfFile()],
      });
      expect(result.error).toMatch(/Reload/);
    }
    const upload = await addArrangementVersion(other.id, submitter.id, {
      id: taken.versionId,
      files: [pdfFile()],
    });
    expect(upload.error).toMatch(/Reload/);
  });
});

describe("several files in a version", () => {
  it("keeps their names and order, and copies them all to the song", async () => {
    const { admin, submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id, {
      files: [
        pdfFile("score.pdf", " Full score "),
        pdfFile("s.mp3", "Soprano track"),
        pdfFile("a.mp3", "Alto track"),
        pdfFile("full-mix.mp3"),
      ],
    });
    const [version] = (await getArrangementDetail(id))!.versions;
    expect(version.files.map((f) => f.label)).toEqual([
      "Full score",
      "Soprano track",
      "Alto track",
      "full-mix.mp3",
    ]);

    await approveArrangement(id, version.id, admin.id);
    const files = await db.select().from(SongFile).all();
    expect(files.map((f) => [f.name, f.category]).sort()).toEqual([
      ["Alto track", "rehearsal_track"],
      ["Full score", "sheet_music"],
      ["Soprano track", "rehearsal_track"],
      ["full-mix.mp3", "rehearsal_track"],
    ]);
  });

  it("carries kept files over to the next version without storing them again", async () => {
    const { admin, submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id, {
      files: [pdfFile("score.pdf", "Score"), pdfFile("s.mp3", "Soprano"), pdfFile("a.mp3", "Alto")],
    });
    const [first] = (await getArrangementDetail(id))!.versions;
    const keep = first.files.filter((f) => f.label !== "Soprano").map((f) => f.id);
    vi.mocked(uploadArrangementFile).mockClear();

    expect(
      await addArrangementVersion(id, submitter.id, {
        keep,
        files: [pdfFile("s2.mp3", "New soprano")],
      }),
    ).toEqual({});

    expect(uploadArrangementFile).toHaveBeenCalledTimes(1);
    const [second, original] = (await getArrangementDetail(id))!.versions;
    expect(second.files.map((f) => [f.label, f.isNew])).toEqual([
      ["Score", false],
      ["Alto", false],
      ["New soprano", true],
    ]);
    expect(original.files.map((f) => [f.label, f.isNew])).toEqual([
      ["Score", false],
      ["Soprano", false],
      ["Alto", false],
    ]);

    await approveArrangement(id, second.id, admin.id);
    expect(copyArrangementToSongs).toHaveBeenCalledTimes(3);
    await deleteArrangement(id);
    // Four stored objects, though two of them belong to both versions.
    expect(deleteStorageFile).toHaveBeenCalledTimes(4);
  });

  it("can drop a file without uploading anything, but not all of them", async () => {
    const { submitter, ensemble } = await setup();
    const id = await submit(ensemble.id, submitter.id, {
      files: [pdfFile("score.pdf"), pdfFile("s.mp3")],
    });
    const [{ files }] = (await getArrangementDetail(id))!.versions;
    expect(
      await addArrangementVersion(id, submitter.id, { keep: [files[0].id], files: [] }),
    ).toEqual({});
    expect((await getArrangementDetail(id))!.versions[0].files).toHaveLength(1);
    expect((await addArrangementVersion(id, submitter.id, { files: [] })).error).toMatch(
      /at least one/,
    );
  });

  it("won't take another arrangement's file", async () => {
    const { admin, submitter, ensemble } = await setup();
    const theirs = await createArrangement(ensemble.id, admin.id);
    const mine = await createArrangement(ensemble.id, submitter.id);
    const result = await addArrangementVersion(mine.id, submitter.id, {
      keep: [theirs.fileId],
      files: [pdfFile()],
    });
    expect(result.error).toMatch(/Reload/);
    expect(uploadArrangementFile).not.toHaveBeenCalled();
    expect((await getArrangementDetail(mine.id))!.versions).toHaveLength(1);
  });

  it("removes what was stored when a later file fails", async () => {
    const { submitter, ensemble } = await setup();
    vi.mocked(uploadArrangementFile)
      .mockResolvedValueOnce("arrangements/stored.pdf")
      .mockRejectedValueOnce(new Error("storage is down"));
    await expect(
      submit(ensemble.id, submitter.id, { files: [pdfFile(), pdfFile("demo.mp3")] }),
    ).rejects.toThrow("storage is down");
    expect(vi.mocked(deleteStorageFile).mock.calls).toEqual([["arrangements/stored.pdf"]]);
    expect(await db.select().from(Arrangement).all()).toHaveLength(0);
  });
});

describe("updateArrangement", () => {
  it("replaces the details and parts until it's approved", async () => {
    const { submitter, ensemble } = await setup();
    const alto = await createPart(ensemble.id, { name: "Alto" });
    const bass = await createPart(ensemble.id, { name: "Bass" });
    const id = await submit(ensemble.id, submitter.id, { composer: "Bach", parts: [alto.id] });

    expect(await updateArrangement(id, { title: " " })).toEqual({ error: "A title is required." });
    expect(
      await updateArrangement(id, { title: "Renamed", runTimeMinutes: 1, parts: [bass.id] }),
    ).toEqual({});
    expect(await getArrangementDetail(id)).toMatchObject({
      title: "Renamed",
      composer: null,
      runTime: 60,
      parts: [{ name: "Bass" }],
    });

    await db.update(Arrangement).set({ status: "approved" }).where(eq(Arrangement.id, id));
    expect((await updateArrangement(id, { title: "Late" })).error).toMatch(/already been approved/);
  });
});

describe("notifications", () => {
  async function team() {
    const { admin, submitter, ensemble } = await setup();
    const { reviewer } = await addReviewer(ensemble.id);
    const pending = await createUser();
    await createMembership(ensemble.id, pending.id, { role: "admin", status: "pending" });
    const bystander = await createUser();
    await createMembership(ensemble.id, bystander.id);
    const { id, versionId } = await createArrangement(ensemble.id, submitter.id);
    return { admin, submitter, ensemble, reviewer, id, versionId };
  }

  /** Who the emails since the last call went to, and what about. */
  function sent() {
    const { calls } = vi.mocked(sendArrangementEmail).mock;
    const result = calls.map(([to, { event }]) => [event.type, to.map((r) => r.name).sort()]);
    vi.mocked(sendArrangementEmail).mockClear();
    return result;
  }

  it("tells reviewers about submissions and new versions, but not the person who did it", async () => {
    const { admin, submitter, ensemble, id } = await team();
    await submit(ensemble.id, submitter.id);
    expect(sent()).toEqual([["submitted", ["Ad Min", "Re Viewer"]]]);
    await submit(ensemble.id, admin.id);
    expect(sent()).toEqual([["submitted", ["Re Viewer"]]]);
    await addArrangementVersion(id, submitter.id, { files: [pdfFile()] });
    expect(sent()).toEqual([["version", ["Ad Min", "Re Viewer"]]]);
    await addArrangementVersion(id, admin.id, { files: [pdfFile()] });
    expect(sent()).toEqual([["version", ["Re Viewer", "Sub Mitter"]]]);
  });

  it("sends feedback to the submitter and whoever is already in the conversation", async () => {
    const { admin, submitter, reviewer, versionId } = await team();
    await addArrangementComment(versionId, submitter.id, "Thoughts?");
    expect(sent()).toEqual([["feedback", ["Ad Min", "Re Viewer"]]]);
    await addArrangementComment(versionId, reviewer.id, "Nice");
    expect(sent()).toEqual([["feedback", ["Sub Mitter"]]]);
    await addArrangementComment(versionId, submitter.id, "Thanks");
    expect(sent()).toEqual([["feedback", ["Re Viewer"]]]);
    await addArrangementComment(versionId, admin.id, "Agreed");
    expect(sent()).toEqual([["feedback", ["Re Viewer", "Sub Mitter"]]]);
  });

  it("tells the submitter about decisions, with the reason", async () => {
    const { admin, id, versionId, ensemble } = await team();
    await declineArrangement(id, admin.id, "Too high");
    expect(vi.mocked(sendArrangementEmail).mock.calls[0][1]).toMatchObject({
      ensembleName: ensemble.name,
      path: expect.stringContaining(`/arrangements/${id}`),
      actorName: "Ad Min",
      event: { type: "declined", reason: "Too high" },
    });
    expect(sent()).toEqual([["declined", ["Sub Mitter"]]]);
    await reopenArrangement(id, admin.id);
    await approveArrangement(id, versionId, admin.id);
    expect(sent()).toEqual([
      ["reopened", ["Sub Mitter"]],
      ["approved", ["Sub Mitter"]],
    ]);
  });

  it("doesn't email a submitter who has left the ensemble", async () => {
    const { admin, submitter, id } = await team();
    await db.delete(EnsembleMember).where(eq(EnsembleMember.userId, submitter.id));
    await declineArrangement(id, admin.id, "Too high");
    expect(sent()).toEqual([["declined", []]]);
  });

  it("keeps the change when an email fails", async () => {
    const { admin, id } = await team();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(sendArrangementEmail).mockRejectedValue(new Error("mail is down"));
    expect(await declineArrangement(id, admin.id, "Too high")).toEqual({});
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    log.mockRestore();
  });
});

describe("queries", () => {
  it("puts other people's open reviews and your own open submissions on the dashboard", async () => {
    const { admin, submitter, ensemble } = await setup();
    const make = (userId: string, title: string, status?: "approved" | "declined") =>
      createArrangement(ensemble.id, userId, { title, status });
    await make(submitter.id, "Waiting");
    await make(submitter.id, "Turned down", "declined");
    await make(submitter.id, "Done", "approved");
    await make(admin.id, "Admin's own");

    const titles = async (user: { id: string; role: string }) => {
      const { toReview, mine } = await getDashboardArrangements(ensemble.id, user);
      return [toReview.map((a) => a.title), mine.map((a) => a.title).sort()];
    };
    expect(await titles(admin)).toEqual([["Waiting"], ["Admin's own"]]);
    expect(await titles(submitter)).toEqual([[], ["Turned down", "Waiting"]]);
  });

  it("lists everyone's submissions or just one person's", async () => {
    const { admin, submitter, ensemble } = await setup();
    const part = await createPart(ensemble.id, { name: "Alto" });
    const mine = await submit(ensemble.id, submitter.id, { title: "Mine", parts: [part.id] });
    await submit(ensemble.id, admin.id, { title: "Theirs" });
    await addArrangementVersion(mine, submitter.id, { files: [pdfFile()] });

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
    await addArrangementVersion(id, submitter.id, { files: [pdfFile()] });

    expect((await getArrangementDetail(id))!.comments).toMatchObject([
      { content: "Needs work", versionNumber: 1, authorName: "Ad Min" },
    ]);
  });
});

describe("permissions", () => {
  const NONE = {
    canView: false,
    canReview: false,
    canDecide: false,
    canEdit: false,
    canDelete: false,
  };

  async function permissionsOf(
    user: { id: string; role: string },
    arrangement: { id: string; fileId: string },
  ) {
    const permissions = await getArrangementPermissions(
      (await getArrangementById(arrangement.id))!,
      user,
    );
    // Opening a file follows the same rule as seeing the page.
    const file = await getArrangementFileWithAccess(arrangement.fileId, user);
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

    const all = { canView: true, canReview: true, canDecide: true, canEdit: true, canDelete: true };
    expect(await permissionsOf(admin, arrangement)).toEqual(all);
    expect(await permissionsOf(siteAdmin, arrangement)).toEqual(all);
    expect(await permissionsOf(submitter, arrangement)).toEqual({
      ...all,
      canReview: false,
      canDecide: false,
    });
    expect(await permissionsOf(reviewer, arrangement)).toEqual({
      ...NONE,
      canView: true,
      canReview: true,
      canDecide: true,
    });
    expect(await permissionsOf(member, arrangement)).toEqual(NONE);
    expect(await permissionsOf(outsider, arrangement)).toEqual(NONE);
  });

  it("keeps reviewers off their own submissions when someone else can review", async () => {
    const { admin, ensemble } = await setup();
    const own = await createArrangement(ensemble.id, admin.id);
    expect((await permissionsOf(admin, own)).canDecide).toBe(true); // the only reviewer
    const { reviewer } = await addReviewer(ensemble.id);
    expect(await permissionsOf(admin, own)).toMatchObject({ canReview: true, canDecide: false });
    expect((await permissionsOf(reviewer, own)).canDecide).toBe(true);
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
    const { url } = (await db.select().from(ArrangementFile).get())!;

    await deleteArrangement(id);

    expect(await getArrangementById(id)).toBeNull();
    for (const table of [
      ArrangementFile,
      ArrangementVersion,
      ArrangementPart,
      ArrangementComment,
    ]) {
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
    fields?: Record<string, string | File | (string | File)[]>,
  ) {
    const body = fields && new FormData();
    for (const [name, value] of Object.entries(fields ?? {})) {
      for (const item of [value].flat()) body!.append(name, item);
    }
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
    const fields = {
      title: "New",
      files: [pdfFile("score.pdf").file, pdfFile("alto.mp3").file],
      labels: ["Score", "Alto track"],
      runTimeMinutes: "-5",
      runTimeSeconds: "30",
    };

    expect((await call(submitRoute, null, params, fields)).status).toBe(401);
    expect((await call(submitRoute, pending, params, fields)).status).toBe(403);
    expect((await call(submitRoute, outsider, params, fields)).status).toBe(403);
    expect(await db.select().from(Arrangement).all()).toHaveLength(0);

    const response = await call(submitRoute, submitter, params, fields);
    const created = (await db.select().from(Arrangement).get())!;
    expect(created).toMatchObject({ title: "New", runTime: 30, submittedBy: submitter.id });
    expect(await response.json()).toEqual({
      location: `/ensembles/${ensemble.id}/arrangements/${created.id}`,
    });
    const [version] = (await getArrangementDetail(created.id))!.versions;
    expect(version.files.map((f) => f.label)).toEqual(["Score", "Alto track"]);
  });

  it("submit answers with what was wrong", async () => {
    const { submitter, ensemble } = await setup();
    const response = await call(submitRoute, submitter, { id: ensemble.id }, { title: "No file" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/at least one/i);
  });

  it("upload is for the submitter and admins, within the arrangement's own ensemble", async () => {
    const { admin, submitter, ensemble } = await setup();
    const { reviewer } = await addReviewer(ensemble.id);
    const other = await createEnsemble(submitter.id);
    await createMembership(other.id, submitter.id, { role: "admin" });
    const { id } = await createArrangement(ensemble.id, submitter.id);
    const upload = async (user: TestUser | null, ensembleId = ensemble.id) =>
      (
        await call(
          uploadRoute,
          user,
          { id: ensembleId, arrangementId: id },
          { files: pdfFile().file },
        )
      ).status;

    expect(await upload(null)).toBe(401);
    expect(await upload(reviewer)).toBe(403);
    expect(await upload(submitter, other.id)).toBe(404);
    expect(await upload(submitter)).toBe(200);
    expect(await upload(admin)).toBe(200);
    expect((await getArrangementDetail(id))!.versions).toHaveLength(3);
  });

  it("download hides arrangements the user can't see", async () => {
    const { submitter, ensemble } = await setup();
    const member = await createUser();
    await createMembership(ensemble.id, member.id);
    const { fileId } = await createArrangement(ensemble.id, submitter.id);
    vi.mocked(getFileStream).mockResolvedValue({
      body: new Blob(["%PDF"]).stream(),
      contentType: "application/pdf",
      status: 200,
    });

    expect((await call(downloadRoute, null, { fileId })).status).toBe(401);
    expect((await call(downloadRoute, member, { fileId })).status).toBe(404);
    expect(getFileStream).not.toHaveBeenCalled();
    expect((await call(downloadRoute, submitter, { fileId })).status).toBe(200);
  });
});

import {
  db,
  eq,
  and,
  asc,
  count,
  desc,
  inArray,
  sql,
  Arrangement,
  ArrangementComment,
  ArrangementFile,
  ArrangementPart,
  ArrangementVersion,
  Ensemble,
  GroupMembership,
  Part,
  Song,
  SongFile,
  SongPart,
  User,
  runBatch,
} from "@db";
import {
  copyArrangementToSongs,
  deleteStorageFile,
  uploadArrangementFile,
  validateSongFile,
} from "./storage";
import { isAudioFile, uploadProblem, type ArrangementUpload } from "./arrangement-files";
import { notifyArrangementEvent } from "./arrangement-notifications";
import { getArrangementReviewers } from "./arrangement-reviewers";
import { getEnsembleAccess } from "./ensemble";
import { partsInEnsemble } from "./ownership";

type ArrangementRow = typeof Arrangement.$inferSelect;
type Viewer = { id: string; role: string };

// ─── Access ─────────────────────────────────────────────────────────────────

async function isInReviewGroup(ensembleId: string, userId: string): Promise<boolean> {
  const row = await db
    .select({ id: GroupMembership.id })
    .from(GroupMembership)
    .innerJoin(Ensemble, eq(Ensemble.arrangementReviewGroupId, GroupMembership.groupId))
    .where(and(eq(Ensemble.id, ensembleId), eq(GroupMembership.userId, userId)))
    .get();
  return row !== undefined;
}

/** Admins can review, and so can active members in the ensemble's review group. */
export async function canReviewArrangements(ensembleId: string, user: Viewer): Promise<boolean> {
  const access = await getEnsembleAccess(user, ensembleId);
  if (!access) return false;
  return access.isAdmin || (await isInReviewGroup(ensembleId, user.id));
}

const NO_PERMISSIONS = {
  canView: false,
  canReview: false,
  canDecide: false,
  canEdit: false,
  canDelete: false,
};

/**
 * What a user may do with an arrangement. Anyone without access to its ensemble may do nothing.
 * `canDecide` (approve, decline, reopen) leaves out reviewers' own submissions, unless the
 * ensemble has nobody else to review them.
 */
export async function getArrangementPermissions(
  arrangement: Pick<ArrangementRow, "ensembleId" | "submittedBy" | "status">,
  user: Viewer,
) {
  const access = await getEnsembleAccess(user, arrangement.ensembleId);
  if (!access) return NO_PERMISSIONS;

  const { isAdmin } = access;
  const isSubmitter = arrangement.submittedBy === user.id;
  const canReview = isAdmin || (await isInReviewGroup(arrangement.ensembleId, user.id));
  const othersCanReview = async () =>
    (await getArrangementReviewers(arrangement.ensembleId)).some((r) => r.id !== user.id);
  return {
    canView: canReview || isSubmitter,
    canReview,
    canDecide: canReview && !(isSubmitter && (await othersCanReview())),
    // Change the details and upload versions. Both are refused once it's approved.
    canEdit: isAdmin || isSubmitter,
    canDelete: isAdmin || (isSubmitter && arrangement.status !== "approved"),
  };
}

/** A stored file, or null if it doesn't exist or the user can't see its arrangement. */
export async function getArrangementFileWithAccess(fileId: string, user: Viewer) {
  const row = await db
    .select({
      url: ArrangementFile.url,
      name: ArrangementFile.fileName,
      ensembleId: Arrangement.ensembleId,
      submittedBy: Arrangement.submittedBy,
      status: Arrangement.status,
    })
    .from(ArrangementFile)
    .innerJoin(ArrangementVersion, eq(ArrangementFile.versionId, ArrangementVersion.id))
    .innerJoin(Arrangement, eq(ArrangementVersion.arrangementId, Arrangement.id))
    .where(eq(ArrangementFile.id, fileId))
    .get();
  if (!row || !(await getArrangementPermissions(row, user)).canView) return null;
  return { url: row.url, name: row.name };
}

// ─── Queries ────────────────────────────────────────────────────────────────

/** An ensemble's arrangements, newest first, optionally only those one user submitted. */
export async function getEnsembleArrangements(ensembleId: string, submittedBy?: string) {
  const arrangements = await db
    .select({
      id: Arrangement.id,
      title: Arrangement.title,
      composer: Arrangement.composer,
      arranger: Arrangement.arranger,
      runTime: Arrangement.runTime,
      status: Arrangement.status,
      submittedBy: Arrangement.submittedBy,
      submitterName: User.name,
      createdAt: Arrangement.createdAt,
    })
    .from(Arrangement)
    .leftJoin(User, eq(Arrangement.submittedBy, User.id))
    .where(
      and(
        eq(Arrangement.ensembleId, ensembleId),
        submittedBy ? eq(Arrangement.submittedBy, submittedBy) : undefined,
      ),
    )
    .orderBy(desc(Arrangement.createdAt))
    .all();
  if (arrangements.length === 0) return [];

  const ids = arrangements.map((a) => a.id);
  const [versionCounts, parts] = await Promise.all([
    db
      .select({ arrangementId: ArrangementVersion.arrangementId, versions: count() })
      .from(ArrangementVersion)
      .where(inArray(ArrangementVersion.arrangementId, ids))
      .groupBy(ArrangementVersion.arrangementId)
      .all(),
    db
      .select({ arrangementId: ArrangementPart.arrangementId, name: Part.name })
      .from(ArrangementPart)
      .innerJoin(Part, eq(ArrangementPart.partId, Part.id))
      .where(inArray(ArrangementPart.arrangementId, ids))
      .orderBy(asc(Part.sortOrder))
      .all(),
  ]);

  return arrangements.map((arrangement) => ({
    ...arrangement,
    versionCount: versionCounts.find((v) => v.arrangementId === arrangement.id)?.versions ?? 0,
    parts: parts.filter((p) => p.arrangementId === arrangement.id).map((p) => p.name),
  }));
}

/**
 * What the ensemble dashboard shows someone: arrangements waiting for them to review, longest
 * waiting first, and their own that aren't approved yet.
 */
export async function getDashboardArrangements(ensembleId: string, user: Viewer) {
  const canReview = await canReviewArrangements(ensembleId, user);
  const open = (await getEnsembleArrangements(ensembleId, canReview ? undefined : user.id)).filter(
    (a) => a.status !== "approved",
  );
  return {
    toReview: open.filter((a) => a.submittedBy !== user.id && a.status === "in_review").reverse(),
    mine: open.filter((a) => a.submittedBy === user.id),
  };
}

export async function getArrangementById(arrangementId: string): Promise<ArrangementRow | null> {
  return (
    (await db.select().from(Arrangement).where(eq(Arrangement.id, arrangementId)).get()) ?? null
  );
}

export async function getArrangementByVersion(versionId: string): Promise<ArrangementRow | null> {
  const row = await db
    .select({ arrangement: Arrangement })
    .from(ArrangementVersion)
    .innerJoin(Arrangement, eq(ArrangementVersion.arrangementId, Arrangement.id))
    .where(eq(ArrangementVersion.id, versionId))
    .get();
  return row?.arrangement ?? null;
}

/**
 * An arrangement with its versions and their files (newest first), comments (oldest first) and
 * voice parts. `declineReason` is set while it's declined.
 */
export async function getArrangementDetail(arrangementId: string) {
  const row = await db
    .select({ arrangement: Arrangement, submitterName: User.name })
    .from(Arrangement)
    .leftJoin(User, eq(Arrangement.submittedBy, User.id))
    .where(eq(Arrangement.id, arrangementId))
    .get();
  if (!row) return null;

  const [versions, files, comments, parts] = await Promise.all([
    db
      .select({
        id: ArrangementVersion.id,
        versionNumber: ArrangementVersion.versionNumber,
        notes: ArrangementVersion.notes,
        uploadedAt: ArrangementVersion.uploadedAt,
        uploaderName: User.name,
      })
      .from(ArrangementVersion)
      .leftJoin(User, eq(ArrangementVersion.uploadedBy, User.id))
      .where(eq(ArrangementVersion.arrangementId, arrangementId))
      .orderBy(desc(ArrangementVersion.versionNumber))
      .all(),
    db
      .select({
        id: ArrangementFile.id,
        versionId: ArrangementFile.versionId,
        fileName: ArrangementFile.fileName,
        label: ArrangementFile.label,
        url: ArrangementFile.url,
      })
      .from(ArrangementFile)
      .innerJoin(ArrangementVersion, eq(ArrangementFile.versionId, ArrangementVersion.id))
      .where(eq(ArrangementVersion.arrangementId, arrangementId))
      .orderBy(asc(ArrangementFile.sortOrder), asc(ArrangementFile.fileName))
      .all(),
    db
      .select({
        id: ArrangementComment.id,
        versionNumber: ArrangementVersion.versionNumber,
        kind: ArrangementComment.kind,
        content: ArrangementComment.content,
        createdAt: ArrangementComment.createdAt,
        authorName: User.name,
      })
      .from(ArrangementComment)
      .innerJoin(ArrangementVersion, eq(ArrangementComment.versionId, ArrangementVersion.id))
      .leftJoin(User, eq(ArrangementComment.userId, User.id))
      .where(eq(ArrangementVersion.arrangementId, arrangementId))
      .orderBy(asc(ArrangementComment.createdAt))
      .all(),
    db
      .select({ id: Part.id, name: Part.name })
      .from(ArrangementPart)
      .innerJoin(Part, eq(ArrangementPart.partId, Part.id))
      .where(eq(ArrangementPart.arrangementId, arrangementId))
      .orderBy(asc(Part.sortOrder))
      .all(),
  ]);

  const filesOf = (versionId: string) => files.filter((f) => f.versionId === versionId);
  const declineReason =
    row.arrangement.status === "declined"
      ? (comments.findLast((c) => c.kind === "decline")?.content ?? null)
      : null;
  return {
    ...row.arrangement,
    submitterName: row.submitterName,
    declineReason,
    versions: versions.map((version, i) => ({
      ...version,
      files: filesOf(version.id).map(({ id, fileName, label, url }) => ({
        id,
        fileName,
        label: label ?? fileName,
        // Not in the version before this one, so it's what a reviewer should look at.
        isNew: i < versions.length - 1 && !filesOf(versions[i + 1].id).some((f) => f.url === url),
      })),
    })),
    comments,
    parts,
  };
}

async function getLatestVersion(arrangementId: string) {
  return db
    .select()
    .from(ArrangementVersion)
    .where(eq(ArrangementVersion.arrangementId, arrangementId))
    .orderBy(desc(ArrangementVersion.versionNumber))
    .get();
}

// ─── Mutations ──────────────────────────────────────────────────────────────

const NOT_FOUND = "Arrangement not found.";
const ALREADY_APPROVED = "This arrangement has already been approved.";
const ALREADY_DECLINED = "This arrangement has already been declined.";
const RESUBMIT = "Something went wrong with that upload. Reload the page and try again.";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Why an arrangement can't be approved or declined, or null when it's in review. */
function notInReview(arrangement: ArrangementRow | null): string | null {
  if (!arrangement) return NOT_FOUND;
  if (arrangement.status === "approved") return ALREADY_APPROVED;
  if (arrangement.status === "declined") return ALREADY_DECLINED;
  return null;
}

export interface ArrangementDetailsInput {
  title: string;
  composer?: string;
  arranger?: string;
  notes?: string;
  runTimeMinutes?: number;
  runTimeSeconds?: number;
  parts?: string[];
}

/** The columns and voice parts behind the details form, or why they can't be saved. */
async function checkDetails(input: ArrangementDetailsInput, ensembleId: string) {
  const title = input.title.trim();
  if (!title) return { error: "A title is required." };
  const partIds = [...new Set(input.parts ?? [])];
  if (!(await partsInEnsemble(partIds, ensembleId))) return { error: "Unknown voice part." };
  return {
    partIds,
    details: {
      title,
      composer: input.composer?.trim() || null,
      arranger: input.arranger?.trim() || null,
      runTime: toRunTime(input.runTimeMinutes, input.runTimeSeconds),
      notes: input.notes?.trim() || null,
    },
  };
}

const insertParts = (arrangementId: string, partIds: string[]) =>
  partIds.map((partId) =>
    db.insert(ArrangementPart).values({ id: crypto.randomUUID(), arrangementId, partId }),
  );

function filesError(uploads: ArrangementUpload[], kept = 0): string | null {
  const files = uploads.map(({ file }) => file);
  const problem = uploadProblem(files, kept);
  if (problem) return problem;
  for (const file of files) {
    const { valid, error } = validateSongFile(file);
    if (!valid) return error ?? "Invalid file.";
  }
  return null;
}

/**
 * Runs `store` for every item and, if one fails, deletes the objects made before it. One at a
 * time, because each upload is copied in memory while it's sent.
 */
async function storeAll<T>(items: T[], store: (item: T) => Promise<string>): Promise<string[]> {
  const urls: string[] = [];
  try {
    for (const item of items) urls.push(await store(item));
  } catch (error) {
    await Promise.all(urls.map((url) => deleteStorageFile(url)));
    throw error;
  }
  return urls;
}

type VersionFile = { fileName: string; label: string | null; url: string };

const uploadedFiles = (uploads: ArrangementUpload[], urls: string[]): VersionFile[] =>
  uploads.map(({ file, label }, i) => ({
    fileName: file.name,
    label: label?.trim() || null,
    url: urls[i],
  }));

const insertFiles = (versionId: string, files: VersionFile[]) =>
  files.map(({ fileName, label, url }, sortOrder) =>
    db
      .insert(ArrangementFile)
      .values({ id: crypto.randomUUID(), versionId, fileName, label, url, sortOrder }),
  );

export interface SubmitArrangementInput extends ArrangementDetailsInput {
  /**
   * The new arrangement's ID, chosen when the form was rendered. Sending the same form twice (a
   * second click during a slow upload) then finds the first one instead of adding a duplicate.
   */
  id?: string;
  files: ArrangementUpload[];
}

export async function submitArrangement(
  ensembleId: string,
  userId: string,
  input: SubmitArrangementInput,
): Promise<{ error: string } | { error?: undefined; arrangementId: string }> {
  const arrangementId = input.id ?? crypto.randomUUID();
  if (!UUID.test(arrangementId)) return { error: RESUBMIT };
  const alreadySubmitted = async () => {
    const existing = await getArrangementById(arrangementId);
    if (!existing) return null;
    return existing.ensembleId === ensembleId && existing.submittedBy === userId
      ? { arrangementId }
      : { error: RESUBMIT };
  };
  const earlier = await alreadySubmitted();
  if (earlier) return earlier;

  const checked = await checkDetails(input, ensembleId);
  if (checked.error !== undefined) return { error: checked.error };
  const error = filesError(input.files);
  if (error) return { error };

  const urls = await storeAll(input.files, ({ file }) => uploadArrangementFile(file, ensembleId));

  const versionId = crypto.randomUUID();
  try {
    await runBatch([
      db
        .insert(Arrangement)
        .values({ id: arrangementId, ensembleId, submittedBy: userId, ...checked.details }),
      ...insertParts(arrangementId, checked.partIds),
      db
        .insert(ArrangementVersion)
        .values({ id: versionId, arrangementId, versionNumber: 1, uploadedBy: userId }),
      ...insertFiles(versionId, uploadedFiles(input.files, urls)),
    ]);
  } catch (cause) {
    await Promise.all(urls.map((url) => deleteStorageFile(url)));
    const duplicate = await alreadySubmitted();
    if (duplicate) return duplicate;
    throw cause;
  }

  await notifyArrangementEvent(arrangementId, userId, { type: "submitted" });
  return { arrangementId };
}

export async function updateArrangement(
  arrangementId: string,
  input: ArrangementDetailsInput,
): Promise<{ error?: string }> {
  const arrangement = await getArrangementById(arrangementId);
  if (!arrangement) return { error: NOT_FOUND };
  if (arrangement.status === "approved") return { error: ALREADY_APPROVED };

  const checked = await checkDetails(input, arrangement.ensembleId);
  if (checked.error !== undefined) return { error: checked.error };

  await runBatch([
    db.update(Arrangement).set(checked.details).where(eq(Arrangement.id, arrangementId)),
    db.delete(ArrangementPart).where(eq(ArrangementPart.arrangementId, arrangementId)),
    ...insertParts(arrangementId, checked.partIds),
  ]);
  return {};
}

/** The given files, as long as they are this arrangement's own. */
async function getFilesToKeep(arrangementId: string, fileIds: string[]): Promise<VersionFile[]> {
  if (fileIds.length === 0) return [];
  return db
    .select({
      fileName: ArrangementFile.fileName,
      label: ArrangementFile.label,
      url: ArrangementFile.url,
    })
    .from(ArrangementFile)
    .innerJoin(ArrangementVersion, eq(ArrangementFile.versionId, ArrangementVersion.id))
    .where(
      and(
        inArray(ArrangementFile.id, fileIds),
        eq(ArrangementVersion.arrangementId, arrangementId),
      ),
    )
    .orderBy(asc(ArrangementFile.sortOrder), asc(ArrangementFile.fileName))
    .all();
}

/** Adds the next version, which also puts a declined arrangement back in review. */
export async function addArrangementVersion(
  arrangementId: string,
  userId: string,
  /**
   * `id` makes a repeated upload harmless, as in SubmitArrangementInput. `keep` are the IDs of
   * files from earlier versions that this one still has.
   */
  input: { id?: string; notes?: string; keep?: string[]; files: ArrangementUpload[] },
): Promise<{ error?: string }> {
  const arrangement = await getArrangementById(arrangementId);
  if (!arrangement) return { error: NOT_FOUND };

  const versionId = input.id ?? crypto.randomUUID();
  if (!UUID.test(versionId)) return { error: RESUBMIT };
  const alreadyUploaded = async () => {
    const existing = await getArrangementByVersion(versionId);
    if (!existing) return null;
    return existing.id === arrangementId ? {} : { error: RESUBMIT };
  };
  const earlier = await alreadyUploaded();
  if (earlier) return earlier;

  if (arrangement.status === "approved") return { error: ALREADY_APPROVED };
  const keep = [...new Set(input.keep ?? [])];
  const kept = await getFilesToKeep(arrangementId, keep);
  if (kept.length !== keep.length) return { error: RESUBMIT };
  const error = filesError(input.files, kept.length);
  if (error) return { error };

  const urls = await storeAll(input.files, ({ file }) =>
    uploadArrangementFile(file, arrangement.ensembleId),
  );
  const discardUploads = () => Promise.all(urls.map((url) => deleteStorageFile(url)));

  // A large upload takes a while, so someone may have approved or deleted it in the meantime.
  const current = await getArrangementById(arrangementId);
  if (!current || current.status === "approved") {
    await discardUploads();
    return { error: current ? ALREADY_APPROVED : NOT_FOUND };
  }

  const notes = input.notes?.trim() || null;
  try {
    await runBatch([
      db.insert(ArrangementVersion).values({
        id: versionId,
        arrangementId,
        // Numbered inside the insert so two uploads at once can't both take the same number.
        versionNumber: sql`(SELECT coalesce(max(${ArrangementVersion.versionNumber}), 0) + 1 FROM ${ArrangementVersion} WHERE ${ArrangementVersion.arrangementId} = ${arrangementId})`,
        notes,
        uploadedBy: userId,
      }),
      ...insertFiles(versionId, [...kept, ...uploadedFiles(input.files, urls)]),
      db
        .update(Arrangement)
        .set({ status: "in_review" })
        .where(and(eq(Arrangement.id, arrangementId), eq(Arrangement.status, "declined"))),
    ]);
  } catch (cause) {
    await discardUploads();
    const duplicate = await alreadyUploaded();
    if (duplicate) return duplicate;
    throw cause;
  }

  await notifyArrangementEvent(arrangementId, userId, { type: "version", notes });
  return {};
}

export async function addArrangementComment(
  versionId: string,
  userId: string,
  content: string,
): Promise<void> {
  const arrangement = await getArrangementByVersion(versionId);
  if (!arrangement) return;
  const trimmed = content.trim();
  await db
    .insert(ArrangementComment)
    .values({ id: crypto.randomUUID(), versionId, userId, content: trimmed });
  await notifyArrangementEvent(arrangement.id, userId, { type: "feedback", content: trimmed });
}

/** Sets which group reviews an ensemble's arrangements. With null, only admins can. */
export async function setArrangementReviewGroup(
  ensembleId: string,
  groupId: string | null,
): Promise<void> {
  await db
    .update(Ensemble)
    .set({ arrangementReviewGroupId: groupId })
    .where(eq(Ensemble.id, ensembleId));
}

/**
 * Approves an arrangement and adds it to the song library with its latest files attached.
 * `versionId` is the version the reviewer was looking at: if a newer one has been uploaded since,
 * nothing is approved, so nobody adopts files they haven't seen.
 */
export async function approveArrangement(
  arrangementId: string,
  versionId: string,
  approvedBy: string,
): Promise<{ error: string } | { error?: undefined; songId: string }> {
  const arrangement = await getArrangementById(arrangementId);
  const blocked = notInReview(arrangement);
  if (!arrangement || blocked) return { error: blocked ?? NOT_FOUND };

  const latest = await getLatestVersion(arrangementId);
  if (latest?.id !== versionId) {
    return { error: "A newer version has been uploaded. Review it before approving." };
  }

  const [parts, files] = await Promise.all([
    db
      .select({ partId: ArrangementPart.partId })
      .from(ArrangementPart)
      .where(eq(ArrangementPart.arrangementId, arrangementId))
      .all(),
    db
      .select()
      .from(ArrangementFile)
      .where(eq(ArrangementFile.versionId, versionId))
      .orderBy(asc(ArrangementFile.sortOrder), asc(ArrangementFile.fileName))
      .all(),
  ]);

  const urls = await storeAll(files, (file) =>
    copyArrangementToSongs(file.url, arrangement.ensembleId),
  );

  // The song reuses the arrangement's ID, so if two reviewers approve at the same moment the
  // second batch hits the primary key and rolls back instead of adding the song twice.
  const songId = arrangementId;
  try {
    await runBatch([
      db.insert(Song).values({
        id: songId,
        ensembleId: arrangement.ensembleId,
        name: arrangement.title,
        composer: arrangement.composer,
        arranger: arrangement.arranger,
        runTime: arrangement.runTime,
      }),
      ...parts.map(({ partId }) =>
        db.insert(SongPart).values({ id: crypto.randomUUID(), songId, partId }),
      ),
      ...files.map((file, i) =>
        db.insert(SongFile).values({
          id: crypto.randomUUID(),
          songId,
          name: file.label ?? file.fileName,
          url: urls[i],
          category: isAudioFile(file.fileName) ? "rehearsal_track" : "sheet_music",
          uploadedBy: approvedBy,
        }),
      ),
      db
        .update(Arrangement)
        .set({ status: "approved", approvedSongId: songId })
        .where(eq(Arrangement.id, arrangementId)),
    ]);
  } catch (error) {
    await Promise.all(urls.map((url) => deleteStorageFile(url)));
    const current = await getArrangementById(arrangementId);
    if (current?.status === "approved") return { error: ALREADY_APPROVED };
    throw error;
  }

  await notifyArrangementEvent(arrangementId, approvedBy, { type: "approved" });
  return { songId };
}

/** Declines an arrangement. The reason joins the feedback on its latest version. */
export async function declineArrangement(
  arrangementId: string,
  declinedBy: string,
  reason: string,
): Promise<{ error?: string }> {
  const content = reason.trim();
  if (!content) return { error: "Give a reason so the submitter knows what to change." };

  const declined = await db
    .update(Arrangement)
    .set({ status: "declined" })
    .where(and(eq(Arrangement.id, arrangementId), eq(Arrangement.status, "in_review")));
  if (declined.rowsAffected === 0) {
    return { error: notInReview(await getArrangementById(arrangementId)) ?? NOT_FOUND };
  }

  const latest = await getLatestVersion(arrangementId);
  if (latest) {
    await db.insert(ArrangementComment).values({
      id: crypto.randomUUID(),
      versionId: latest.id,
      userId: declinedBy,
      kind: "decline",
      content,
    });
  }
  await notifyArrangementEvent(arrangementId, declinedBy, { type: "declined", reason: content });
  return {};
}

/** Puts a declined arrangement back in review without needing a new version. */
export async function reopenArrangement(
  arrangementId: string,
  reopenedBy: string,
): Promise<{ error?: string }> {
  const reopened = await db
    .update(Arrangement)
    .set({ status: "in_review" })
    .where(and(eq(Arrangement.id, arrangementId), eq(Arrangement.status, "declined")));
  if (reopened.rowsAffected === 0) return { error: "Only a declined arrangement can be reopened." };
  await notifyArrangementEvent(arrangementId, reopenedBy, { type: "reopened" });
  return {};
}

/** Deletes an arrangement and its stored files. A song it was adopted as stays in the library. */
export async function deleteArrangement(arrangementId: string): Promise<void> {
  const [files] = await db.batch([
    db
      .selectDistinct({ url: ArrangementFile.url })
      .from(ArrangementFile)
      .innerJoin(ArrangementVersion, eq(ArrangementFile.versionId, ArrangementVersion.id))
      .where(eq(ArrangementVersion.arrangementId, arrangementId)),
    db.delete(Arrangement).where(eq(Arrangement.id, arrangementId)),
  ]);
  await Promise.all(files.map((file) => deleteStorageFile(file.url)));
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Combine minute/second form inputs into total seconds, or null when unset. */
export function toRunTime(minutes?: number, seconds?: number): number | null {
  return (minutes ?? 0) * 60 + (seconds ?? 0) || null;
}

export const STATUS_TAGS = {
  in_review: { label: "In Review", color: "warning" },
  approved: { label: "Approved", color: "success" },
  declined: { label: "Declined", color: "danger" },
} as const;

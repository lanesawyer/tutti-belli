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

/** What a user may do with an arrangement. Anyone without access to its ensemble may do nothing. */
export async function getArrangementPermissions(
  arrangement: Pick<ArrangementRow, "ensembleId" | "submittedBy" | "status">,
  user: Viewer,
) {
  const access = await getEnsembleAccess(user, arrangement.ensembleId);
  if (!access) return { canView: false, canReview: false, canUpload: false, canDelete: false };

  const { isAdmin } = access;
  const isSubmitter = arrangement.submittedBy === user.id;
  const canReview = isAdmin || (await isInReviewGroup(arrangement.ensembleId, user.id));
  return {
    canView: canReview || isSubmitter,
    canReview,
    canUpload: isAdmin || isSubmitter,
    canDelete: isAdmin || (isSubmitter && arrangement.status !== "approved"),
  };
}

/** A version's stored file, or null if it doesn't exist or the user can't see the arrangement. */
export async function getArrangementFileWithAccess(versionId: string, user: Viewer) {
  const row = await db
    .select({
      url: ArrangementVersion.url,
      name: ArrangementVersion.fileName,
      ensembleId: Arrangement.ensembleId,
      submittedBy: Arrangement.submittedBy,
      status: Arrangement.status,
    })
    .from(ArrangementVersion)
    .innerJoin(Arrangement, eq(ArrangementVersion.arrangementId, Arrangement.id))
    .where(eq(ArrangementVersion.id, versionId))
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

export async function getArrangementById(arrangementId: string): Promise<ArrangementRow | null> {
  return (
    (await db.select().from(Arrangement).where(eq(Arrangement.id, arrangementId)).get()) ?? null
  );
}

/** An arrangement with its versions (newest first), comments (oldest first) and voice parts. */
export async function getArrangementDetail(arrangementId: string) {
  const row = await db
    .select({ arrangement: Arrangement, submitterName: User.name })
    .from(Arrangement)
    .leftJoin(User, eq(Arrangement.submittedBy, User.id))
    .where(eq(Arrangement.id, arrangementId))
    .get();
  if (!row) return null;

  const [versions, comments, parts] = await Promise.all([
    db
      .select({
        id: ArrangementVersion.id,
        versionNumber: ArrangementVersion.versionNumber,
        fileName: ArrangementVersion.fileName,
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
        id: ArrangementComment.id,
        versionNumber: ArrangementVersion.versionNumber,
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

  return { ...row.arrangement, submitterName: row.submitterName, versions, comments, parts };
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

/** Why an arrangement can't be approved or declined, or null when it's in review. */
function notInReview(arrangement: ArrangementRow | null): string | null {
  if (!arrangement) return NOT_FOUND;
  if (arrangement.status === "approved") return ALREADY_APPROVED;
  if (arrangement.status === "declined") return ALREADY_DECLINED;
  return null;
}

export interface SubmitArrangementInput {
  title: string;
  composer?: string;
  arranger?: string;
  notes?: string;
  runTimeMinutes?: number;
  runTimeSeconds?: number;
  parts?: string[];
  file?: File;
}

export async function submitArrangement(
  ensembleId: string,
  userId: string,
  input: SubmitArrangementInput,
): Promise<{ error: string } | { error?: undefined; arrangementId: string }> {
  const title = input.title.trim();
  if (!title) return { error: "A title is required." };

  if (!input.file || input.file.size === 0) return { error: "An arrangement file is required." };
  const validation = validateSongFile(input.file);
  if (!validation.valid) return { error: validation.error ?? "Invalid file." };

  const partIds = [...new Set(input.parts ?? [])];
  if (!(await partsInEnsemble(partIds, ensembleId))) return { error: "Unknown voice part." };

  const url = await uploadArrangementFile(input.file, ensembleId);

  const arrangementId = crypto.randomUUID();
  await runBatch([
    db.insert(Arrangement).values({
      id: arrangementId,
      ensembleId,
      title,
      composer: input.composer?.trim() || null,
      arranger: input.arranger?.trim() || null,
      runTime: toRunTime(input.runTimeMinutes, input.runTimeSeconds),
      notes: input.notes?.trim() || null,
      submittedBy: userId,
    }),
    ...partIds.map((partId) =>
      db.insert(ArrangementPart).values({ id: crypto.randomUUID(), arrangementId, partId }),
    ),
    db.insert(ArrangementVersion).values({
      id: crypto.randomUUID(),
      arrangementId,
      versionNumber: 1,
      fileName: input.file.name,
      url,
      uploadedBy: userId,
    }),
  ]);

  return { arrangementId };
}

/** Adds the next version, which also puts a declined arrangement back in review. */
export async function addArrangementVersion(
  arrangementId: string,
  userId: string,
  input: { notes?: string; file?: File },
): Promise<{ error?: string }> {
  const arrangement = await getArrangementById(arrangementId);
  if (!arrangement) return { error: NOT_FOUND };
  if (arrangement.status === "approved") return { error: ALREADY_APPROVED };

  if (!input.file || input.file.size === 0) return { error: "A file is required." };
  const validation = validateSongFile(input.file);
  if (!validation.valid) return { error: validation.error };

  const url = await uploadArrangementFile(input.file, arrangement.ensembleId);

  // A large upload takes a while, so someone may have approved or deleted it in the meantime.
  const current = await getArrangementById(arrangementId);
  if (!current || current.status === "approved") {
    await deleteStorageFile(url);
    return { error: current ? ALREADY_APPROVED : NOT_FOUND };
  }

  await runBatch([
    db.insert(ArrangementVersion).values({
      id: crypto.randomUUID(),
      arrangementId,
      // Numbered inside the insert so two uploads at once can't both take the same number.
      versionNumber: sql`(SELECT coalesce(max(${ArrangementVersion.versionNumber}), 0) + 1 FROM ${ArrangementVersion} WHERE ${ArrangementVersion.arrangementId} = ${arrangementId})`,
      fileName: input.file.name,
      url,
      notes: input.notes?.trim() || null,
      uploadedBy: userId,
    }),
    db
      .update(Arrangement)
      .set({ status: "in_review" })
      .where(and(eq(Arrangement.id, arrangementId), eq(Arrangement.status, "declined"))),
  ]);

  return {};
}

export async function addArrangementComment(
  versionId: string,
  userId: string,
  content: string,
): Promise<void> {
  await db
    .insert(ArrangementComment)
    .values({ id: crypto.randomUUID(), versionId, userId, content: content.trim() });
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
 * Approves an arrangement and adds it to the song library with its latest file attached.
 * `versionId` is the version the reviewer was looking at: if a newer one has been uploaded since,
 * nothing is approved, so nobody adopts a file they haven't seen.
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

  const parts = await db
    .select({ partId: ArrangementPart.partId })
    .from(ArrangementPart)
    .where(eq(ArrangementPart.arrangementId, arrangementId))
    .all();

  const url = await copyArrangementToSongs(latest.url, arrangement.ensembleId);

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
      db.insert(SongFile).values({
        id: crypto.randomUUID(),
        songId,
        name: latest.fileName,
        url,
        category: isAudioFile(latest.fileName) ? "rehearsal_track" : "sheet_music",
        uploadedBy: approvedBy,
      }),
      db
        .update(Arrangement)
        .set({ status: "approved", approvedSongId: songId })
        .where(eq(Arrangement.id, arrangementId)),
    ]);
  } catch (error) {
    await deleteStorageFile(url);
    const current = await getArrangementById(arrangementId);
    if (current?.status === "approved") return { error: ALREADY_APPROVED };
    throw error;
  }

  return { songId };
}

export async function declineArrangement(arrangementId: string): Promise<{ error?: string }> {
  const declined = await db
    .update(Arrangement)
    .set({ status: "declined" })
    .where(and(eq(Arrangement.id, arrangementId), eq(Arrangement.status, "in_review")));
  if (declined.rowsAffected > 0) return {};
  return { error: notInReview(await getArrangementById(arrangementId)) ?? NOT_FOUND };
}

/** Deletes an arrangement and its stored files. A song it was adopted as stays in the library. */
export async function deleteArrangement(arrangementId: string): Promise<void> {
  const [versions] = await db.batch([
    db
      .select({ url: ArrangementVersion.url })
      .from(ArrangementVersion)
      .where(eq(ArrangementVersion.arrangementId, arrangementId)),
    db.delete(Arrangement).where(eq(Arrangement.id, arrangementId)),
  ]);
  await Promise.all(versions.map((v) => deleteStorageFile(v.url)));
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Combine minute/second form inputs into total seconds, or null when unset. */
export function toRunTime(minutes?: number, seconds?: number): number | null {
  return (minutes ?? 0) * 60 + (seconds ?? 0) || null;
}

export function isPdfFile(fileName: string): boolean {
  return /\.pdf$/i.test(fileName);
}

export function isAudioFile(fileName: string): boolean {
  return /\.mp3$/i.test(fileName);
}

export const STATUS_TAGS = {
  in_review: { label: "In Review", color: "warning" },
  approved: { label: "Approved", color: "success" },
  declined: { label: "Declined", color: "danger" },
} as const;

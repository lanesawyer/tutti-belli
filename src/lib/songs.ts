import {
  db,
  eq,
  and,
  inArray,
  EnsembleMember,
  Song,
  SongPart,
  SongFile,
  Part,
  Season,
  SeasonSong,
  User,
  runBatch,
} from "@db";
import { uploadSongFile, validateSongFile, deleteStorageFile } from "./storage";
import { getEnsembleBySlugOrId } from "./ensemble";
import type { Color } from "./bulma";

// ─── Queries ────────────────────────────────────────────────────────────────

export async function getSongDetailData(ensembleId: string, songId: string) {
  const ensemble = await getEnsembleBySlugOrId(ensembleId);
  if (!ensemble) {
    return {
      ensemble: null,
      song: null,
      parts: [],
      seasons: [],
      songPartsData: [],
      seasonSongsData: [],
      songFiles: [],
    };
  }

  const [song, parts, seasons, songPartsData, seasonSongsData, songFiles] = await Promise.all([
    db.select().from(Song).where(eq(Song.id, songId)).get(),
    db.select().from(Part).where(eq(Part.ensembleId, ensemble.id)).all(),
    db.select().from(Season).where(eq(Season.ensembleId, ensemble.id)).all(),
    db.select().from(SongPart).where(eq(SongPart.songId, songId)).all(),
    db.select().from(SeasonSong).where(eq(SeasonSong.songId, songId)).all(),
    db
      .select({
        id: SongFile.id,
        name: SongFile.name,
        url: SongFile.url,
        category: SongFile.category,
        uploadedAt: SongFile.uploadedAt,
        uploaderName: User.name,
      })
      .from(SongFile)
      .leftJoin(User, eq(SongFile.uploadedBy, User.id))
      .where(eq(SongFile.songId, songId))
      .all(),
  ]);

  return { ensemble, song, parts, seasons, songPartsData, seasonSongsData, songFiles };
}

/** Every song of an ensemble with its parts, seasons and files, plus the choices for its form. */
export async function getSongsPageData(ensembleId: string) {
  const ensembleSongIds = db
    .select({ id: Song.id })
    .from(Song)
    .where(eq(Song.ensembleId, ensembleId));

  const [songs, parts, seasons, songParts, seasonSongs, files] = await Promise.all([
    db.select().from(Song).where(eq(Song.ensembleId, ensembleId)).all(),
    db.select().from(Part).where(eq(Part.ensembleId, ensembleId)).orderBy(Part.sortOrder).all(),
    db.select().from(Season).where(eq(Season.ensembleId, ensembleId)).all(),
    db.select().from(SongPart).where(inArray(SongPart.songId, ensembleSongIds)).all(),
    db.select().from(SeasonSong).where(inArray(SeasonSong.songId, ensembleSongIds)).all(),
    db.select().from(SongFile).where(inArray(SongFile.songId, ensembleSongIds)).all(),
  ]);

  const partIds = idsBySong(songParts, (row) => row.partId);
  const seasonIds = idsBySong(seasonSongs, (row) => row.seasonId);
  return {
    songs: songs.map((song) => ({
      ...song,
      parts: parts.filter((part) => partIds.get(song.id)?.has(part.id)),
      seasons: seasons.filter((season) => seasonIds.get(song.id)?.has(season.id)),
      files: files.filter((file) => file.songId === song.id),
    })),
    parts,
    seasons,
  };
}

function idsBySong<T extends { songId: string }>(rows: T[], id: (row: T) => string) {
  const map = new Map<string, Set<string>>();
  for (const row of rows) map.set(row.songId, (map.get(row.songId) ?? new Set()).add(id(row)));
  return map;
}

export async function getSongFileWithAccess(fileId: string, userId: string) {
  const row = await db
    .select({ url: SongFile.url, name: SongFile.name, ensembleId: Song.ensembleId })
    .from(SongFile)
    .innerJoin(Song, eq(SongFile.songId, Song.id))
    .where(eq(SongFile.id, fileId))
    .get();

  if (!row) return null;

  const membership = await db
    .select()
    .from(EnsembleMember)
    .where(and(eq(EnsembleMember.ensembleId, row.ensembleId), eq(EnsembleMember.userId, userId)))
    .get();

  if (membership?.status !== "active") return null;

  return { url: row.url, name: row.name };
}

// ─── Actions ────────────────────────────────────────────────────────────────

const VALID_CATEGORIES = ["sheet_music", "rehearsal_track", "other", "link"] as const;

export interface SongInput {
  name: string;
  composer?: string;
  arranger?: string;
  runTimeMinutes: number;
  runTimeSeconds: number;
  parts: string[];
  seasons: string[];
}

export async function addSong(ensembleId: string, input: SongInput): Promise<void> {
  const name = input.name.trim();
  if (!name) return;

  const composer = input.composer?.trim() || null;
  const arranger = input.arranger?.trim() || null;
  const runTime = input.runTimeMinutes * 60 + input.runTimeSeconds || null;

  const songId = crypto.randomUUID();
  await runBatch([
    db.insert(Song).values({ id: songId, ensembleId, name, composer, arranger, runTime }),
    ...songLinkInserts(songId, input),
  ]);
}

function songLinkInserts(songId: string, input: SongInput) {
  return [
    ...[...new Set(input.parts)].map((partId) =>
      db.insert(SongPart).values({ id: crypto.randomUUID(), songId, partId }).onConflictDoNothing(),
    ),
    ...[...new Set(input.seasons)].map((seasonId) =>
      db
        .insert(SeasonSong)
        .values({ id: crypto.randomUUID(), songId, seasonId })
        .onConflictDoNothing(),
    ),
  ];
}

export interface EditSongInput extends SongInput {
  songId: string;
}

export async function editSong(input: EditSongInput): Promise<void> {
  const { songId } = input;
  const name = input.name.trim();
  if (!songId || !name) return;

  const composer = input.composer?.trim() || null;
  const arranger = input.arranger?.trim() || null;
  const runTime = input.runTimeMinutes * 60 + input.runTimeSeconds || null;

  await runBatch([
    db.update(Song).set({ name, composer, arranger, runTime }).where(eq(Song.id, songId)),
    db.delete(SongPart).where(eq(SongPart.songId, songId)),
    db.delete(SeasonSong).where(eq(SeasonSong.songId, songId)),
    ...songLinkInserts(songId, input),
  ]);
}

export async function deleteSong(songId: string): Promise<void> {
  if (!songId) return;

  // The file list is read in the same batch as the delete, and storage is only touched once the
  // rows are gone, so a failed delete never leaves rows pointing at deleted files.
  const [files] = await db.batch([
    db
      .select({ url: SongFile.url, category: SongFile.category })
      .from(SongFile)
      .where(eq(SongFile.songId, songId)),
    db.delete(Song).where(eq(Song.id, songId)),
  ]);
  await Promise.all(
    files.filter((f) => f.category !== "link").map((f) => deleteStorageFile(f.url)),
  );
}

export interface AddSongFileInput {
  songId: string;
  fileName: string;
  category: (typeof VALID_CATEGORIES)[number];
  fileUrl?: string;
  file?: File;
}

export async function addSongFile(
  input: AddSongFileInput,
  uploadedBy: string,
  ensembleId?: string,
): Promise<{ error?: string }> {
  const { songId } = input;
  const name = input.fileName.trim();
  const category = (VALID_CATEGORIES as readonly string[]).includes(input.category)
    ? (input.category as (typeof VALID_CATEGORIES)[number])
    : "other";

  if (!songId || !name) return {};

  let url: string;

  if (category === "link") {
    url = input.fileUrl?.trim() ?? "";
    if (!url) return { error: "A URL is required for links." };
    // Links render as <a href> for every member, so only allow web URLs (no javascript: etc.).
    if (!/^https?:\/\//i.test(url)) return { error: "Links must start with http:// or https://." };
  } else if (input.file && input.file.size > 0) {
    if (!ensembleId) return { error: "Missing ensemble context for upload." };
    const validation = validateSongFile(input.file);
    if (!validation.valid) return { error: validation.error };
    url = await uploadSongFile(input.file, ensembleId);
  } else {
    return { error: "A file is required." };
  }

  await db
    .insert(SongFile)
    .values({ id: crypto.randomUUID(), songId, name, url, category, uploadedBy });
  return {};
}

export async function deleteSongFile(fileId: string): Promise<void> {
  if (!fileId) return;

  const file = await db.select().from(SongFile).where(eq(SongFile.id, fileId)).get();
  if (file && file.category !== "link") await deleteStorageFile(file.url);
  await db.delete(SongFile).where(eq(SongFile.id, fileId));
}

// ─── Helpers ────────────────────────────────────────────────────────────────

export function formatRuntime(seconds: number | null): string {
  if (!seconds) return "-";
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function categoryLabel(cat: string): string {
  if (cat === "sheet_music") return "Sheet Music";
  if (cat === "rehearsal_track") return "Rehearsal Track";
  if (cat === "link") return "Link";
  return "Other";
}

export function categoryColor(cat: string): Color {
  if (cat === "sheet_music") return "success";
  if (cat === "rehearsal_track") return "warning";
  if (cat === "link") return "info";
  return "light";
}

/** Links open the site itself; everything else comes from storage, which checks who may see it. */
export function songFileHref(file: { id: string; category: string; url: string }): string {
  return file.category === "link" ? file.url : `/files/${file.id}`;
}

/** A song as the fields of its form, the shape `fillForm` takes. */
export function songFormFields(song: {
  id: string;
  name: string;
  composer: string | null;
  arranger: string | null;
  runTime: number | null;
  parts: { id: string }[];
  seasons: { id: string }[];
}): Record<string, string[]> {
  return {
    songId: [song.id],
    name: [song.name],
    composer: [song.composer ?? ""],
    arranger: [song.arranger ?? ""],
    runTimeMinutes: song.runTime ? [String(Math.floor(song.runTime / 60))] : [],
    runTimeSeconds: song.runTime ? [String(song.runTime % 60)] : [],
    parts: song.parts.map((part) => part.id),
    seasons: song.seasons.map((season) => season.id),
  };
}

export function getYouTubeId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname === "youtu.be") return u.pathname.slice(1).split("?")[0];
    if (u.hostname.includes("youtube.com")) return u.searchParams.get("v");
  } catch {}
  return null;
}

/** The active season and its songs, or null if the ensemble has no active season. */
export async function getActiveSeasonRepertoire(ensembleId: string) {
  const season = await db
    .select()
    .from(Season)
    .where(and(eq(Season.ensembleId, ensembleId), eq(Season.isActive, 1)))
    .get();
  if (!season) return null;
  const songs = await db
    .select({
      id: Song.id,
      name: Song.name,
      composer: Song.composer,
      arranger: Song.arranger,
      runTime: Song.runTime,
    })
    .from(SeasonSong)
    .innerJoin(Song, eq(SeasonSong.songId, Song.id))
    .where(eq(SeasonSong.seasonId, season.id))
    .orderBy(Song.name)
    .all();
  return { season, songs };
}

import {
  db,
  asc,
  eq,
  inArray,
  Announcement,
  Arrangement,
  ArrangementComment,
  ArrangementFile,
  ArrangementPart,
  ArrangementVersion,
  Attendance,
  Audition,
  AuditionSignup,
  Ensemble,
  EnsembleLink,
  EnsembleMember,
  Equipment,
  Event,
  EventProgram,
  EventRsvp,
  Group,
  GroupMembership,
  MemberPart,
  Part,
  Season,
  SeasonMembership,
  SeasonSong,
  Song,
  SongFile,
  SongPart,
  Task,
  TaskCompletion,
  User,
} from "@db";
import { APP_NAME } from "./config";
import { csvFile, toCSV, type CsvColumn } from "./csv";
import { isRsvpEnabled } from "./event-info";
import { uniqueFileNames, withStoredExtension } from "./file-names";
import { categoryLabel, formatRuntime } from "./songs";
import { getFileStream, imageKey } from "./storage";
import { instantToZonedInputs } from "./timezone";
import { zipStream, type ZipEntry } from "./zip";

type EnsembleRow = typeof Ensemble.$inferSelect;
type Cell = ReturnType<CsvColumn<unknown>["value"]>;

interface StoredFile {
  path: string;
  key: string;
  uploadedAt?: Date;
}

/**
 * Everything an ensemble has put into the app, as a zip of spreadsheets and the uploaded files.
 * The database is read before this returns, so an error there is still an ordinary error page.
 * Uploaded files are fetched from storage one by one as the zip is downloaded.
 *
 * Every table that belongs to an ensemble must be in here or be left out on purpose;
 * tests/integration/ensemble-export.test.ts has the list.
 */
export async function exportEnsemble(
  ensemble: EnsembleRow,
  now = new Date(),
): Promise<ReadableStream<Uint8Array>> {
  const { sheets, files, readme } = await collect(ensemble, now);

  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { name: "README.txt", content: readme, lastModified: now };
    for (const [name, csv] of Object.entries(sheets)) {
      yield { name, content: csvFile(csv), lastModified: now };
    }

    const image = inlineImage(ensemble.imageUrl);
    if (image) yield { ...image, lastModified: now };

    const missing: string[] = [];
    for (const { path, key, uploadedAt } of files) {
      const stored = await openFile(path, key);
      if (stored) yield { name: path, content: stored.body, lastModified: uploadedAt ?? now };
      else missing.push(path);
    }
    if (missing.length > 0) {
      const content = `These files are listed in ${APP_NAME} but are no longer in its storage:\r\n\r\n${missing.join("\r\n")}\r\n`;
      yield { name: "missing-files.txt", content, lastModified: now };
    }
  }

  return zipStream(entries());
}

/** Any error but a missing file ends the download, which can't show a page saying why anymore. */
async function openFile(path: string, key: string) {
  try {
    return await getFileStream(key);
  } catch (error) {
    console.error(`[export] couldn't read "${path}" (${key}):`, error);
    throw error;
  }
}

/** Images uploaded before they moved to storage are data URIs in the database. */
function inlineImage(url: string | null): ZipEntry | null {
  const match = /^data:image\/([a-z]+);base64,(.+)$/s.exec(url ?? "");
  if (!match) return null;
  const extension = match[1] === "jpeg" ? "jpg" : match[1];
  return { name: `ensemble-image.${extension}`, content: Buffer.from(match[2], "base64") };
}

async function readTables(ensembleId: string) {
  const eventIds = db.select({ id: Event.id }).from(Event).where(eq(Event.ensembleId, ensembleId));
  const seasonIds = db
    .select({ id: Season.id })
    .from(Season)
    .where(eq(Season.ensembleId, ensembleId));
  const groupIds = db.select({ id: Group.id }).from(Group).where(eq(Group.ensembleId, ensembleId));
  const songIds = db.select({ id: Song.id }).from(Song).where(eq(Song.ensembleId, ensembleId));
  const taskIds = db.select({ id: Task.id }).from(Task).where(eq(Task.ensembleId, ensembleId));
  const auditionIds = db
    .select({ id: Audition.id })
    .from(Audition)
    .where(eq(Audition.ensembleId, ensembleId));
  const membershipIds = db
    .select({ id: EnsembleMember.id })
    .from(EnsembleMember)
    .where(eq(EnsembleMember.ensembleId, ensembleId));
  const arrangementIds = db
    .select({ id: Arrangement.id })
    .from(Arrangement)
    .where(eq(Arrangement.ensembleId, ensembleId));
  const versionIds = db
    .select({ id: ArrangementVersion.id })
    .from(ArrangementVersion)
    .where(inArray(ArrangementVersion.arrangementId, arrangementIds));

  // One batch is one transaction, so the spreadsheets agree with each other.
  const [
    links,
    parts,
    memberships,
    memberParts,
    seasons,
    seasonMembers,
    seasonSongs,
    groups,
    groupMembers,
    events,
    attendance,
    rsvps,
    programs,
    announcements,
    songs,
    songParts,
    songFiles,
    tasks,
    taskCompletions,
    auditions,
    auditionSignups,
    arrangements,
    arrangementParts,
    versions,
    arrangementFiles,
    comments,
    equipment,
  ] = await db.batch([
    db
      .select()
      .from(EnsembleLink)
      .where(eq(EnsembleLink.ensembleId, ensembleId))
      .orderBy(asc(EnsembleLink.sortOrder)),
    db.select().from(Part).where(eq(Part.ensembleId, ensembleId)).orderBy(asc(Part.sortOrder)),
    db.select().from(EnsembleMember).where(eq(EnsembleMember.ensembleId, ensembleId)),
    db.select().from(MemberPart).where(inArray(MemberPart.membershipId, membershipIds)),
    db
      .select()
      .from(Season)
      .where(eq(Season.ensembleId, ensembleId))
      .orderBy(asc(Season.startDate), asc(Season.createdAt)),
    db.select().from(SeasonMembership).where(inArray(SeasonMembership.seasonId, seasonIds)),
    db.select().from(SeasonSong).where(inArray(SeasonSong.seasonId, seasonIds)),
    db.select().from(Group).where(eq(Group.ensembleId, ensembleId)).orderBy(asc(Group.name)),
    db.select().from(GroupMembership).where(inArray(GroupMembership.groupId, groupIds)),
    db.select().from(Event).where(eq(Event.ensembleId, ensembleId)).orderBy(asc(Event.scheduledAt)),
    db.select().from(Attendance).where(inArray(Attendance.eventId, eventIds)),
    db.select().from(EventRsvp).where(inArray(EventRsvp.eventId, eventIds)),
    db
      .select()
      .from(EventProgram)
      .where(inArray(EventProgram.eventId, eventIds))
      .orderBy(asc(EventProgram.sortOrder)),
    db
      .select()
      .from(Announcement)
      .where(eq(Announcement.ensembleId, ensembleId))
      .orderBy(asc(Announcement.createdAt)),
    db.select().from(Song).where(eq(Song.ensembleId, ensembleId)).orderBy(asc(Song.name)),
    db.select().from(SongPart).where(inArray(SongPart.songId, songIds)),
    db
      .select()
      .from(SongFile)
      .where(inArray(SongFile.songId, songIds))
      .orderBy(asc(SongFile.uploadedAt)),
    db.select().from(Task).where(eq(Task.ensembleId, ensembleId)).orderBy(asc(Task.sortOrder)),
    db.select().from(TaskCompletion).where(inArray(TaskCompletion.taskId, taskIds)),
    db
      .select()
      .from(Audition)
      .where(eq(Audition.ensembleId, ensembleId))
      .orderBy(asc(Audition.createdAt)),
    db.select().from(AuditionSignup).where(inArray(AuditionSignup.auditionId, auditionIds)),
    db
      .select()
      .from(Arrangement)
      .where(eq(Arrangement.ensembleId, ensembleId))
      .orderBy(asc(Arrangement.createdAt)),
    db.select().from(ArrangementPart).where(inArray(ArrangementPart.arrangementId, arrangementIds)),
    db
      .select()
      .from(ArrangementVersion)
      .where(inArray(ArrangementVersion.arrangementId, arrangementIds))
      .orderBy(asc(ArrangementVersion.versionNumber)),
    db
      .select()
      .from(ArrangementFile)
      .where(inArray(ArrangementFile.versionId, versionIds))
      .orderBy(asc(ArrangementFile.sortOrder), asc(ArrangementFile.fileName)),
    db
      .select()
      .from(ArrangementComment)
      .where(inArray(ArrangementComment.versionId, versionIds))
      .orderBy(asc(ArrangementComment.createdAt)),
    db
      .select()
      .from(Equipment)
      .where(eq(Equipment.ensembleId, ensembleId))
      .orderBy(asc(Equipment.name)),
  ]);

  const userIds = new Set(
    [
      ...memberships.map((r) => r.userId),
      ...seasonMembers.map((r) => r.userId),
      ...groupMembers.map((r) => r.userId),
      ...attendance.map((r) => r.userId),
      ...rsvps.map((r) => r.userId),
      ...announcements.map((r) => r.createdBy),
      ...songFiles.map((r) => r.uploadedBy),
      ...taskCompletions.flatMap((r) => [r.userId, r.completedBy]),
      ...auditionSignups.map((r) => r.userId),
      ...arrangements.map((r) => r.submittedBy),
      ...versions.map((r) => r.uploadedBy),
      ...comments.map((r) => r.userId),
    ].filter((id) => id !== null),
  );
  const users = await db
    .select({ id: User.id, name: User.name, email: User.email })
    .from(User)
    .where(inArray(User.id, [...userIds]))
    .all();

  return {
    links,
    parts,
    memberships,
    memberParts,
    seasons,
    seasonMembers,
    seasonSongs,
    groups,
    groupMembers,
    events,
    attendance,
    rsvps,
    programs,
    announcements,
    songs,
    songParts,
    songFiles,
    tasks,
    taskCompletions,
    auditions,
    auditionSignups,
    arrangements,
    arrangementParts,
    versions,
    arrangementFiles,
    comments,
    equipment,
    users,
  };
}

async function collect(ensemble: EnsembleRow, now: Date) {
  const data = await readTables(ensemble.id);

  const users = byId(data.users);
  const memberIds = new Set(data.memberships.map((m) => m.userId));
  const parts = byId(data.parts);
  const seasons = byId(data.seasons);
  const groups = byId(data.groups);
  const events = byId(data.events);
  const songs = byId(data.songs);
  const tasks = byId(data.tasks);
  const auditions = byId(data.auditions);
  const arrangements = byId(data.arrangements);
  const versions = byId(data.versions);

  const name = (userId: string | null) => users.get(userId ?? "")?.name;
  // Admins can't see the address of someone who has left, which may have changed since.
  const email = (userId: string) => (memberIds.has(userId) ? users.get(userId)?.email : undefined);
  const person = { Name: byUser(name), Email: byUser(email) };

  // Dates read the way the app shows them: in the ensemble's timezone.
  const dateTime = (instant: Date | null | undefined) => {
    if (!instant) return "";
    const { date, time } = instantToZonedInputs(instant, ensemble.timezone);
    return `${date} ${time}`;
  };
  // Season dates are calendar days, stored as midnight UTC.
  const day = (date: Date | null) => date?.toISOString().slice(0, 10);

  const eventStart = new Map(data.events.map((e) => [e.id, dateTime(e.scheduledAt)]));
  const event = {
    Event: (r: { eventId: string }) => events.get(r.eventId)?.title,
    "Event Starts": (r: { eventId: string }) => eventStart.get(r.eventId),
  };

  // In the ensemble's own order of its parts, which data.parts is in.
  const partOrder = new Map(data.parts.map((part, i) => [part.id, i]));
  const partNames = <T extends { partId: string }>(rows: T[], owner: (row: T) => string) =>
    listsOf(
      rows.toSorted((x, y) => partOrder.get(x.partId)! - partOrder.get(y.partId)!),
      owner,
      (r) => parts.get(r.partId)?.name,
    );
  const memberParts = partNames(data.memberParts, (r) => r.membershipId);
  const songParts = partNames(data.songParts, (r) => r.songId);
  const arrangementParts = partNames(data.arrangementParts, (r) => r.arrangementId);
  const songSeasons = listsOf(
    data.seasonSongs,
    (r) => r.songId,
    (r) => seasons.get(r.seasonId)?.name,
  );

  const files: StoredFile[] = [];
  const ensembleImage = ensemble.imageUrl ? imageKey(ensemble.imageUrl) : null;
  if (ensembleImage) {
    const extension = ensembleImage.slice(ensembleImage.lastIndexOf("."));
    files.push({ path: `ensemble-image${extension}`, key: ensembleImage });
  }

  // Each song and arrangement has a folder of its own, even if two have the same name.
  const folders = (rows: { id: string; name: string }[]) => {
    const unique = uniqueFileNames();
    return new Map(rows.map((r) => [r.id, { name: unique(r.name), fileName: uniqueFileNames() }]));
  };

  const songFolders = folders(data.songs);
  const songFilePaths = new Map<string, string>();
  for (const file of data.songFiles) {
    if (file.category === "link") continue;
    const folder = songFolders.get(file.songId)!;
    const fileName = folder.fileName(withStoredExtension(file.name, file.url));
    const path = `songs/${folder.name}/${fileName}`;
    songFilePaths.set(file.id, path);
    files.push({ path, key: file.url, uploadedAt: file.uploadedAt });
  }

  const arrangementFolders = folders(
    data.arrangements.map(({ id, title }) => ({ id, name: title })),
  );
  const versionFolders = new Map(
    data.versions.map((v) => {
      const { name } = arrangementFolders.get(v.arrangementId)!;
      const path = `arrangements/${name}/version ${v.versionNumber}`;
      return [v.id, { path, fileName: uniqueFileNames() }];
    }),
  );
  // A file carried over to the next version is the same stored object: include it once, in the
  // version it was uploaded for.
  const arrangementFilePaths = new Map<string, string>();
  const arrangementFiles = data.arrangementFiles.toSorted(
    (a, b) => versions.get(a.versionId)!.versionNumber - versions.get(b.versionId)!.versionNumber,
  );
  for (const file of arrangementFiles) {
    if (arrangementFilePaths.has(file.url)) continue;
    const folder = versionFolders.get(file.versionId)!;
    const path = `${folder.path}/${folder.fileName(withStoredExtension(file.fileName, file.url))}`;
    arrangementFilePaths.set(file.url, path);
    files.push({ path, key: file.url, uploadedAt: versions.get(file.versionId)!.uploadedAt });
  }
  const arrangementOf = (versionId: string) =>
    arrangements.get(versions.get(versionId)!.arrangementId)!;
  const version = {
    Arrangement: (r: { versionId: string }) => arrangementOf(r.versionId).title,
    Version: (r: { versionId: string }) => versions.get(r.versionId)!.versionNumber,
  };

  const sheets = {
    "ensemble.csv": sheet([ensemble], {
      Name: (r) => r.name,
      Description: (r) => r.description,
      Timezone: (r) => r.timezone,
      "Discord Link": (r) => r.discordLink,
      "Code of Conduct": (r) => r.codeOfConduct,
      "Check-in Opens (minutes before)": (r) => r.checkInStartMinutes,
      "Check-in Closes (minutes after start)": (r) => r.checkInEndMinutes,
      "Arrangement Review Group": (r) => groups.get(r.arrangementReviewGroupId ?? "")?.name,
      Created: (r) => dateTime(r.createdAt),
    }),
    "links.csv": sheet(data.links, { Label: (r) => r.label, URL: (r) => r.url }),
    "members.csv": sheet(data.memberships, {
      ...person,
      Role: (r) => r.role,
      Status: (r) => r.status,
      Parts: (r) => memberParts(r.id),
      Joined: (r) => dateTime(r.joinedAt),
      "Agreed to Code of Conduct": (r) => dateTime(r.agreedToCodeOfConductAt),
    }),
    "parts.csv": sheet(data.parts, { Name: (r) => r.name }),
    "groups.csv": sheet(data.groups, {
      Name: (r) => r.name,
      Description: (r) => r.description,
    }),
    "group-members.csv": sheet(data.groupMembers, {
      Group: (r) => groups.get(r.groupId)?.name,
      ...person,
      Role: (r) => r.role,
      Added: (r) => dateTime(r.addedAt),
    }),
    "seasons.csv": sheet(data.seasons, {
      Name: (r) => r.name,
      Starts: (r) => day(r.startDate),
      Ends: (r) => day(r.endDate),
      Active: (r) => yesNo(r.isActive === 1),
    }),
    "season-members.csv": sheet(data.seasonMembers, {
      Season: (r) => seasons.get(r.seasonId)?.name,
      ...person,
      Joined: (r) => dateTime(r.joinedAt),
    }),
    "events.csv": sheet(data.events, {
      Title: (r) => r.title,
      Category: (r) => r.category,
      Starts: (r) => eventStart.get(r.id),
      "Duration (minutes)": (r) => r.durationMinutes,
      Location: (r) => r.location,
      Description: (r) => r.description,
      Season: (r) => seasons.get(r.seasonId)?.name,
      Group: (r) => groups.get(r.groupId ?? "")?.name,
      "Asks for RSVPs": (r) => yesNo(isRsvpEnabled(r)),
    }),
    "event-programs.csv": sheet(data.programs, {
      ...event,
      Type: (r) => r.type,
      Item: (r) => songs.get(r.songId ?? "")?.name ?? r.label,
      "Length (minutes)": (r) => r.length,
      Notes: (r) => r.notes,
    }),
    "attendance.csv": sheet(data.attendance, {
      ...event,
      ...person,
      "Checked In": (r) => dateTime(r.checkedInAt),
      Method: (r) => r.checkedInMethod,
    }),
    "rsvps.csv": sheet(data.rsvps, {
      ...event,
      ...person,
      Response: (r) => r.response,
      Responded: (r) => dateTime(r.respondedAt),
    }),
    "songs.csv": sheet(data.songs, {
      Name: (r) => r.name,
      Composer: (r) => r.composer,
      Arranger: (r) => r.arranger,
      "Run Time": (r) => (r.runTime ? formatRuntime(r.runTime) : ""),
      Parts: (r) => songParts(r.id),
      Seasons: (r) => songSeasons(r.id),
      Added: (r) => dateTime(r.createdAt),
    }),
    "song-files.csv": sheet(data.songFiles, {
      Song: (r) => songs.get(r.songId)?.name,
      Name: (r) => r.name,
      Category: (r) => categoryLabel(r.category),
      "File or Link": (r) => songFilePaths.get(r.id) ?? r.url,
      "Uploaded By": (r) => name(r.uploadedBy),
      Uploaded: (r) => dateTime(r.uploadedAt),
    }),
    "arrangements.csv": sheet(data.arrangements, {
      Title: (r) => r.title,
      Composer: (r) => r.composer,
      Arranger: (r) => r.arranger,
      "Run Time": (r) => (r.runTime ? formatRuntime(r.runTime) : ""),
      Parts: (r) => arrangementParts(r.id),
      Notes: (r) => r.notes,
      Status: (r) => r.status,
      "Approved as Song": (r) => songs.get(r.approvedSongId ?? "")?.name,
      "Submitted By": (r) => name(r.submittedBy),
      Submitted: (r) => dateTime(r.createdAt),
    }),
    "arrangement-versions.csv": sheet(data.versions, {
      Arrangement: (r) => arrangements.get(r.arrangementId)?.title,
      Version: (r) => r.versionNumber,
      Notes: (r) => r.notes,
      "Uploaded By": (r) => name(r.uploadedBy),
      Uploaded: (r) => dateTime(r.uploadedAt),
    }),
    "arrangement-files.csv": sheet(arrangementFiles, {
      ...version,
      Name: (r) => r.label ?? r.fileName,
      File: (r) => arrangementFilePaths.get(r.url),
    }),
    "arrangement-comments.csv": sheet(data.comments, {
      ...version,
      By: (r) => name(r.userId),
      Kind: (r) => r.kind,
      Comment: (r) => r.content,
      Posted: (r) => dateTime(r.createdAt),
    }),
    "auditions.csv": sheet(data.auditions, {
      Title: (r) => r.title,
      Song: (r) => songs.get(r.songId ?? "")?.name,
      Description: (r) => r.description,
      Held: (r) => dateTime(r.scheduledAt),
      Location: (r) => r.location,
      "Signup Deadline": (r) => dateTime(r.signupDeadline),
      Status: (r) => r.status,
      Closed: (r) => dateTime(r.closedAt),
    }),
    "audition-signups.csv": sheet(data.auditionSignups, {
      Audition: (r) => auditions.get(r.auditionId)?.title,
      ...person,
      Selected: (r) => yesNo(r.selected),
      "Signed Up": (r) => dateTime(r.createdAt),
    }),
    "tasks.csv": sheet(data.tasks, {
      Title: (r) => r.title,
      Description: (r) => r.description,
      Season: (r) => seasons.get(r.seasonId ?? "")?.name,
    }),
    "task-completions.csv": sheet(data.taskCompletions, {
      Task: (r) => tasks.get(r.taskId)?.title,
      ...person,
      Completed: (r) => dateTime(r.completedAt),
      "Marked By": (r) => name(r.completedBy),
    }),
    "announcements.csv": sheet(data.announcements, {
      Title: (r) => r.title,
      Content: (r) => r.content,
      "Posted By": (r) => name(r.createdBy),
      Posted: (r) => dateTime(r.createdAt),
      Updated: (r) => dateTime(r.updatedAt),
    }),
    "equipment.csv": sheet(data.equipment, {
      Name: (r) => r.name,
      Quantity: (r) => r.quantity,
      Location: (r) => r.location,
      Condition: (r) => r.condition,
      Notes: (r) => r.notes,
    }),
  };

  return { sheets, files, readme: readmeText(ensemble, dateTime(now)) };
}

function readmeText(ensemble: EnsembleRow, exportedAt: string): string {
  return [
    `${ensemble.name}: everything from ${APP_NAME}`,
    `Exported ${exportedAt}`,
    "",
    "The .csv files open in Excel, Numbers, Google Sheets and other spreadsheet apps.",
    "The songs and arrangements folders have the uploaded sheet music and recordings.",
    "song-files.csv and arrangement-files.csv say which file belongs to what.",
    "",
    `- Dates and times are in the ${ensemble.timezone} timezone.`,
    "- Text that starts with =, +, - or @ has a ' in front, so a spreadsheet app doesn't run it",
    "  as a formula.",
    "- People who have left the ensemble are listed by name, without their email address.",
    "- An arrangement file kept from one version to the next is included once, in the version it",
    "  was first uploaded for.",
    "",
    "Not included: passwords, phone numbers and profile pictures, which belong to each person's",
    "own account, and invite codes, check-in codes and the Discord webhook URL, which work like",
    "passwords.",
    "",
    "This export has personal information about your members. Keep it somewhere safe.",
    "",
  ].join("\r\n");
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** A CSV with a column for each key, in the order they are written. */
function sheet<T>(rows: T[], columns: Record<string, (row: T) => Cell>): string {
  return toCSV(
    rows,
    Object.entries(columns).map(([header, value]) => ({ header, value })),
  );
}

function byId<T extends { id: string }>(rows: T[]): Map<string, T> {
  return new Map(rows.map((row) => [row.id, row]));
}

const byUser =
  (value: (userId: string) => Cell) =>
  (row: { userId: string }): Cell =>
    value(row.userId);

const yesNo = (value: boolean) => (value ? "yes" : "no");

/** Looks up what belongs to a record as one cell, such as the parts of a song: "Alto; Tenor". */
function listsOf<T>(
  rows: T[],
  owner: (row: T) => string,
  value: (row: T) => string | undefined,
): (ownerId: string) => string {
  const grouped = Map.groupBy(rows, owner);
  return (ownerId) =>
    (grouped.get(ownerId) ?? [])
      .map(value)
      .filter((v) => v !== undefined)
      .join("; ");
}

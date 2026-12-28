/**
 * Song files are shown under a name someone typed, such as "Soprano Sheet Music", which has no
 * extension. Adds the one from the stored object's key, so the download opens in the right app.
 */
export function withStoredExtension(name: string, key: string): string {
  const extension = /\.(pdf|mp3)$/i.exec(key)?.[0].toLowerCase();
  if (!extension || name.toLowerCase().endsWith(extension)) return name;
  return name + extension;
}

const MAX_NAME_LENGTH = 100;
// Names Windows keeps for devices, with or without an extension.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** A name someone typed as one file or folder name that Windows, macOS and Linux all accept. */
export function safeFileName(name: string): string {
  const cleaned = name
    .toWellFormed()
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, "_")
    .trim();
  const extension = /\.[a-z0-9]{1,5}$/i.exec(cleaned)?.[0] ?? "";
  // By code point, so an emoji at the limit isn't cut in half.
  const stem = Array.from(cleaned.slice(0, cleaned.length - extension.length))
    .slice(0, MAX_NAME_LENGTH)
    .join("");
  // Windows drops trailing dots and spaces. This also turns ".." into nothing.
  const safe = (stem + extension).replace(/[. ]+$/, "") || "Untitled";
  return RESERVED.test(safe) ? `_${safe}` : safe;
}

/**
 * Gives out safe names within one folder, numbering repeats: "Score.pdf", "Score (2).pdf". Names
 * that differ only in case count as repeats, since Windows and macOS treat them as the same file.
 */
export function uniqueFileNames(): (name: string) => string {
  const taken = new Set<string>();
  return (name) => {
    const safe = safeFileName(name);
    const [, stem, extension] = /^(.*?)(\.[a-z0-9]{1,5})?$/is.exec(safe)!;
    let candidate = safe;
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
      candidate = `${stem} (${n})${extension ?? ""}`;
    }
    taken.add(candidate.toLowerCase());
    return candidate;
  };
}

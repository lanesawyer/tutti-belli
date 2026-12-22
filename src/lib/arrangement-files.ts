// Shared by the server and the file picker's browser script, so nothing here may import the
// database or storage.

export const MAX_UPLOAD_FILES = 20;
/** For all the files in one upload together. */
export const MAX_UPLOAD_MB = 100;

export function isPdfFile(fileName: string): boolean {
  return /\.pdf$/i.test(fileName);
}

export function isAudioFile(fileName: string): boolean {
  return /\.mp3$/i.test(fileName);
}

/** "Soprano_track-v2.mp3" as a starting point for a name: "Soprano track v2". */
export function labelFromFileName(fileName: string): string {
  return (
    fileName
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .trim() || fileName
  );
}

/** Why these files can't go up as one version, or null. `kept` counts files carried over. */
export function uploadProblem(
  files: { name: string; size: number }[],
  kept = 0,
  limits = { files: MAX_UPLOAD_FILES, mb: MAX_UPLOAD_MB },
): string | null {
  if (files.length + kept === 0) return "Add at least one PDF or MP3.";
  if (files.length + kept > limits.files) return `A version can have up to ${limits.files} files.`;
  const wrong = files.find((file) => !isPdfFile(file.name) && !isAudioFile(file.name));
  if (wrong) return `${wrong.name} isn't a PDF or MP3.`;
  if (files.reduce((total, file) => total + file.size, 0) > limits.mb * 1024 * 1024) {
    return `The new files must be ${limits.mb} MB or smaller in total.`;
  }
  return null;
}

/** The most to read of a request: the files, plus room for the other fields and the boundaries. */
export const MAX_REQUEST_BYTES = (MAX_UPLOAD_MB + 1) * 1024 * 1024;

/** Whether an upload says it's too big, so it can be turned away with a proper message. */
export function isUploadTooLarge(request: Request): boolean {
  const length = Number(request.headers.get("content-length") ?? 0);
  return length > MAX_REQUEST_BYTES;
}

export const UPLOAD_TOO_LARGE = `The new files must be ${MAX_UPLOAD_MB} MB or smaller in total.`;

export interface ArrangementUpload {
  file: File;
  label?: string;
}

/** The picked files with their names. An empty file input still sends a nameless, empty file. */
export function pickedFiles(formData: FormData): ArrangementUpload[] {
  const labels = formData.getAll("labels");
  return formData.getAll("files").flatMap((file, i) => {
    if (!(file instanceof File) || file.size === 0) return [];
    const label = labels[i];
    return [{ file, label: typeof label === "string" ? label : undefined }];
  });
}

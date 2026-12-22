import { describe, expect, it } from "vitest";
import {
  isAudioFile,
  isPdfFile,
  isUploadTooLarge,
  labelFromFileName,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_MB,
  pickedFiles,
  uploadProblem,
} from "../../src/lib/arrangement-files.ts";

const MB = 1024 * 1024;

describe("arrangement files", () => {
  it("detects PDFs and audio files case-insensitively", () => {
    expect(isPdfFile("SCORE.PDF")).toBe(true);
    expect(isPdfFile("track.mp3")).toBe(false);
    expect(isAudioFile("track.MP3")).toBe(true);
    expect(isAudioFile("score.pdf")).toBe(false);
  });

  it("suggests a name from the file name", () => {
    expect(labelFromFileName("Soprano_track-v2.mp3")).toBe("Soprano track v2");
    expect(labelFromFileName("No. 3 Alto.pdf")).toBe("No. 3 Alto");
    expect(labelFromFileName("_.mp3")).toBe("_.mp3");
  });

  it("needs at least one file, new or kept", () => {
    expect(uploadProblem([])).toMatch(/at least one/);
    expect(uploadProblem([], 1)).toBeNull();
    expect(uploadProblem([{ name: "a.pdf", size: 1 }])).toBeNull();
  });

  it("limits the type, the count including kept files, and the total size", () => {
    const track = (size = 1) => ({ name: "a.mp3", size });
    expect(uploadProblem([track(), { name: "a.wav", size: 1 }])).toBe("a.wav isn't a PDF or MP3.");
    expect(uploadProblem([track()], MAX_UPLOAD_FILES - 1)).toBeNull();
    expect(uploadProblem([track()], MAX_UPLOAD_FILES)).toMatch(/up to 20 files/);
    const half = track((MAX_UPLOAD_MB / 2) * MB);
    expect(uploadProblem([half, half])).toBeNull();
    expect(uploadProblem([half, half, track()])).toMatch(/100 MB/);
  });

  it("spots an oversized upload from its headers", () => {
    const request = (length: number) =>
      new Request("http://localhost", { headers: { "content-length": String(length) } });
    expect(isUploadTooLarge(request(MAX_UPLOAD_MB * MB))).toBe(false);
    expect(isUploadTooLarge(request((MAX_UPLOAD_MB + 2) * MB))).toBe(true);
  });

  it("pairs each file with its name and skips an empty file input", () => {
    const form = new FormData();
    form.append("files", new File(["a"], "a.mp3"));
    form.append("files", new File(["b"], "b.mp3"));
    form.append("labels", "Alto");
    form.append("labels", "Bass");
    expect(pickedFiles(form).map(({ file, label }) => [file.name, label])).toEqual([
      ["a.mp3", "Alto"],
      ["b.mp3", "Bass"],
    ]);

    const empty = new FormData();
    empty.append("files", new File([], ""));
    expect(pickedFiles(empty)).toEqual([]);
  });
});

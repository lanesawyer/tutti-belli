import { describe, it, expect } from "vitest";
import { safeFileName, uniqueFileNames, withStoredExtension } from "../../src/lib/file-names.ts";

describe("withStoredExtension", () => {
  it("adds the stored file's extension to a name without one", () => {
    expect(withStoredExtension("Soprano Sheet Music", "e/songs/1-x.pdf")).toBe(
      "Soprano Sheet Music.pdf",
    );
    expect(withStoredExtension("Solo, mm. 32-48", "e/songs/1-x.MP3")).toBe("Solo, mm. 32-48.mp3");
  });

  it("leaves a name alone that has it, or when the stored file has none", () => {
    expect(withStoredExtension("Score.PDF", "e/songs/1-x.pdf")).toBe("Score.PDF");
    expect(withStoredExtension("Score", "e/songs/1-x")).toBe("Score");
  });
});

describe("safeFileName", () => {
  it("can't leave its folder", () => {
    expect(safeFileName("../../etc/passwd")).toBe(".._.._etc_passwd");
    expect(safeFileName("..")).toBe("Untitled");
    expect(safeFileName("a\\b/c")).toBe("a_b_c");
  });

  it("avoids what Windows refuses", () => {
    expect(safeFileName('What? "Why": <yes>|*')).toBe("What_ _Why__ _yes___");
    expect(safeFileName("Encore. ")).toBe("Encore");
    expect(safeFileName("CON.pdf")).toBe("_CON.pdf");
    expect(safeFileName("Concerto.pdf")).toBe("Concerto.pdf");
  });

  it("shortens a long name but keeps its extension and whole characters", () => {
    expect(safeFileName(`${"é".repeat(300)}.pdf`)).toBe(`${"é".repeat(100)}.pdf`);
    expect(safeFileName("🎵".repeat(200)).isWellFormed()).toBe(true);
  });

  it("names something blank", () => {
    expect(safeFileName("  ")).toBe("Untitled");
  });
});

describe("uniqueFileNames", () => {
  it("numbers repeats before the extension, ignoring case", () => {
    const unique = uniqueFileNames();
    expect(["Score.pdf", "score.pdf", "Score (2).pdf", "Score"].map(unique)).toEqual([
      "Score.pdf",
      "score (2).pdf",
      "Score (2) (2).pdf",
      "Score",
    ]);
  });
});

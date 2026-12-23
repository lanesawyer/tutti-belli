import { describe, it, expect, vi } from "vitest";

// Keep these tests away from real object storage: mock storage.ts before importing songs.ts.
vi.mock("../../src/lib/storage.ts", () => ({
  validateSongFile: vi.fn().mockReturnValue({ valid: true }),
  uploadSongFile: vi.fn().mockResolvedValue("https://storage.example.com/test.pdf"),
  deleteStorageFile: vi.fn().mockResolvedValue(undefined),
  getFileStream: vi.fn().mockResolvedValue(null),
}));
import {
  formatRuntime,
  categoryLabel,
  categoryColor,
  getYouTubeId,
  songFileHref,
  songFormFields,
} from "../../src/lib/songs.ts";

describe("formatRuntime", () => {
  it("returns dash for null", () => {
    expect(formatRuntime(null)).toBe("-");
  });

  it("returns dash for 0", () => {
    expect(formatRuntime(0)).toBe("-");
  });

  it("formats seconds only (< 60s)", () => {
    expect(formatRuntime(45)).toBe("0:45");
  });

  it("pads single-digit seconds with a leading zero", () => {
    expect(formatRuntime(61)).toBe("1:01");
  });

  it("formats round minutes", () => {
    expect(formatRuntime(240)).toBe("4:00");
  });

  it("handles exactly 60 seconds", () => {
    expect(formatRuntime(60)).toBe("1:00");
  });

  it("formats longer durations", () => {
    expect(formatRuntime(3661)).toBe("61:01");
  });
});

describe("categoryLabel", () => {
  it("returns Sheet Music for sheet_music", () => {
    expect(categoryLabel("sheet_music")).toBe("Sheet Music");
  });

  it("returns Rehearsal Track for rehearsal_track", () => {
    expect(categoryLabel("rehearsal_track")).toBe("Rehearsal Track");
  });

  it("returns Link for link", () => {
    expect(categoryLabel("link")).toBe("Link");
  });

  it("returns Other for unknown categories", () => {
    expect(categoryLabel("other")).toBe("Other");
    expect(categoryLabel("unknown")).toBe("Other");
  });
});

describe("categoryColor", () => {
  it("returns success for sheet_music", () => {
    expect(categoryColor("sheet_music")).toBe("success");
  });

  it("returns warning for rehearsal_track", () => {
    expect(categoryColor("rehearsal_track")).toBe("warning");
  });

  it("returns info for link", () => {
    expect(categoryColor("link")).toBe("info");
  });

  it("returns light for other/unknown", () => {
    expect(categoryColor("other")).toBe("light");
    expect(categoryColor("unknown")).toBe("light");
  });
});

describe("getYouTubeId", () => {
  it("extracts ID from youtu.be short URL", () => {
    expect(getYouTubeId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
  });

  it("extracts ID from youtube.com/watch?v= URL", () => {
    expect(getYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
  });

  it("extracts ID from youtube.com/watch URL with extra params", () => {
    expect(getYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30")).toBe("dQw4w9WgXcQ");
  });

  it("extracts ID from youtu.be URL with query string", () => {
    expect(getYouTubeId("https://youtu.be/dQw4w9WgXcQ?t=30")).toBe("dQw4w9WgXcQ");
  });

  it("returns null for a non-YouTube URL", () => {
    expect(getYouTubeId("https://vimeo.com/123456")).toBeNull();
  });

  it("returns null for an invalid URL string", () => {
    expect(getYouTubeId("not-a-url")).toBeNull();
  });
});

describe("songFileHref", () => {
  it("opens a link at its own address", () => {
    const file = { id: "f1", category: "link", url: "https://example.com/recording" };
    expect(songFileHref(file)).toBe("https://example.com/recording");
  });

  it("serves uploads through the access check, never from their storage key", () => {
    const file = { id: "f1", category: "sheet_music", url: "e1/songs/score.pdf" };
    expect(songFileHref(file)).toBe("/files/f1");
  });
});

describe("songFormFields", () => {
  const song = {
    id: "s1",
    name: "Ode to Joy",
    composer: null,
    arranger: "Someone",
    runTime: 245,
    parts: [{ id: "p1" }, { id: "p2" }],
    seasons: [],
  };

  it("splits the runtime and lists the chosen parts", () => {
    expect(songFormFields(song)).toEqual({
      songId: ["s1"],
      name: ["Ode to Joy"],
      composer: [""],
      arranger: ["Someone"],
      runTimeMinutes: ["4"],
      runTimeSeconds: ["5"],
      parts: ["p1", "p2"],
      seasons: [],
    });
  });

  it("leaves an unknown runtime blank", () => {
    expect(songFormFields({ ...song, runTime: null })).toMatchObject({
      runTimeMinutes: [],
      runTimeSeconds: [],
    });
  });
});

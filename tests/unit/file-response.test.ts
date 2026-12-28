import { describe, it, expect, vi } from "vitest";

vi.mock("../../src/lib/storage.ts", () => ({ getFileStream: vi.fn() }));

import { getFileStream } from "../../src/lib/storage.ts";
import { contentDisposition, storedFileResponse } from "../../src/lib/file-response.ts";

const file = { url: "e/songs/score.pdf", name: "My Score.pdf" };

function stubStream(overrides: { contentRange?: string; status?: number } = {}) {
  vi.mocked(getFileStream).mockResolvedValue({
    body: new Blob(["%PDF"]).stream(),
    contentType: "application/pdf",
    contentLength: 4,
    status: 200,
    ...overrides,
  });
}

describe("contentDisposition", () => {
  it("keeps spaces and non-ASCII letters in the encoded name", () => {
    expect(contentDisposition("attachment", "Für Élise (v2).pdf")).toBe(
      `attachment; filename="F_r _lise (v2).pdf"; filename*=UTF-8''F%C3%BCr%20%C3%89lise%20%28v2%29.pdf`,
    );
  });

  it("can't be broken out of by quotes or line breaks", () => {
    const header = contentDisposition("inline", 'a"; x="\r\nSet-Cookie: b');
    expect(header).toContain('filename="a_; x=___Set-Cookie: b"');
    expect(header).not.toMatch(/[\r\n]/);
  });
});

describe("storedFileResponse", () => {
  it("downloads by default and lets our own pages embed the file", async () => {
    stubStream();
    const response = await storedFileResponse(new Request("http://localhost/files/1"), file);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toMatch(/^attachment;/);
    // Without these the site-wide headers block the inline PDF viewer.
    expect(response.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(response.headers.get("Content-Security-Policy")).toBe("frame-ancestors 'self'");
  });

  it("adds the extension that a typed name leaves out", async () => {
    stubStream();
    const response = await storedFileResponse(new Request("http://localhost/files/1"), {
      url: "e/songs/1-soprano.pdf",
      name: "Soprano Sheet Music",
    });
    expect(response.headers.get("Content-Disposition")).toContain(
      'filename="Soprano Sheet Music.pdf"',
    );
  });

  it("passes a range request through", async () => {
    stubStream({ contentRange: "bytes 0-3/100", status: 206 });
    const response = await storedFileResponse(
      new Request("http://localhost/files/1?inline", { headers: { range: "bytes=0-3" } }),
      file,
    );
    expect(getFileStream).toHaveBeenLastCalledWith(file.url, "bytes=0-3");
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 0-3/100");
    expect(response.headers.get("Content-Disposition")).toMatch(/^inline;/);
  });

  it("is a 404 when the object is gone", async () => {
    vi.mocked(getFileStream).mockResolvedValue(null);
    const response = await storedFileResponse(new Request("http://localhost/files/1"), file);
    expect(response.status).toBe(404);
  });
});

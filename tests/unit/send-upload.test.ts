import { afterEach, describe, expect, it, vi } from "vitest";
import { sendUpload } from "../../src/lib/send-upload.ts";

describe("sendUpload", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answerWith = (answer: () => Promise<Partial<Response>>) => {
    const fetch = vi.fn(answer);
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  it("posts the form and says where to go next", async () => {
    const fetch = answerWith(async () => Response.json({ location: "/next" }));
    const body = new FormData();
    expect(await sendUpload("/upload", body)).toEqual({ location: "/next" });
    expect(fetch).toHaveBeenCalledWith("/upload", { method: "POST", body });
  });

  it("passes on what was wrong", async () => {
    answerWith(async () => Response.json({ error: "Title is required" }, { status: 400 }));
    expect(await sendUpload("/upload", new FormData())).toEqual({ error: "Title is required" });
  });

  it("says so when the session has ended", async () => {
    answerWith(async () => ({ redirected: true, url: "http://localhost/login?redirect=%2F" }));
    expect(await sendUpload("/upload", new FormData())).toEqual({
      error: expect.stringContaining("logged out"),
    });
  });

  it.each([
    ["the request fails", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the answer isn't JSON", async () => new Response("Bad gateway", { status: 502 })],
  ])("asks to try again when %s", async (_, answer) => {
    answerWith(answer);
    expect(await sendUpload("/upload", new FormData())).toEqual({
      error: expect.stringContaining("connection"),
    });
  });
});

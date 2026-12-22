import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readUploadForm } from "../../src/lib/upload-form.ts";

const MB = 1024 * 1024;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "upload-form-test-"));
  vi.stubEnv("TMPDIR", dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const post = (body: BodyInit, headers?: Record<string, string>) =>
  new Request("http://localhost", { method: "POST", body, headers });

describe("readUploadForm", () => {
  it("returns the fields and files in order, then cleans up", async () => {
    const big = new Uint8Array(3 * MB).map((_, i) => i % 251);
    const form = new FormData();
    form.append("title", "Ave María");
    form.append("files", new File([big], "sopraño.mp3", { type: "audio/mpeg" }));
    form.append("labels", "Soprano");
    form.append("files", new File(["alto"], "alto.pdf", { type: "application/pdf" }));
    form.append("labels", "Alto");
    form.append("empty", new File([], ""));

    const { formData, cleanup } = await readUploadForm(post(form), 10 * MB);

    expect(formData.get("title")).toBe("Ave María");
    expect(formData.getAll("labels")).toEqual(["Soprano", "Alto"]);
    const [first, second] = formData.getAll("files") as File[];
    expect([first.name, first.type, first.size]).toEqual(["sopraño.mp3", "audio/mpeg", 3 * MB]);
    expect(Buffer.from(await first.arrayBuffer()).equals(Buffer.from(big))).toBe(true);
    expect([second.name, await second.text()]).toEqual(["alto.pdf", "alto"]);
    expect((formData.get("empty") as File).size).toBe(0);

    expect(await readdir(dir)).toHaveLength(1);
    await cleanup();
    expect(await readdir(dir)).toEqual([]);
  });

  it("stops at the size limit and leaves nothing behind", async () => {
    const form = new FormData();
    form.append("files", new File([new Uint8Array(3 * MB)], "a.mp3"));
    await expect(readUploadForm(post(form), MB)).rejects.toThrow("too large");
    expect(await readdir(dir)).toEqual([]);
  });

  it("rejects a form that is cut off or isn't multipart", async () => {
    const headers = { "content-type": "multipart/form-data; boundary=x" };
    const cut = '--x\r\nContent-Disposition: form-data; name="files"; filename="a.mp3"\r\n\r\nID3';
    await expect(readUploadForm(post(cut, headers), MB)).rejects.toThrow();
    await expect(
      readUploadForm(post("a=1", { "content-type": "text/plain" }), MB),
    ).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });
});

import { describe, it, expect, vi } from "vitest";
import { zipStream, type ZipEntry } from "../../src/lib/zip.ts";
import { readZip } from "../support/zip.ts";

const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(stream).arrayBuffer());

/** Chunks without end, to see what happens when the reader stops first. */
function endless(cancel: () => void) {
  return new ReadableStream<Uint8Array>({
    pull: (controller) => controller.enqueue(new Uint8Array(1024)),
    cancel,
  });
}

describe("zipStream", () => {
  it("zips text, bytes and streams", async () => {
    async function* entries(): AsyncGenerator<ZipEntry> {
      yield { name: "a.txt", content: "Zoë" };
      yield { name: "songs/Für Élise/b.pdf", content: new Uint8Array([1, 2, 3]) };
      yield { name: "c.mp3", content: new Blob(["la la"]).stream() };
    }
    const files = readZip(await bytesOf(zipStream(entries())));
    const text = [...files].map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]);
    expect(text).toEqual([
      ["a.txt", "Zoë"],
      ["songs/Für Élise/b.pdf", "\x01\x02\x03"],
      ["c.mp3", "la la"],
    ]);
  });

  it("asks for an entry only once the one before it has been read", async () => {
    const opened: string[] = [];
    async function* entries(): AsyncGenerator<ZipEntry> {
      for (const name of ["first", "second"]) {
        opened.push(name);
        yield { name, content: endless(() => {}) };
      }
    }
    const reader = zipStream(entries()).getReader();
    for (let i = 0; i < 20; i++) await reader.read();
    expect(opened).toEqual(["first"]);
    await reader.cancel();
  });

  it("closes the file it was reading when the download is cancelled", async () => {
    const closed = vi.fn();
    async function* entries(): AsyncGenerator<ZipEntry> {
      yield { name: "big.mp3", content: endless(closed) };
    }
    const reader = zipStream(entries()).getReader();
    for (let i = 0; i < 3; i++) await reader.read();
    await reader.cancel();
    expect(closed).toHaveBeenCalledOnce();
  });

  it("fails rather than ending early when an entry can't be read", async () => {
    async function* entries(): AsyncGenerator<ZipEntry> {
      yield { name: "a.txt", content: "a" };
      throw new Error("storage is down");
    }
    await expect(bytesOf(zipStream(entries()))).rejects.toThrow("storage is down");
  });
});

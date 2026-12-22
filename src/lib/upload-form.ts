import { randomUUID } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import busboy from "busboy";

export interface UploadForm {
  formData: FormData;
  /** Deletes the files on disk. Call it once they've been stored; they can't be read after. */
  cleanup: () => Promise<void>;
}

/**
 * Reads a multipart form with its files on disk. `request.formData()` holds several copies of
 * them in memory, so a couple of large uploads at once would crash the server.
 *
 * Throws when the form is malformed, cut off, or bigger than `maxBytes`.
 */
export async function readUploadForm(request: Request, maxBytes: number): Promise<UploadForm> {
  if (!request.body) throw new Error("The request has no body.");
  const parser = busboy({
    headers: { "content-type": request.headers.get("content-type") ?? "" },
    defParamCharset: "utf8",
  });
  const dir = await mkdtemp(join(tmpdir(), "upload-"));
  const cleanup = () => rm(dir, { recursive: true, force: true });

  // In the order they arrive, since a form can pair repeated fields up by position.
  const entries: Promise<[name: string, value: string | File]>[] = [];
  parser.on("field", (name, value) => entries.push(Promise.resolve([name, value])));
  parser.on("file", (name, stream, { filename, mimeType }) => {
    const path = join(dir, randomUUID());
    const entry = pipeline(stream, createWriteStream(path)).then(
      async (): Promise<[string, File]> => [
        name,
        new File([await openAsBlob(path)], filename ?? "", { type: mimeType }),
      ],
    );
    entry.catch(() => {}); // Awaited below, but only once the whole body has been read
    entries.push(entry);
  });

  let received = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      received += chunk.length;
      if (received > maxBytes) done(new Error("The upload is too large."));
      else done(null, chunk);
    },
  });

  try {
    const body = Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]);
    await pipeline(body, limit, parser);
    const formData = new FormData();
    for (const [name, value] of await Promise.all(entries)) {
      formData.append(name, value as string);
    }
    return { formData, cleanup };
  } catch (error) {
    await Promise.allSettled(entries);
    await cleanup();
    throw error;
  }
}

import { makeZip } from "client-zip";

export interface ZipEntry {
  /** Path inside the zip, with forward slashes. */
  name: string;
  content: string | Uint8Array | ReadableStream<Uint8Array>;
  lastModified?: Date;
}

/**
 * Streams a zip as it is read: the next entry is only asked for once the previous one has been
 * read. Astro's Node server reads as fast as it can, though, and holds what a slow client hasn't
 * taken yet in memory, so a very large zip can still use a lot of it. Files aren't compressed, as PDFs, MP3s
 * and images already are. An error from an entry breaks the download off, so the browser reports
 * it as failed instead of keeping a zip that is missing something.
 */
export function zipStream(entries: AsyncIterable<ZipEntry>): ReadableStream<Uint8Array> {
  // The library leaves the entry it was reading open when the client goes away.
  let open: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let cancelled = false;

  async function* inputs() {
    for await (const { name, content, lastModified = new Date() } of entries) {
      if (!(content instanceof ReadableStream)) {
        yield { name, lastModified, input: content as Uint8Array<ArrayBuffer> | string };
        continue;
      }
      open = content.getReader();
      if (cancelled) return void (await open.cancel());
      yield { name, lastModified, input: chunks(open) };
      open = null;
    }
  }

  const zip = makeZip(inputs()).getReader();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await zip.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      async cancel(reason) {
        cancelled = true;
        await Promise.allSettled([open?.cancel(reason), zip.cancel(reason)]);
      },
    },
    { highWaterMark: 0 },
  );
}

async function* chunks(reader: ReadableStreamDefaultReader<Uint8Array>) {
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value as Uint8Array<ArrayBuffer>;
  }
}

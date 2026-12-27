import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, describe, it, expect } from "vitest";
// @ts-ignore The types leave out writeResponse, which is what @astrojs/node sends responses with.
import { writeResponse } from "astro/app/node";

const MB = 1024 * 1024;
let server: Server | undefined;
afterEach(() => server?.close());

/**
 * Covers patches/astro.patch. If it fails after an Astro upgrade, the patch is gone. If it passes
 * with the patch taken out, Astro has fixed this and the patch can go.
 */
describe("sending a large response", () => {
  it("waits for a slow client instead of reading everything into memory", async () => {
    let sent = 0;
    let cancelled = false;
    const body = () =>
      new ReadableStream<Uint8Array>({
        async pull(controller) {
          await new Promise(setImmediate);
          if (sent >= 200 * MB) return controller.close();
          sent += MB;
          controller.enqueue(new Uint8Array(MB));
        },
        cancel: () => void (cancelled = true),
      });
    server = createServer((_, res) => void writeResponse(new Response(body()), res));
    await new Promise<void>((resolve) => server!.listen(0, resolve));

    const client = connect((server.address() as AddressInfo).port);
    client.pause(); // Connected, but not reading.
    client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
    await expect.poll(() => sent).toBeGreaterThan(0);
    // Long enough for all 200 MB to be read if nothing holds it back.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(sent).toBeLessThan(50 * MB);

    client.destroy();
    await expect.poll(() => cancelled).toBe(true);
  });
});

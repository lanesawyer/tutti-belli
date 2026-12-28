import { withStoredExtension } from "./file-names";
import { getFileStream } from "./storage";

/**
 * Streams a stored file to the browser, honouring range requests. `?inline` on the URL shows the
 * file instead of downloading it. Callers check that the user may see the file.
 */
export async function storedFileResponse(
  request: Request,
  file: { url: string; name: string },
): Promise<Response> {
  const inline = new URL(request.url).searchParams.has("inline");
  const range = request.headers.get("range") ?? undefined;

  const stream = await getFileStream(file.url, range);
  if (!stream) return new Response("Not found", { status: 404 });
  const { body, contentType, contentLength, contentRange, status } = stream;

  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Content-Disposition": contentDisposition(
      inline ? "inline" : "attachment",
      withStoredExtension(file.name, file.url),
    ),
    "Cache-Control": "private, max-age=300",
    "Accept-Ranges": "bytes",
    // Pages show PDFs in an <embed>, which the site-wide DENY would block.
    "X-Frame-Options": "SAMEORIGIN",
    "Content-Security-Policy": "frame-ancestors 'self'",
  };
  if (contentLength !== undefined) headers["Content-Length"] = String(contentLength);
  if (contentRange) headers["Content-Range"] = contentRange;

  return new Response(body, { status, headers });
}

/** `filename*` carries the real name; plain `filename` is a fallback that must stay ASCII. */
export function contentDisposition(type: "inline" | "attachment", name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const encoded = encodeURIComponent(name.toWellFormed()).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

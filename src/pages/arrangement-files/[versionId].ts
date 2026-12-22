import type { APIRoute } from "astro";
import { getArrangementFileWithAccess } from "@lib/arrangements";
import { storedFileResponse } from "@lib/file-response";

export const GET: APIRoute = async ({ params, locals, request }) => {
  const user = locals.user;
  if (!user) return new Response("Unauthorized", { status: 401 });

  const file = params.versionId ? await getArrangementFileWithAccess(params.versionId, user) : null;
  if (!file) return new Response("Not found", { status: 404 });

  return storedFileResponse(request, file);
};

import type { APIRoute } from "astro";
import { storedFileResponse } from "@lib/file-response";
import { getSongFileWithAccess } from "@lib/songs";

export const GET: APIRoute = async ({ params, locals, request }) => {
  const user = locals.user;
  if (!user) return new Response("Unauthorized", { status: 401 });

  const file = params.fileId ? await getSongFileWithAccess(params.fileId, user.id) : null;
  if (!file) return new Response("Not found", { status: 404 });

  return storedFileResponse(request, file);
};

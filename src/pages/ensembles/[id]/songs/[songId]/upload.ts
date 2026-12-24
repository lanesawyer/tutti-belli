import type { APIRoute } from "astro";
import { addSongFile } from "@lib/songs";
import { getEnsembleBySlugOrId, getEnsembleAccess } from "@lib/ensemble";
import { isInEnsemble } from "@lib/ownership";

export const POST: APIRoute = async ({ params, locals, request, redirect }) => {
  const user = locals.user;
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id, songId } = params;
  if (!id || !songId) return new Response("Not found", { status: 404 });

  const ensemble = await getEnsembleBySlugOrId(id);
  if (!ensemble) return new Response("Ensemble not found", { status: 404 });

  const access = await getEnsembleAccess(user, ensemble.id);
  if (!access?.isAdmin) return new Response("Forbidden", { status: 403 });
  if (!(await isInEnsemble("song", songId, ensemble.id))) {
    return new Response("Not found", { status: 404 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return new Response("Invalid form data", { status: 400 });
  }

  const fileName = (formData.get("fileName") as string | null)?.trim() ?? "";
  const category = (formData.get("category") as string | null) ?? "other";
  const fileUrl = (formData.get("fileUrl") as string | null) ?? undefined;
  const file = formData.get("file");

  const result = await addSongFile(
    {
      songId,
      fileName,
      category: category as "sheet_music" | "rehearsal_track" | "other" | "link",
      fileUrl,
      file: file instanceof File && file.size > 0 ? file : undefined,
    },
    user.id,
    ensemble.id,
  );

  if (result.error) {
    // Everything but the file goes back too, so the form can be filled in again.
    const query = new URLSearchParams({ uploadError: result.error, category, fileName });
    if (fileUrl) query.set("fileUrl", fileUrl);
    return redirect(`/ensembles/${id}/songs/${songId}?${query}`);
  }

  return redirect(`/ensembles/${id}/songs/${songId}`);
};

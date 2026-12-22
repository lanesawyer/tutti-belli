import type { APIRoute } from "astro";
import { getEnsembleBySlugOrId } from "@lib/ensemble";
import {
  addArrangementVersion,
  getArrangementById,
  getArrangementPermissions,
} from "@lib/arrangements";
import {
  isUploadTooLarge,
  MAX_REQUEST_BYTES,
  pickedFiles,
  UPLOAD_TOO_LARGE,
} from "@lib/arrangement-files";
import { readUploadForm, type UploadForm } from "@lib/upload-form";

export const POST: APIRoute = async ({ params, locals, request, redirect }) => {
  const user = locals.user;
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id, arrangementId } = params;
  if (!id || !arrangementId) return new Response("Not found", { status: 404 });

  const ensemble = await getEnsembleBySlugOrId(id);
  if (!ensemble) return new Response("Ensemble not found", { status: 404 });

  const arrangement = await getArrangementById(arrangementId);
  if (!arrangement || arrangement.ensembleId !== ensemble.id) {
    return new Response("Not found", { status: 404 });
  }

  if (!(await getArrangementPermissions(arrangement, user)).canEdit) {
    return new Response("Forbidden", { status: 403 });
  }

  const fail = (error: string) =>
    redirect(
      `/ensembles/${id}/arrangements/${arrangementId}?uploadError=${encodeURIComponent(error)}`,
    );
  if (isUploadTooLarge(request)) return fail(UPLOAD_TOO_LARGE);

  let form: UploadForm;
  try {
    form = await readUploadForm(request, MAX_REQUEST_BYTES);
  } catch {
    return new Response("Invalid form data", { status: 400 });
  }

  const { formData, cleanup } = form;
  const result = await addArrangementVersion(arrangementId, user.id, {
    id: (formData.get("id") as string | null) ?? undefined,
    keep: formData.getAll("keep").filter((v): v is string => typeof v === "string"),
    notes: (formData.get("notes") as string | null) ?? undefined,
    files: pickedFiles(formData),
  }).finally(cleanup);

  if (result.error) return fail(result.error);

  return redirect(`/ensembles/${id}/arrangements/${arrangementId}`);
};

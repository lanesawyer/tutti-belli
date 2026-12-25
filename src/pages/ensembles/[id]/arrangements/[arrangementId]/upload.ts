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
import type { UploadAnswer } from "@lib/send-upload";
import { readUploadForm, type UploadForm } from "@lib/upload-form";

const answer = (body: UploadAnswer, status = 200) => Response.json(body, { status });

export const POST: APIRoute = async ({ params, locals, request }) => {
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

  if (isUploadTooLarge(request)) return answer({ error: UPLOAD_TOO_LARGE }, 413);

  let form: UploadForm;
  try {
    form = await readUploadForm(request, MAX_REQUEST_BYTES);
  } catch {
    return answer({ error: "The upload was cut off. Try again." }, 400);
  }

  const { formData, cleanup } = form;
  const result = await addArrangementVersion(arrangementId, user.id, {
    id: (formData.get("id") as string | null) ?? undefined,
    keep: formData.getAll("keep").filter((v): v is string => typeof v === "string"),
    notes: (formData.get("notes") as string | null) ?? undefined,
    files: pickedFiles(formData),
  }).finally(cleanup);

  if (result.error) return answer({ error: result.error }, 400);

  return answer({ location: `/ensembles/${id}/arrangements/${arrangementId}` });
};

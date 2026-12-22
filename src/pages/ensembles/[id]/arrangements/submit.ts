import type { APIRoute } from "astro";
import { getEnsembleAccess, getEnsembleBySlugOrId } from "@lib/ensemble";
import { submitArrangement } from "@lib/arrangements";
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

  const { id } = params;
  if (!id) return new Response("Not found", { status: 404 });

  const ensemble = await getEnsembleBySlugOrId(id);
  if (!ensemble) return new Response("Ensemble not found", { status: 404 });

  if (!(await getEnsembleAccess(user, ensemble.id))) {
    return new Response("Forbidden", { status: 403 });
  }

  const fail = (error: string) =>
    redirect(`/ensembles/${id}/arrangements?submitError=${encodeURIComponent(error)}`);
  if (isUploadTooLarge(request)) return fail(UPLOAD_TOO_LARGE);

  let form: UploadForm;
  try {
    form = await readUploadForm(request, MAX_REQUEST_BYTES);
  } catch {
    return new Response("Invalid form data", { status: 400 });
  }

  // Blank or nonsense counts as unset; the form's own min/max catch honest mistakes.
  const toCount = (value: FormDataEntryValue | null) => {
    const parsed = typeof value === "string" && value !== "" ? Number(value) : NaN;
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  };

  const { formData, cleanup } = form;
  const result = await submitArrangement(ensemble.id, user.id, {
    id: (formData.get("id") as string | null) ?? undefined,
    title: (formData.get("title") as string | null) ?? "",
    composer: (formData.get("composer") as string | null) ?? undefined,
    arranger: (formData.get("arranger") as string | null) ?? undefined,
    notes: (formData.get("notes") as string | null) ?? undefined,
    runTimeMinutes: toCount(formData.get("runTimeMinutes")),
    runTimeSeconds: toCount(formData.get("runTimeSeconds")),
    parts: formData.getAll("parts").filter((v): v is string => typeof v === "string"),
    files: pickedFiles(formData),
  }).finally(cleanup);

  if (result.error !== undefined) return fail(result.error);

  return redirect(`/ensembles/${id}/arrangements/${result.arrangementId}`);
};

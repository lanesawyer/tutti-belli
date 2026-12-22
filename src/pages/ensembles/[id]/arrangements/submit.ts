import type { APIRoute } from "astro";
import { getEnsembleAccess, getEnsembleBySlugOrId } from "@lib/ensemble";
import { chosenFiles, submitArrangement } from "@lib/arrangements";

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

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return new Response("Invalid form data", { status: 400 });
  }

  // Blank or nonsense counts as unset; the form's own min/max catch honest mistakes.
  const toCount = (value: FormDataEntryValue | null) => {
    const parsed = typeof value === "string" && value !== "" ? Number(value) : NaN;
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  };

  const result = await submitArrangement(ensemble.id, user.id, {
    id: (formData.get("id") as string | null) ?? undefined,
    title: (formData.get("title") as string | null) ?? "",
    composer: (formData.get("composer") as string | null) ?? undefined,
    arranger: (formData.get("arranger") as string | null) ?? undefined,
    notes: (formData.get("notes") as string | null) ?? undefined,
    runTimeMinutes: toCount(formData.get("runTimeMinutes")),
    runTimeSeconds: toCount(formData.get("runTimeSeconds")),
    parts: formData.getAll("parts").filter((v): v is string => typeof v === "string"),
    files: chosenFiles(formData),
  });

  if (result.error !== undefined) {
    return redirect(
      `/ensembles/${id}/arrangements?submitError=${encodeURIComponent(result.error)}`,
    );
  }

  return redirect(`/ensembles/${id}/arrangements/${result.arrangementId}`);
};

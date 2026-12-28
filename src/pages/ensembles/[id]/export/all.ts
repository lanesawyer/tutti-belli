import type { APIRoute } from "astro";
import { loadEnsembleForAdmin } from "@lib/ensemble";
import { exportEnsemble } from "@lib/ensemble-export";
import { contentDisposition } from "@lib/file-response";
import { instantToZonedInputs } from "@lib/timezone";

export const GET: APIRoute = async (context) => {
  const { ensemble, response } = await loadEnsembleForAdmin(context);
  if (!ensemble) return response;

  const now = new Date();
  const zip = await exportEnsemble(ensemble, now);
  const { date } = instantToZonedInputs(now, ensemble.timezone);
  return new Response(zip, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(
        "attachment",
        `${ensemble.slug ?? ensemble.id}-export-${date}.zip`,
      ),
      "Cache-Control": "private, no-store",
    },
  });
};

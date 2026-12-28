import type { APIRoute } from "astro";
import { loadEnsembleForAdmin } from "@lib/ensemble";
import { getMemberAttendanceStats, type MemberAttendanceStat } from "@lib/member-attendance";
import { toCSV, csvResponse, type CsvColumn } from "@lib/csv";

export const GET: APIRoute = async (context) => {
  const { ensemble, response } = await loadEnsembleForAdmin(context);
  if (!ensemble) return response;

  const seasonId = context.url.searchParams.get("seasonId") ?? undefined;
  const stats = await getMemberAttendanceStats(ensemble.id, seasonId);

  const columns: CsvColumn<MemberAttendanceStat>[] = [
    { header: "Name", value: (r) => r.name },
    { header: "Email", value: (r) => r.email },
    { header: "Role", value: (r) => r.role },
    { header: "Attended", value: (r) => r.attended },
    { header: "Total Events", value: (r) => r.total },
    { header: "Attendance %", value: (r) => r.pct },
  ];

  const csv = toCSV(stats, columns);
  const slug = ensemble.slug ?? ensemble.id;
  const suffix = seasonId ? `-season-${seasonId}` : "";
  return csvResponse(csv, `${slug}-attendance${suffix}.csv`);
};

import { db, eq, Event, Ensemble } from "@db";
import { checkInWindow } from "@lib/event-info";

export type CheckInPageData = {
  event: typeof Event.$inferSelect;
  ensemble: typeof Ensemble.$inferSelect;
  canCheckIn: boolean;
  isTooEarly: boolean;
  isTooLate: boolean;
};

export async function getCheckInPageData(code: string): Promise<CheckInPageData | null> {
  const event = await db
    .select()
    .from(Event)
    .where(eq(Event.checkInCode, code.toUpperCase()))
    .get();

  if (!event) return null;

  const ensemble = await db.select().from(Ensemble).where(eq(Ensemble.id, event.ensembleId)).get();

  if (!ensemble) return null;

  const { canCheckIn, isTooEarly, isTooLate } = checkInWindow(event, ensemble);

  return { event, ensemble, canCheckIn, isTooEarly, isTooLate };
}

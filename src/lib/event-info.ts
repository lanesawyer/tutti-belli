import type { Color } from "./bulma";

/** The kinds of event, in the order they are offered. */
export const EVENT_CATEGORIES = [
  { value: "rehearsal", label: "Rehearsal", color: "primary", rsvpByDefault: false },
  { value: "performance", label: "Performance", color: "warning", rsvpByDefault: true },
  { value: "social", label: "Social", color: "success", rsvpByDefault: true },
  { value: "sectional", label: "Sectional", color: "info", rsvpByDefault: false },
] as const satisfies readonly {
  value: string;
  label: string;
  color: Color;
  rsvpByDefault: boolean;
}[];

export type EventCategory = (typeof EVENT_CATEGORIES)[number]["value"];

/** How to show an event's category. Anything unknown is a rehearsal, as the column defaults to. */
export function eventCategory(category: string) {
  return EVENT_CATEGORIES.find((c) => c.value === category) ?? EVENT_CATEGORIES[0];
}

export function isRsvpEnabled(event: { category: string; rsvpEnabled: number | null }): boolean {
  if (event.rsvpEnabled !== null && event.rsvpEnabled !== undefined) {
    return event.rsvpEnabled === 1;
  }
  return eventCategory(event.category).rsvpByDefault;
}

const MINUTE = 60 * 1000;

export function isEventOver(
  event: { scheduledAt: Date; durationMinutes: number },
  now = new Date(),
): boolean {
  return event.scheduledAt.getTime() + event.durationMinutes * MINUTE <= now.getTime();
}

/** Whether members can check in now, going by the ensemble's settings. Both ends are included. */
export function checkInWindow(
  event: { scheduledAt: Date },
  ensemble: { checkInStartMinutes: number; checkInEndMinutes: number },
  now = new Date(),
) {
  const start = event.scheduledAt.getTime();
  const opensAt = start - ensemble.checkInStartMinutes * MINUTE;
  const closesAt = start + ensemble.checkInEndMinutes * MINUTE;
  const isTooEarly = now.getTime() < opensAt;
  const isTooLate = now.getTime() > closesAt;
  return {
    canCheckIn: !isTooEarly && !isTooLate,
    isTooEarly,
    isTooLate,
    minutesUntilOpen: isTooEarly ? Math.ceil((opensAt - now.getTime()) / MINUTE) : 0,
  };
}

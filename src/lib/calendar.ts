/** Months are "YYYY-MM" and days "YYYY-MM-DD": calendar dates, not instants in some timezone. */

const MONTH = /^[12]\d{3}-(0[1-9]|1[0-2])$/;

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function isMonth(value: string): boolean {
  return MONTH.test(value);
}

// UTC throughout, where every day has 24 hours.
const toDay = (date: Date) => date.toISOString().slice(0, 10);

/** The month `by` months after this one, or before it if negative. */
export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split("-").map(Number);
  return toDay(new Date(Date.UTC(year, number - 1 + by))).slice(0, 7);
}

/** Every day to show for a month, in whole weeks from Sunday to Saturday. */
export function monthDays(month: string): string[] {
  const [year, number] = month.split("-").map(Number);
  const start = 1 - new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
  const inMonth = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const count = Math.ceil((inMonth + 1 - start) / 7) * 7;
  return Array.from({ length: count }, (_, i) =>
    toDay(new Date(Date.UTC(year, number - 1, start + i))),
  );
}

/** "December 2026" */
export function formatMonth(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });
}

/** "Thursday, December 24" */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

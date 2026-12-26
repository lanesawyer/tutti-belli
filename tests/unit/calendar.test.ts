import { describe, expect, it } from "vitest";
import { formatDay, formatMonth, isMonth, monthDays, shiftMonth } from "../../src/lib/calendar.ts";

describe("isMonth", () => {
  it.each(["2026-01", "2026-12"])("accepts %s", (month) => expect(isMonth(month)).toBe(true));
  it.each(["", "2026", "2026-13", "2026-00", "2026-1", "0026-01", "2026-01-05", "today"])(
    "rejects %j",
    (month) => expect(isMonth(month)).toBe(false),
  );
});

describe("shiftMonth", () => {
  it("goes over the end of a year in both directions", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-06", 0)).toBe("2026-06");
  });
});

describe("monthDays", () => {
  it("fills the first and last week up with the months around it", () => {
    const days = monthDays("2026-12");
    expect(days).toHaveLength(35);
    expect(days[0]).toBe("2026-11-29");
    expect(days.at(-1)).toBe("2027-01-02");
  });

  it("adds nothing to a month of whole weeks", () => {
    const days = monthDays("2026-02");
    expect([days.length, days[0], days.at(-1)]).toEqual([28, "2026-02-01", "2026-02-28"]);
  });

  it("takes six weeks when it has to, without skipping or repeating a day", () => {
    const days = monthDays("2026-08");
    expect(days).toHaveLength(42);
    expect(new Set(days).size).toBe(42);
  });

  it("has February 29 in a leap year", () => {
    expect(monthDays("2028-02")).toContain("2028-02-29");
    expect(monthDays("2026-02")).not.toContain("2026-02-29");
  });
});

describe("names", () => {
  it("words a month and a day as they are, whatever the server's timezone", () => {
    expect(formatMonth("2026-12")).toBe("December 2026");
    expect(formatDay("2026-12-24")).toBe("Thursday, December 24");
  });
});

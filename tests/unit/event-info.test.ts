import { describe, it, expect } from "vitest";
import {
  checkInWindow,
  EVENT_CATEGORIES,
  eventCategory,
  isEventOver,
  isRsvpEnabled,
} from "../../src/lib/event-info.ts";

const scheduledAt = new Date("2026-03-01T19:00:00Z");
const at = (time: string) => new Date(`2026-03-01T${time}Z`);

describe("eventCategory", () => {
  it("finds every category by its value", () => {
    for (const category of EVENT_CATEGORIES) {
      expect(eventCategory(category.value)).toBe(category);
    }
  });

  it("treats an unknown category as a rehearsal", () => {
    expect(eventCategory("party").label).toBe("Rehearsal");
  });
});

describe("isRsvpEnabled", () => {
  it("returns the category default when rsvpEnabled is null", () => {
    expect(isRsvpEnabled({ category: "performance", rsvpEnabled: null })).toBe(true);
    expect(isRsvpEnabled({ category: "social", rsvpEnabled: null })).toBe(true);
    expect(isRsvpEnabled({ category: "rehearsal", rsvpEnabled: null })).toBe(false);
    expect(isRsvpEnabled({ category: "sectional", rsvpEnabled: null })).toBe(false);
  });

  it("returns true when rsvpEnabled is 1 regardless of category", () => {
    expect(isRsvpEnabled({ category: "rehearsal", rsvpEnabled: 1 })).toBe(true);
  });

  it("returns false when rsvpEnabled is 0 regardless of category", () => {
    expect(isRsvpEnabled({ category: "performance", rsvpEnabled: 0 })).toBe(false);
  });
});

describe("isEventOver", () => {
  it("is over from the moment it ends", () => {
    const event = { scheduledAt, durationMinutes: 90 };
    expect(isEventOver(event, at("20:29:59"))).toBe(false);
    expect(isEventOver(event, at("20:30:00"))).toBe(true);
  });
});

describe("checkInWindow", () => {
  const window = (now: Date) =>
    checkInWindow({ scheduledAt }, { checkInStartMinutes: 30, checkInEndMinutes: 15 }, now);

  it("is open from the first minute to the last, both included", () => {
    for (const time of ["18:30:00", "19:00:00", "19:15:00"]) {
      expect(window(at(time))).toEqual({
        canCheckIn: true,
        isTooEarly: false,
        isTooLate: false,
        minutesUntilOpen: 0,
      });
    }
  });

  it("says how long until it opens, rounded up", () => {
    expect(window(at("18:28:30"))).toMatchObject({
      canCheckIn: false,
      isTooEarly: true,
      isTooLate: false,
      minutesUntilOpen: 2,
    });
  });

  it("closes after the last minute", () => {
    expect(window(at("19:15:01"))).toMatchObject({
      canCheckIn: false,
      isTooEarly: false,
      isTooLate: true,
    });
  });
});

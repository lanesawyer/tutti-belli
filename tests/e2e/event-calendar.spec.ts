/**
 * E2E tests for the calendar of events. The seed data has a "Current Rehearsal" today.
 */
import { test, expect } from "@playwright/test";

const EVENTS_URL = "/ensembles/chamber-orchestra/events";

test("the calendar shows a month at a time and leads to its events", async ({ page }) => {
  await page.goto(EVENTS_URL);
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page).toHaveURL(/\?month=\d{4}-\d{2}$/);
  const thisMonth = page.url();

  await page.getByRole("link", { name: "Next month" }).click();
  await expect(page).not.toHaveURL(thisMonth);
  await page.getByRole("link", { name: "Previous month" }).click();
  await expect(page).toHaveURL(thisMonth);

  await page
    .getByRole("listitem")
    .filter({ has: page.locator("time") })
    .getByRole("link", { name: /Current Rehearsal/ })
    .click();
  await expect(page.locator("#event-details")).toBeVisible();
});

test("an event scheduled from the calendar shows up on its day", async ({ page }) => {
  // Short words: a long one would widen the list of events, which events-phone.spec.ts measures.
  const title = `Gala ${Date.now().toString(36)}`;
  await page.goto(`${EVENTS_URL}?month=2031-05`);
  await expect(page.getByRole("heading", { name: "May 2031" })).toBeVisible();
  await page.getByRole("button", { name: "Schedule Event" }).click();
  await page.fill("#create-title", title);
  await page.fill("#create-date", "2031-05-14");
  await page.fill("#create-time", "23:30");
  await page.locator('button[type="submit"][form="createForm"]').click();

  // Still on the calendar, and late in the evening is still the same day.
  await expect(page.getByText("Event created successfully!")).toBeVisible();
  const day = page.getByRole("listitem").filter({ hasText: "Wednesday, May 14" });
  await expect(day.getByRole("link", { name: title })).toContainText("11:30 PM");
});

test("on a phone it lists the days with events", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(EVENTS_URL);
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page.getByRole("link", { name: /Current Rehearsal/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await page.goto(`${EVENTS_URL}?month=1999-01`);
  await expect(page.getByText("No events this month.")).toBeVisible();
  await expect(page.locator("time:visible")).toHaveCount(0);
});

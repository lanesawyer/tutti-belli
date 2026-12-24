/**
 * E2E tests for pages about something that doesn't exist.
 */
import { test, expect } from "@playwright/test";

const ENSEMBLE = "/ensembles/chamber-orchestra";

for (const path of [
  `${ENSEMBLE}/songs/nope`,
  `${ENSEMBLE}/events/nope`,
  `${ENSEMBLE}/arrangements/nope`,
  "/checkin/NOPE",
]) {
  test(`${path} shows the not found page`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response!.status()).toBe(404);
    await expect(page.getByText("That note doesn't exist")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "main navigation" })).toBeVisible();
  });
}

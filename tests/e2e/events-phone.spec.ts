/**
 * E2E tests for the list of events on a phone, where its table has to fit without scrolling.
 */
import { test, expect } from "@playwright/test";

test.use({ viewport: { width: 375, height: 800 } });

test("events can be answered and opened without scrolling sideways", async ({ page }) => {
  await page.goto(`/ensembles/chamber-orchestra/events`);
  const row = page.getByRole("row", { name: /Spring Concert/ });
  await expect(row.getByRole("link", { name: /Spring Concert/ })).toBeInViewport({ ratio: 1 });

  // Answered or not, the way to change the answer stays on the screen.
  // An earlier run may have said no already.
  const no = row.getByRole("button", { name: "No", exact: true });
  if (await no.isVisible()) await no.click();
  await expect(row.getByText("Not Attending")).toBeInViewport({ ratio: 1 });
  await expect(row.getByRole("button", { name: "Yes" })).toBeInViewport({ ratio: 1 });

  await row.getByRole("link", { name: /Spring Concert/ }).click();
  await expect(page.locator("#event-details")).toBeVisible();
});

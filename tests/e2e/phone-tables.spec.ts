/**
 * E2E tests for tables that have to fit on a phone without scrolling sideways.
 */
import { test, expect } from "@playwright/test";

test.use({ viewport: { width: 375, height: 800 } });

for (const { path, details } of [
  { path: "songs", details: "Franz Biebl" },
  { path: "members", details: "test@example.com" },
  { path: "equipment", details: "Rehearsal room closet" },
]) {
  test(`the table of ${path} fits, with the details under the name`, async ({ page }) => {
    await page.goto(`/ensembles/chamber-orchestra/${path}`);
    const tables = page.locator(".table-container");
    await expect(tables.first()).toBeVisible();
    const tooWide = await tables.evaluateAll(
      (all) => all.filter((table) => table.scrollWidth > table.clientWidth).length,
    );
    expect(tooWide).toBe(0);
    await expect(page.getByRole("cell", { name: details }).first()).toBeVisible();
  });
}

/**
 * E2E test for the menu button of the header, which replaces the navbar on a phone.
 */
import { test, expect } from "@playwright/test";

test.use({ viewport: { width: 375, height: 800 } });

test("the menu opens by keyboard and says so", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra");
  const burger = page.getByRole("button", { name: "menu", exact: true });
  await expect(burger).toHaveAttribute("aria-expanded", "false");
  await burger.focus();
  await page.keyboard.press("Enter");
  await expect(burger).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("link", { name: "My Ensembles" })).toBeVisible();
});

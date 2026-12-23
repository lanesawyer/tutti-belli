/**
 * E2E tests for the parts page: the add, edit and delete dialogs of a list.
 * Uses the admin user's auth state (chromium-admin project).
 */
import { test, expect } from "@playwright/test";

test("admin can add, edit and delete a part", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra/parts");
  const name = `Descant ${Date.now()}`;
  const row = page.locator("tr", { hasText: name });

  await page.getByRole("button", { name: "Add Part" }).first().click();
  await page.fill("#add-name", name);
  await page.fill("#add-sortOrder", "97");
  await page.locator('button[type="submit"][form="addForm"]').click();
  await expect(page.locator(".notification.is-success")).toContainText("added");

  await row.getByRole("button", { name: `Edit ${name}` }).click();
  await expect(page.locator("#edit-name")).toHaveValue(name);
  await expect(page.locator("#edit-sortOrder")).toHaveValue("97");
  await page.fill("#edit-sortOrder", "98");
  await page.locator('button[type="submit"][form="editForm"]').click();
  await expect(page.locator(".notification.is-success")).toContainText("updated");
  await expect(row).toContainText("98");

  await row.getByRole("button", { name: `Delete ${name}` }).click();
  await expect(page.locator("#delete-modal")).toContainText(name);
  await page.locator('button[type="submit"][form="deleteForm"]').click();
  await expect(page.locator(".notification.is-success")).toContainText("deleted");
  await expect(row).toHaveCount(0);
});

test("a rejected part opens again as it was sent", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra/parts");
  await page.getByRole("button", { name: "Edit Soprano" }).click();
  // The browser lets spaces through as a value; the server doesn't.
  await page.fill("#edit-name", "   ");
  await page.fill("#edit-sortOrder", "42");
  await page.locator('button[type="submit"][form="editForm"]').click();

  const modal = page.locator("#edit-modal");
  await expect(modal).toBeVisible();
  await expect(modal.locator(".notification.is-danger")).toHaveText("Part name is required.");
  await expect(page.locator("#edit-sortOrder")).toHaveValue("42");
  await expect(page.locator("main .notification")).toHaveCount(1);

  // Another part starts afresh.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Edit Alto" }).click();
  await expect(page.locator("#edit-name")).toHaveValue("Alto");
  await expect(modal.locator(".notification")).toHaveCount(0);
});

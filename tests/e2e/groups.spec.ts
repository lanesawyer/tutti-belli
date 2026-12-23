/**
 * E2E tests for the groups page.
 * Uses the admin user's auth state (chromium-admin project).
 *
 * These tests rely on seed data: the "Chamber Orchestra" ensemble where
 * admin@example.com is an ensemble admin.
 */
import { test, expect, type Page } from "@playwright/test";

async function getEnsembleUrl(page: Page) {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  return page.url();
}

// Regression: the page script used to be an is:inline define:vars script. When the membership
// data changed, ClientRouter ran its new text on the next visit and added a second
// astro:page-load listener, so one checkbox change sent the toggle request twice.
test("a member change sends one request after membership data changes", async ({ page }) => {
  const ensembleUrl = await getEnsembleUrl(page);
  await page.goto(ensembleUrl + "/groups");

  const groupName = `Listener Group ${Date.now()}`;
  await page.getByRole("button", { name: "Create Group" }).click();
  await page.fill('#createForm input[name="name"]', groupName);
  await page.locator('button[type="submit"][form="createForm"]').click();
  await expect(page.locator(".notification.is-success")).toBeVisible();

  let toggleRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("groups.setMember")) {
      toggleRequests++;
    }
  });

  const membersModal = page.locator("#members-modal");
  const firstMember = membersModal.locator(".member-checkbox").first();
  const groupRow = page.locator("tr", { hasText: groupName });

  await groupRow.locator(".manage-members-btn").click();
  await expect(membersModal).toHaveClass(/is-active/);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("groups.setMember")),
    firstMember.click(),
  ]);
  // Closing with the X reloads the page behind the dialog, the same as "Done".
  await Promise.all([page.waitForEvent("load"), membersModal.locator("button.delete").click()]);
  await expect(membersModal).not.toHaveClass(/is-active/);
  await expect(groupRow.locator(".tag")).toHaveCount(2);

  // Leave and come back through ClientRouter so the page renders the changed membership data.
  await page.locator(".breadcrumb a", { hasText: "Chamber Orchestra" }).click();
  await expect(page).not.toHaveURL(/\/groups$/);
  await page.locator("a.admin-tool-btn", { hasText: "Groups" }).click();
  await expect(page).toHaveURL(/\/groups$/);

  await groupRow.locator(".manage-members-btn").click();
  await expect(membersModal).toHaveClass(/is-active/);
  await expect(firstMember.locator("input")).toBeChecked();

  toggleRequests = 0;
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("groups.setMember")),
    firstMember.click(),
  ]);
  expect(toggleRequests).toBe(1);
});

test("a member change that can't be saved is put back and explained", async ({ page }) => {
  const ensembleUrl = await getEnsembleUrl(page);
  await page.goto(ensembleUrl + "/groups");
  await page.route("**/_actions/groups.setMember", (route) =>
    route.fulfill({
      status: 403,
      json: { type: "AstroActionError", code: "FORBIDDEN" },
    }),
  );

  await page.locator(".manage-members-btn").first().click();
  const membersModal = page.locator("#members-modal");
  const checkbox = membersModal.locator(".member-checkbox input").first();
  const before = await checkbox.isChecked();
  await checkbox.click();

  await expect(membersModal.locator(".notification.is-danger")).toContainText("permission");
  await expect(checkbox).toBeChecked({ checked: before });
});

test("a member change after the login has expired is put back and explained", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra/groups");
  await page.locator(".manage-members-btn").first().click();
  const membersModal = page.locator("#members-modal");
  const checkbox = membersModal.locator(".member-checkbox input").first();
  const before = await checkbox.isChecked();

  await page.context().clearCookies();
  await checkbox.click();

  await expect(membersModal.locator(".notification.is-danger")).toHaveText("Log in and try again.");
  await expect(checkbox).toBeChecked({ checked: before });
});

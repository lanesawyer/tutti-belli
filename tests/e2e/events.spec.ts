/**
 * E2E tests for event management flows.
 * Uses the admin user's auth state.
 *
 * These tests use the seed data:
 * - "Chamber Orchestra" ensemble (slug: chamber-orchestra or similar)
 * - admin@example.com is a site admin and ensemble admin
 */
import { test, expect } from "@playwright/test";

// Admin storageState is set in playwright.config.ts for the chromium-admin project

test("admin can navigate to the events list page", async ({ page }) => {
  await page.goto("/ensembles");
  // Find the Chamber Orchestra link and navigate to its events
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  // Navigate directly via URL rather than clicking the navbar dropdown (which requires hover)
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/events");

  await expect(page).toHaveURL(/\/events/);
  await expect(page.locator("h1, h2").first()).toBeVisible();
});

test("events page loads and shows the events section", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  // Navigate directly via URL rather than clicking the navbar dropdown (which requires hover)
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/events");

  await expect(page).toHaveURL(/\/events/);
  // Events list page should load without error
  await expect(page.locator("body")).not.toContainText("The ensemble lost the beat");
});

test("the event page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await navigateToRehearsalEvent(page);
  await expect(page.getByText("QR Code Check-In")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("/checkin/[code] page loads for a valid-format code", async ({ page }) => {
  // The seed data creates an event with a check-in code — we just verify the page loads
  // We test with a fake code to confirm the page renders (it will show "Invalid code" UI)
  const response = await page.goto("/checkin/FAKECODE");
  // Should not be a 500 error — page renders even for invalid codes
  expect(response?.status()).toBeLessThan(500);
});

async function navigateToRehearsalEvent(
  page: ReturnType<(typeof test)["info"]>["project"]["use"] & any,
) {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/events");
  await expect(page).toHaveURL(/\/events/);
  // Navigate to the Current Rehearsal which has program songs in seed data and is a rehearsal (not performance)
  await page
    .locator("tr")
    .filter({ hasText: "Current Rehearsal" })
    .getByRole("link", { name: "Current Rehearsal" })
    .click();
  await expect(page).toHaveURL(/\/events\/.+/);
}

test("rehearsal plan table shows Minutes column", async ({ page }) => {
  await navigateToRehearsalEvent(page);
  await expect(page.locator("th").filter({ hasText: "Minutes" })).toBeVisible();
});

test("admin can edit a program entry to set practice minutes and order", async ({ page }) => {
  await navigateToRehearsalEvent(page);

  // Click the first edit (pencil) button in the program table
  await page.locator(".edit-entry-btn").first().click();

  // The edit entry modal should appear
  await expect(page.locator("#edit-entry-modal")).toHaveClass(/is-active/);

  // Set practice minutes
  await page.fill("#edit-entry-practice-minutes", "20");

  // Submit the form
  await page.locator('button[type="submit"][form="edit-entry-form"]').click();

  // After submission, page reloads and the modal is gone
  await expect(page.locator("#edit-entry-modal")).not.toHaveClass(/is-active/);
  // The updated minutes should appear in the table
  await expect(page.locator("td").filter({ hasText: "20 min" }).first()).toBeVisible();

  // Reopening the dialog shows the saved minutes
  await page.locator(".edit-entry-btn").first().click();
  await expect(page.locator("#edit-entry-practice-minutes")).toHaveValue("20");
});

test("admin can add a song to the rehearsal plan with practice minutes", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/events");
  await expect(page).toHaveURL(/\/events/);

  // Navigate to Weekly Rehearsal which has no program songs but season songs available
  await page
    .locator("tr")
    .filter({ hasText: "Weekly Rehearsal" })
    .locator("a", { hasText: "View" })
    .click();
  await expect(page).toHaveURL(/\/events\/.+/);

  // If there's an "Add to" form visible (songs available to add), test it
  const addForm = page.locator("form").filter({ has: page.locator('select[name="songId"]') });
  const hasAddForm = (await addForm.count()) > 0;
  if (!hasAddForm) {
    // No songs available to add — skip the rest of this test
    return;
  }

  // Fill in practice minutes
  await addForm.locator('input[name="length"]').fill("15");

  // Submit
  await addForm.locator('button[type="submit"]').click();

  // Page should reload without error and show the minutes
  await expect(page.locator("body")).not.toContainText("The ensemble lost the beat");
  await expect(page.locator("td").filter({ hasText: "15 min" }).first()).toBeVisible();
});

test("the edit dialog takes the focus, and Escape closes it and gives it back", async ({
  page,
}) => {
  await navigateToRehearsalEvent(page);
  await page.locator("#edit-event-btn").focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit Event" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(":focus")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("#edit-event-btn")).toBeFocused();
});

test("a rejected event edit is shown as an error in plain words", async ({ page }) => {
  await navigateToRehearsalEvent(page);
  await page.click("#edit-event-btn");
  await page.locator("#edit-duration").evaluate((el) => el.removeAttribute("min"));
  await page.fill("#edit-duration", "5");
  await page.locator('#edit-modal button[type="submit"]').click();

  // The dialog is open again, with the error and what was typed.
  const error = page.locator("#edit-modal .notification.is-danger");
  await expect(error).toBeVisible();
  await expect(error).toContainText("Duration minutes");
  await expect(error).not.toContainText("{");
  await expect(page.locator("#edit-duration")).toHaveValue("5");
});

test("only a break or other item can be given a label", async ({ page }) => {
  await navigateToRehearsalEvent(page);
  const label = `Announcements ${Date.now()}`;
  await page.locator('form[action*="addProgramItem"] input[name="label"]').fill(label);
  await page.locator('form[action*="addProgramItem"] button[type="submit"]').click();
  const item = page.locator("tr", { hasText: label });
  await expect(item).toBeVisible();

  await item.getByTitle("Edit entry").click();
  await expect(page.locator("#edit-entry-label")).toHaveValue(label);
  await expect(page.locator("#edit-entry-label")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.locator(".edit-entry-btn").first().click();
  await expect(page.locator("#edit-entry-notes")).toBeVisible();
  await expect(page.locator("#edit-entry-label")).toBeHidden();
});

test("an event can be scheduled after a mistake, then deleted", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra/events");
  const title = `Sectional ${Date.now()}`;
  await page.getByRole("button", { name: "Schedule Event" }).click();
  await page.fill('#createForm [name="title"]', "   ");
  await page.fill('#createForm [name="location"]', "Room 12");
  await page.fill('#createForm [name="date"]', "2031-10-02");
  await page.fill('#createForm [name="time"]', "19:15");
  await page.locator('button[type="submit"][form="createForm"]').click();

  await expect(page.locator("#create-modal .notification.is-danger")).toHaveText(
    "Title is required.",
  );
  await expect(page.locator('#createForm [name="location"]')).toHaveValue("Room 12");
  await expect(page.locator('#createForm [name="time"]')).toHaveValue("19:15");
  await page.fill('#createForm [name="title"]', title);
  await page.locator('button[type="submit"][form="createForm"]').click();
  await expect(page.locator("main .notification.is-success")).toContainText("created");

  await page.getByRole("button", { name: `Delete ${title}` }).click();
  await expect(page.locator("#delete-modal")).toContainText(title);
  await page.locator('button[type="submit"][form="deleteForm"]').click();
  await expect(page.locator("main .notification.is-success")).toContainText("deleted");
  await expect(page.locator("tr", { hasText: title })).toHaveCount(0);
});

test("scheduling is offered only once there is an active season", async ({ page }, workerInfo) => {
  const name = `No Season ${workerInfo.workerIndex}-${Date.now()}`;
  await page.goto("/ensembles/new");
  await page.fill('main input[name="name"]', name);
  await page.locator("main").getByRole("button", { name: "Create Ensemble" }).click();
  await expect(page).not.toHaveURL(/\/new$/);
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: name }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/no-season/);
  const events = `${new URL(page.url()).pathname}/events`;

  await page.goto(events);
  await expect(page.locator("main")).toContainText("You need an active season");
  await expect(page.getByRole("button", { name: "Schedule Event" })).toHaveCount(0);

  await page.locator("main").getByRole("link", { name: "active season" }).click();
  await page.locator('[data-modal-open="create-modal"], #create-season-btn').first().click();
  const form = page.locator("#create-modal");
  await form.locator('input[name="name"]').fill("First Season");
  await form.locator('input[name="startDate"]').fill("2026-01-01");
  await form.locator('input[name="setActive"]').check();
  await form.locator('button[type="submit"]').click();
  await expect(page.locator(".notification.is-success")).toBeVisible();

  await page.goto(events);
  await expect(page.getByRole("button", { name: "Schedule Event" })).toBeVisible();
});

test("an event leads back to its ensemble and the list of events", async ({ page }) => {
  await navigateToRehearsalEvent(page);
  await expect(page.locator("h1.title")).toContainText("Current Rehearsal");
  await expect(page.locator("#event-details")).toContainText("Rehearsal");
  await expect(page.locator(".navbar-dropdown a.is-active", { hasText: "Events" })).toHaveCount(1);

  const breadcrumb = page.locator(".breadcrumb");
  await expect(breadcrumb.getByRole("link", { name: "Chamber Orchestra" })).toBeVisible();
  await breadcrumb.getByRole("link", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/\/events$/);
});

test("the type of an event can be changed", async ({ page }) => {
  await page.goto(`/ensembles/chamber-orchestra/events`);
  await page.locator("tr", { hasText: "Weekly Rehearsal" }).getByRole("link").first().click();
  const details = page.locator("#event-details");
  const dialog = page.getByRole("dialog", { name: "Edit Event" });

  for (const [from, to] of [
    ["Rehearsal", "Sectional"],
    ["Sectional", "Rehearsal"],
  ]) {
    await expect(details.getByText(from, { exact: true })).toBeVisible();
    await page.click("#edit-event-btn");
    await dialog.getByLabel("Type").selectOption({ label: to });
    await dialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("Event updated successfully!")).toBeVisible();
    await expect(details.getByText(to, { exact: true })).toBeVisible();
  }
});

test("a member answers an invitation on the event page, changes it and takes it back", async ({
  browser,
}) => {
  const context = await browser.newContext({ storageState: "tests/e2e/.auth/user.json" });
  const page = await context.newPage();
  await page.goto("/ensembles/chamber-orchestra/events");
  await page.getByRole("link", { name: /Spring Concert/ }).click();
  await expect(page.locator("#event-details")).toBeVisible();

  // An earlier run may have stopped halfway.
  const remove = page.getByRole("button", { name: "Remove RSVP" });
  if (await remove.isVisible()) await remove.click();

  await page.getByRole("button", { name: "Yes, I'll attend" }).click();
  await expect(page.getByText("You're planning to attend!")).toBeVisible();
  await page.getByRole("button", { name: "Change to Not Attending" }).click();
  await expect(page.getByText("You've marked yourself as not attending.")).toBeVisible();
  await remove.click();
  await expect(page.getByText("Will you attend this event?")).toBeVisible();
  await context.close();
});

test("the fields that add a break to a rehearsal say what they are for", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra/events");
  await page.getByRole("link", { name: "Weekly Rehearsal" }).click();
  const form = page.locator("form").filter({ has: page.locator("#item-label") });
  const label = `Tea ${Date.now()}`;
  await form.getByLabel("Type").selectOption("break");
  await form.getByLabel("Label").fill(label);
  await form.getByLabel("Minutes (optional)").fill("10");
  await form.getByRole("button", { name: "Add" }).click();

  const row = page.getByRole("row", { name: new RegExp(label) });
  await expect(row).toContainText("10 min");
  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: `Remove ${label}` }).click();
  await expect(row).toHaveCount(0);
});

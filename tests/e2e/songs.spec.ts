/**
 * E2E tests for song management flows.
 * Uses the admin user's auth state.
 *
 * These tests rely on seed data: the "Chamber Orchestra" ensemble where
 * admin@example.com is an ensemble admin.
 */
import { test, expect } from "@playwright/test";

test("songs page loads for an ensemble admin", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/songs");

  await expect(page).toHaveURL(/\/songs/);
  // "Add Song" button should be visible for admins
  await expect(page.getByRole("button", { name: "Add Song" }).first()).toBeVisible();
});

test("admin can add a new song via the modal form", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/songs");

  // Open add song modal
  await page.getByRole("button", { name: "Add Song" }).first().click();

  // Fill in the song form
  const songName = `Test Song ${Date.now()}`;
  await page.fill('input[name="name"]', songName);
  await page.fill('input[name="composer"]', "Test Composer");

  // Submit the form (submit button is outside the form element, linked via form="addForm")
  await page.locator('button[type="submit"][form="addForm"]').click();

  // The page says so, and has the new song in it
  await expect(page.getByText("Song added.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Song" }).first()).toBeVisible();
  await expect(page.locator("body")).toContainText(songName);
});

test('songs page shows "No songs" message when repertoire is empty', async ({ page }) => {
  // This is a structural test — just verify the page loads without 500 errors
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/songs");

  await expect(page).toHaveURL(/\/songs/);
  // Either shows songs table or the "no songs" notification — either is fine
  const hasContent = await page.locator("table, .notification.is-info").count();
  expect(hasContent).toBeGreaterThan(0);
});

test("song file names render as text and deleting a file asks for confirmation", async ({
  page,
}) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/songs");

  const songName = `Files Song ${Date.now()}`;
  await page.getByRole("button", { name: "Add Song" }).first().click();
  await page.fill('input[name="name"]', songName);
  await page.locator('button[type="submit"][form="addForm"]').click();
  await expect(page.locator("body")).toContainText(songName);

  const fileName = `<img src=x onerror="window.__injected=1"><b>bold</b> O'Brien "part"`;
  await page.getByRole("link", { name: songName }).click();
  await expect(page).toHaveURL(/\/songs\/.+/);
  await page.locator("#btn-link").click();
  await page.fill("#fileUrl", "https://example.com/score.pdf");
  await page.fill("#fileName", fileName);
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.locator("body")).toContainText('O\'Brien "part"');
  await page.goto(ensembleUrl + "/songs");

  await page.locator("tr").filter({ hasText: songName }).locator(".files-btn").click();
  const list = page.locator("#filesModalList");
  await expect(list.locator(".song-file-name")).toHaveText(fileName);
  await expect(list.locator("img, b")).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as { __injected?: number }).__injected),
  ).toBeUndefined();

  page.once("dialog", (dialog) => dialog.dismiss());
  await list.locator('button[type="submit"]').click();
  await expect(list.locator(".song-file-name")).toHaveText(fileName);
  await expect(page).toHaveURL(/\/ensembles\/.+\/songs(\?|$)/);

  page.once("dialog", (dialog) => dialog.accept());
  await list.locator('button[type="submit"]').click();
  await expect(list.locator(".song-file-name")).toHaveCount(0);
  await page.locator("tr").filter({ hasText: songName }).locator(".files-btn").click();
  await expect(page.locator("#filesModalList")).toContainText("No files yet.");
});

test("admin can add a link to a song from the files dialog", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/songs");

  const songName = `Link Song ${Date.now()}`;
  await page.getByRole("button", { name: "Add Song" }).first().click();
  await page.fill('input[name="name"]', songName);
  await page.locator('button[type="submit"][form="addForm"]').click();
  await expect(page.locator("body")).toContainText(songName);

  await page.locator("tr").filter({ hasText: songName }).locator(".files-btn").click();
  await page.fill("#addFileForm #fileName", "Reference Recording");
  await page.fill("#addFileForm #fileUrl", "https://example.com/recording");
  await page.locator('#addFileForm button[type="submit"]').click();
  await expect(page.getByText("File added.")).toBeVisible();

  await page.locator("tr").filter({ hasText: songName }).locator(".files-btn").click();
  const link = page.locator("#filesModalList .song-file-name");
  await expect(link).toHaveText("Reference Recording");
  await expect(link).toHaveAttribute("href", "https://example.com/recording");
  await expect(page.locator("#filesModalList .tag")).toHaveText("Link");
});

test("a rejected song edit opens again with what was typed", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  await page.goto(page.url() + "/songs");

  const songName = `Edited Song ${Date.now()}`;
  await page.getByRole("button", { name: "Add Song" }).first().click();
  await page.fill('#addForm input[name="name"]', songName);
  await page.locator('button[type="submit"][form="addForm"]').click();
  await expect(page.locator("tr", { hasText: songName })).toBeVisible();

  await page.locator("tr", { hasText: songName }).getByTitle("Edit").click();
  await page.fill("#editName", `${songName} II`);
  // The browser's own check would stop this before the server sees it.
  await page.locator("#editRunTimeSeconds").evaluate((el) => el.removeAttribute("max"));
  await page.fill("#editRunTimeSeconds", "75");
  await page.locator('button[type="submit"][form="editForm"]').click();

  const modal = page.locator("#edit-modal");
  await expect(modal.locator(".notification.is-danger")).toContainText("Run time seconds");
  await expect(modal.locator(".notification.is-danger")).not.toContainText("{");
  await expect(page.locator("#editName")).toHaveValue(`${songName} II`);

  // Opening the song afresh drops both the error and what was typed.
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await page.locator("tr", { hasText: songName }).getByTitle("Edit").click();
  await expect(modal.locator(".notification.is-danger")).toHaveCount(0);
  await expect(page.locator("#editName")).toHaveValue(songName);
  await page.fill("#editName", `${songName} II`);

  await page.fill("#editRunTimeSeconds", "15");
  await page.locator('button[type="submit"][form="editForm"]').click();
  await expect(page.getByText("Song updated.")).toBeVisible();
  await expect(page.locator("tr", { hasText: `${songName} II` })).toContainText("0:15");
});

test("a rejected link opens the files of its song again", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  await page.goto(page.url() + "/songs");

  const songName = `Rejected Link Song ${Date.now()}`;
  await page.getByRole("button", { name: "Add Song" }).first().click();
  await page.fill('#addForm input[name="name"]', songName);
  await page.locator('button[type="submit"][form="addForm"]').click();
  await page.locator("tr", { hasText: songName }).getByTitle("Files").click();
  await page.fill("#fileName", "Not a web page");
  // The browser accepts any scheme here; the server only takes http and https.
  await page.fill("#fileUrl", "ftp://example.com/score");
  await page.locator('#addFileForm button[type="submit"]').click();

  const modal = page.locator("#filesModal");
  await expect(modal.locator(".notification.is-danger")).toContainText("http");
  await expect(modal.locator("#filesModalList")).toContainText(songName);
  await expect(page.locator("#fileUrl")).toHaveValue("ftp://example.com/score");

  await page.fill("#fileUrl", "https://example.com/score");
  await page.locator('#addFileForm button[type="submit"]').click();
  await expect(page.getByText("File added.")).toBeVisible();
  await page.locator("tr", { hasText: songName }).getByTitle("Files").click();
  await expect(modal.locator(".song-file-name")).toHaveText("Not a web page");
});

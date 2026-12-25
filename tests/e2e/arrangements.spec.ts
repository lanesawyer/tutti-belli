/**
 * E2E tests for arrangements: a member submits one, reviewers leave feedback and decide, and an
 * approved arrangement joins the song library. Runs as admin (chromium-admin project), with a
 * second context for the member.
 */
import { test, expect, type Page } from "@playwright/test";

const ARRANGEMENTS_URL = "/ensembles/chamber-orchestra/arrangements";
const DETAIL_URL = /\/arrangements\/[0-9a-f-]{36}$/;

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4\n%e2e test arrangement\n"),
});

const mp3 = (name: string) => ({
  name,
  mimeType: "audio/mpeg",
  buffer: Buffer.from("ID3"),
});

async function submitArrangement(page: Page, title: string) {
  await page.goto(ARRANGEMENTS_URL);
  await page.getByRole("button", { name: "Submit Arrangement" }).click();
  await page.fill('#submit-modal input[name="title"]', title);
  await page.fill('#submit-modal input[name="arranger"]', "E2E Arranger");
  await page.setInputFiles("#submit-files", pdf("score-v1.pdf"));
  await page.locator('button[type="submit"][form="submitArrangementForm"]').click();
  await expect(page).toHaveURL(DETAIL_URL);
  await expect(page.locator("h1.title")).toHaveText(title);
}

test("a member's arrangement goes through feedback, decline, a new version and approval", async ({
  page,
  browser,
}, workerInfo) => {
  const title = `E2E arrangement ${workerInfo.project.name} ${Date.now()}`;
  const memberContext = await browser.newContext({ storageState: "tests/e2e/.auth/user.json" });
  const member = await memberContext.newPage();

  await submitArrangement(member, title);
  await expect(member.locator("body")).toContainText("In Review");
  await expect(member.getByRole("button", { name: "Approve" })).toHaveCount(0);
  const detailUrl = new URL(member.url()).pathname;

  await page.goto(ARRANGEMENTS_URL);
  await page.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(DETAIL_URL);
  await page.fill('textarea[name="content"]', "Lovely voicing");
  await page.getByRole("button", { name: "Post Feedback" }).click();
  await expect(page.locator("body")).toContainText("Lovely voicing");

  await page.getByRole("button", { name: "Decline" }).first().click();
  await page.fill('#decline-modal textarea[name="reason"]', "Too high for the tenors");
  await page.locator('button[type="submit"][form="declineForm"]').click();
  await expect(page.locator("body")).toContainText("Why it was declined");
  await expect(page.locator("body")).toContainText("Too high for the tenors");
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);

  await page.getByRole("button", { name: "Reopen Review" }).click();
  await expect(page.locator("body")).toContainText("In Review");
  await page.getByRole("button", { name: "Decline" }).first().click();
  await page.fill('#decline-modal textarea[name="reason"]', "Still too high");
  await page.locator('button[type="submit"][form="declineForm"]').click();
  await expect(page.locator("body")).toContainText("Still too high");

  await member.goto(detailUrl);
  await expect(member.locator("body")).toContainText("Still too high");
  await expect(member.getByRole("button", { name: "Reopen Review" })).toHaveCount(0);
  await expect(member.locator("body")).toContainText("Lovely voicing");
  await member.getByRole("button", { name: "New Version" }).click();
  await member.getByRole("checkbox", { name: "score v1" }).uncheck();
  // Picking twice adds to the list instead of replacing it.
  await member.setInputFiles("#version-files", pdf("score-v2.pdf"));
  await member.setInputFiles("#version-files", [mp3("oops.mp3"), mp3("s_track.mp3"), mp3("a.mp3")]);
  const names = member.locator('#version-modal input[name="labels"]');
  await expect(names).toHaveCount(4);
  await member.getByRole("button", { name: "Remove file" }).nth(1).click();
  await expect(names).toHaveCount(3);
  await expect(names.nth(1)).toHaveValue("s track");
  await names.nth(2).fill("Alto track");
  await member.fill('#version-modal textarea[name="notes"]', "Second pass");
  await member.locator('button[type="submit"][form="versionForm"]').click();
  await expect(member.locator("body")).toContainText("Second pass");
  await expect(member.locator("body")).toContainText("In Review");

  await page.goto(detailUrl);
  await expect(page.locator("body")).toContainText("Second pass");
  await page.getByRole("button", { name: "Approve" }).first().click();
  await page.locator('button[type="submit"][form="approveForm"]').click();
  await expect(page).toHaveURL(/\/songs\/[0-9a-f-]{36}$/);
  await expect(page.locator("h1.title")).toContainText(title);
  await expect(page.locator("body")).toContainText("score v2");
  await expect(page.locator("body")).toContainText("s track");
  await expect(page.locator("body")).toContainText("Alto track");
  await expect(page.locator("body")).not.toContainText("score v1");
  await expect(page.locator("body")).not.toContainText("oops");

  await member.goto(detailUrl);
  await expect(member.locator("body")).toContainText("adopted into the music library");
  await expect(member.getByRole("button", { name: "Withdraw" })).toHaveCount(0);
  await memberContext.close();
});

test("clicking submit twice sends one arrangement, which shows up on the dashboard", async ({
  page,
  browser,
}, workerInfo) => {
  const title = `E2E twice ${workerInfo.project.name} ${Date.now()}`;
  const memberContext = await browser.newContext({ storageState: "tests/e2e/.auth/user.json" });
  const member = await memberContext.newPage();
  await member.route("**/arrangements/submit", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });

  await member.goto(ARRANGEMENTS_URL);
  await member.getByRole("button", { name: "Submit Arrangement" }).click();
  await member.fill('#submit-modal input[name="title"]', title);
  const submit = member.locator('button[type="submit"][form="submitArrangementForm"]');
  await submit.click();
  expect(
    await member.locator("#submit-files").evaluate((el: HTMLInputElement) => el.validationMessage),
  ).toContain("at least one");
  await member.setInputFiles("#submit-files", pdf("score.pdf"));
  await submit.dblclick();
  await expect(member).toHaveURL(DETAIL_URL);
  await member.goto(ARRANGEMENTS_URL);
  await expect(member.getByRole("link", { name: title })).toHaveCount(1);

  await member.goto("/ensembles/chamber-orchestra");
  await expect(member.locator("body")).toContainText("Your submissions");
  await page.goto("/ensembles/chamber-orchestra");
  await expect(page.locator("body")).toContainText("Waiting for review");
  await memberContext.close();
});

test("a rejected upload keeps what was typed and picked", async ({ page }, workerInfo) => {
  const title = `E2E rejected ${workerInfo.project.name} ${Date.now()}`;
  await page.goto(ARRANGEMENTS_URL);
  await page.getByRole("button", { name: "Submit Arrangement" }).click();
  const modal = page.locator("#submit-modal");
  const submit = page.locator('button[type="submit"][form="submitArrangementForm"]');
  // A blank title gets past the browser, but not the server.
  await modal.locator('input[name="title"]').fill("   ");
  await modal.locator('textarea[name="notes"]').fill("Please check the alto line");
  await page.setInputFiles("#submit-files", [pdf("score.pdf"), mp3("alto.mp3")]);
  await modal.locator('input[name="labels"]').nth(1).fill("Alto track");
  await submit.click();
  await expect(modal.getByRole("alert")).toContainText(/title/i);
  await expect(modal.locator('textarea[name="notes"]')).toHaveValue("Please check the alto line");
  await expect(modal.locator('input[name="labels"]').nth(1)).toHaveValue("Alto track");

  // Nor does losing the connection lose anything.
  await modal.locator('input[name="title"]').fill(title);
  await page.route("**/arrangements/submit", (route) => route.abort(), { times: 1 });
  await submit.click();
  await expect(modal.getByRole("alert")).toContainText("Check your connection");

  await submit.click();
  await expect(page).toHaveURL(DETAIL_URL);
  await expect(page.locator("h1.title")).toHaveText(title);
  await expect(page.locator("body")).toContainText("Please check the alto line");
  await expect(page.locator("body")).toContainText("Alto track");
});

test("the submitter can edit the details", async ({ page }, workerInfo) => {
  const title = `E2E edit ${workerInfo.project.name} ${Date.now()}`;
  await submitArrangement(page, title);
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.locator('#edit-modal input[name="arranger"]')).toHaveValue("E2E Arranger");
  await page.fill('#edit-modal input[name="title"]', `${title} (revised)`);
  await page.fill('#edit-modal input[name="runTimeMinutes"]', "2");
  await page.locator('button[type="submit"][form="editForm"]').click();
  await expect(page.locator("h1.title")).toHaveText(`${title} (revised)`);
  await expect(page.locator("body")).toContainText("2:00");
});

test("a member can't see someone else's arrangement", async ({ page, browser }, workerInfo) => {
  const title = `E2E private ${workerInfo.project.name} ${Date.now()}`;
  await submitArrangement(page, title);
  const detailUrl = new URL(page.url()).pathname;

  const memberContext = await browser.newContext({ storageState: "tests/e2e/.auth/user.json" });
  const member = await memberContext.newPage();
  await member.goto(ARRANGEMENTS_URL);
  await expect(member.locator("body")).toContainText("You're viewing your own submissions");
  await expect(member.locator("body")).not.toContainText(title);
  expect((await member.goto(detailUrl))!.status()).toBe(404);
  await memberContext.close();
});

test("deleting an arrangement asks first", async ({ page }, workerInfo) => {
  const title = `E2E delete ${workerInfo.project.name} ${Date.now()}`;
  await submitArrangement(page, title);

  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(DETAIL_URL);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/arrangements$/);
  await expect(page.locator("body")).not.toContainText(title);
});

test("an admin can choose the review group", async ({ page }) => {
  await page.goto(ARRANGEMENTS_URL);
  await expect(page.getByLabel("Review group")).toBeVisible();
  await expect(page.locator("body")).toContainText("only admins can review");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/arrangements$/);
});

test("a rejected edit opens again as it was sent, and a saved one says so", async ({ page }) => {
  await page.goto(ARRANGEMENTS_URL);
  await submitArrangement(page, `Rejected edit ${Date.now()}`);
  await expect(page).toHaveURL(DETAIL_URL);

  const dialog = page.getByRole("dialog", { name: "Edit Details" });
  await page.click("#edit-btn");
  await dialog.locator("input[name='title']").fill("   ");
  await dialog.locator("textarea[name='notes']").fill("Watch bar 12");
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(dialog).toContainText("A title is required.");
  await expect(dialog.locator("textarea[name='notes']")).toHaveValue("Watch bar 12");

  await dialog.locator("input[name='title']").fill("Edited title");
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.locator(".notification.is-success")).toContainText("Details updated.");
  await expect(page.locator("h1.title")).toContainText("Edited title");
});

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

async function submitArrangement(page: Page, title: string) {
  await page.goto(ARRANGEMENTS_URL);
  await page.getByRole("button", { name: "Submit Arrangement" }).click();
  await page.fill('#submit-modal input[name="title"]', title);
  await page.fill('#submit-modal input[name="arranger"]', "E2E Arranger");
  await page.setInputFiles('#submit-modal input[name="file"]', pdf("score-v1.pdf"));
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
  await page.locator('button[type="submit"][form="declineForm"]').click();
  await expect(page.locator("body")).toContainText("Declined");
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);

  await member.goto(detailUrl);
  await expect(member.locator("body")).toContainText("Lovely voicing");
  await member.getByRole("button", { name: "New Version" }).click();
  await member.setInputFiles('#version-modal input[name="file"]', pdf("score-v2.pdf"));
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
  await expect(page.locator("body")).toContainText("score-v2.pdf");

  await member.goto(detailUrl);
  await expect(member.locator("body")).toContainText("adopted into the music library");
  await expect(member.getByRole("button", { name: "Withdraw" })).toHaveCount(0);
  await memberContext.close();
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

/**
 * E2E tests for what people are told, and what they keep, when a form is rejected or a page is
 * missing, and for getting around on a phone or by keyboard.
 */
import { test, expect, type Page } from "@playwright/test";

const ENSEMBLE = "/ensembles/chamber-orchestra";

async function openFirstSong(page: Page) {
  await page.goto(`${ENSEMBLE}/songs`);
  await page.getByRole("link", { name: "Ave Maria" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ave Maria" })).toBeVisible();
}

test("creating an ensemble keeps what was typed when it is rejected", async ({ page }) => {
  await page.goto("/ensembles/new");
  await page.fill("main input[name='name']", "   ");
  await page.fill("main textarea[name='description']", "Meets on Tuesdays");
  await page.click("main button[type='submit']");

  await expect(page.locator("main .notification")).toContainText("Ensemble name is required.");
  await expect(page.locator("main textarea[name='description']")).toHaveValue("Meets on Tuesdays");
});

test("an ensemble's settings keep what was typed when a slug is refused", async ({ page }) => {
  await page.goto(`${ENSEMBLE}/edit`);
  const form = page.locator("#ensembleForm");
  await form.locator("input[name='slug']").fill("new");
  await form.locator("textarea[name='description']").fill("Not saved yet");
  await page.getByRole("button", { name: "Save Changes" }).click();

  await expect(page.locator("main .notification")).toContainText('The slug "new" can\'t be used');
  await expect(form.locator("input[name='slug']")).toHaveValue("new");
  await expect(form.locator("textarea[name='description']")).toHaveValue("Not saved yet");
});

test("a rejected audition opens again as it was sent, whether new or edited", async ({ page }) => {
  const title = `Rejected ${Date.now()}`;
  await page.goto(`${ENSEMBLE}/auditions`);
  const create = page.locator("#newAuditionForm");
  const showCreate = async () => {
    if (!(await create.isVisible())) await page.getByText("New Audition").click();
  };
  await showCreate();
  await create.locator("input[name='title']").fill("   ");
  await create.locator("textarea[name='description']").fill("Bars 1 to 20");
  await create.getByRole("button", { name: "Create Audition" }).click();
  await expect(page.getByText("Title is required.")).toBeInViewport();
  await expect(create.locator("textarea[name='description']")).toHaveValue("Bars 1 to 20");

  await create.locator("input[name='title']").fill(title);
  await create.getByRole("button", { name: "Create Audition" }).click();
  await expect(page.getByText("Audition created.")).toBeVisible();

  const box = page.locator(".box[id^='audition-']", { hasText: title });
  await box.getByText("Edit or delete").click();
  await box.locator("input[name='title']").fill("   ");
  await box.locator("textarea[name='description']").fill("Bars 21 to 40");
  await box.getByRole("button", { name: "Save" }).click();
  await expect(box.getByText("Title is required.")).toBeInViewport();
  await expect(box.locator("textarea[name='description']")).toHaveValue("Bars 21 to 40");

  page.once("dialog", (dialog) => dialog.accept());
  await box.getByRole("button", { name: "Delete Audition" }).click();
  await expect(page.getByText("Audition deleted.")).toBeVisible();
});

test("a rejected song resource keeps its type, link and name", async ({ page }) => {
  await openFirstSong(page);
  await page.locator("label#btn-link").click();
  await page.fill("input[name='fileUrl']", "ftp://example.com/score");
  await page.fill("input[name='fileName']", "Old score");
  await page.getByRole("button", { name: "Upload" }).click();

  await expect(page.locator("main .notification.is-danger")).toContainText("Links must start with");
  await expect(page.locator("input[name='category'][value='link']")).toBeChecked();
  await expect(page.locator("input[name='fileUrl']")).toHaveValue("ftp://example.com/score");
  await expect(page.locator("input[name='fileName']")).toHaveValue("Old score");
});

test("the type of a song resource can be chosen by keyboard", async ({ page }) => {
  await openFirstSong(page);
  await page.locator("input[name='category']:checked").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("input[name='category'][value='link']")).toBeChecked();
  await expect(page.locator("input[name='fileUrl']")).toBeVisible();
});

test("the type of an event can be changed", async ({ page }) => {
  await page.goto(`${ENSEMBLE}/events`);
  await page.getByRole("link", { name: "Weekly Rehearsal" }).click();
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

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test("the menu opens by keyboard and says so", async ({ page }) => {
    await page.goto(ENSEMBLE);
    const burger = page.getByRole("button", { name: "menu", exact: true });
    await expect(burger).toHaveAttribute("aria-expanded", "false");
    await burger.focus();
    await page.keyboard.press("Enter");
    await expect(burger).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("link", { name: "My Ensembles" })).toBeVisible();
  });

  test("events can be answered and opened without scrolling sideways", async ({ page }) => {
    await page.goto(`${ENSEMBLE}/events`);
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
});

/**
 * E2E tests for ensemble management flows.
 */
import { test, expect } from "@playwright/test";

test("admin can see the site admin panel", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL("/admin");
  await expect(page.locator("h1").first()).toContainText(/admin/i);
});

test("admin can view their ensembles list", async ({ page }) => {
  await page.goto("/ensembles");
  await expect(page).toHaveURL("/ensembles");
  await expect(page.locator("body")).toContainText("Chamber Orchestra");
});

test("admin can navigate to ensemble detail page", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  await expect(page.locator("h1, h2").first()).toBeVisible();
});

test("admin can access ensemble edit page", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  // Navigate directly via URL rather than clicking the navbar dropdown (which requires hover)
  const ensembleUrl = page.url();
  await page.goto(ensembleUrl + "/edit");
  await expect(page).toHaveURL(/\/edit/);
  await expect(page.locator("h1, h2").first()).toBeVisible();
});

test("user can create a new ensemble and is redirected to it", async ({ page }) => {
  await page.goto("/ensembles/new");
  await expect(page).toHaveURL("/ensembles/new");
  await page.fill('input[name="name"]', "My Test Ensemble");
  await page.fill('textarea[name="description"]', "A test ensemble created via e2e");
  await page.click('main button[type="submit"]');
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  await expect(page).not.toHaveURL("/ensembles/new");
});

test("custom link added on edit page appears in sidebar on ensemble homepage", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  const ensembleUrl = page.url();

  await page.goto(ensembleUrl + "/edit");
  await expect(page).toHaveURL(/\/edit/);

  const linkLabel = `Sheet Music ${Date.now()}`;
  await page.fill('input[name="label"]', linkLabel);
  await page.fill('input[name="url"]', "https://example.com/sheets");
  await page.locator('button[type="submit"][form="add-link-form"]').click();
  await expect(page.locator(`input[value*="${linkLabel}"]`).first()).toBeVisible();

  await page.goto(ensembleUrl);
  await expect(page.locator("body")).toContainText(linkLabel);
});

// The links and tasks used to be shown to members only if the ensemble also had a Discord link.
test("a member sees the ensemble's links when it has no Discord link", async ({ page }) => {
  const name = `Linked Choir ${Date.now()}`;
  await page.goto("/ensembles/new");
  await page.fill('main input[name="name"]', name);
  await page.click('main button[type="submit"]');
  await expect(page.locator("h1.title")).toHaveText(name);
  const ensembleUrl = page.url();

  await page.goto(ensembleUrl + "/edit");
  await page.fill('input[name="label"]', "Choir website");
  await page.fill('input[name="url"]', "https://example.com/choir");
  await page.locator('button[type="submit"][form="add-link-form"]').click();
  await expect(page.locator('input[value*="Choir website"]').first()).toBeVisible();

  await page.goto(ensembleUrl + "/members");
  await page.click("#add-member-btn");
  await page.fill('#addMemberForm input[name="email"]', "test@example.com");
  await page.locator('button[type="submit"][form="addMemberForm"]').click();
  await expect(page.locator(".notification.is-success")).toBeVisible();

  await page
    .locator("tr", { hasText: "test@example.com" })
    .getByRole("button", { name: "View as" })
    .click();
  await expect(page.locator("h1.title")).toHaveText(name);
  await expect(page.locator(".admin-tool-btn")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Choir website" })).toBeVisible();
  await page.request.post("/view-as/exit");
});

test("invite join page loads", async ({ page }) => {
  // The join page is public — test it loads without error
  const response = await page.goto("/invite/join");
  expect(response?.status()).toBeLessThan(500);
  await expect(page.locator("body")).not.toContainText("Internal Server Error");
});

test("an unanswerable dashboard request says so", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  await page.getByRole("button", { name: "Generate Code" }).click();
  await expect(page.locator(".notification.is-success")).toContainText("Invite code created");

  const form = page.locator('form[action*="ensembles.deleteInvite"]').last();
  await form.locator('input[name="inviteId"]').evaluate((el: HTMLInputElement) => (el.value = "x"));
  page.once("dialog", (dialog) => dialog.accept());
  await form.locator("button").click();
  await expect(page.locator(".notification.is-danger")).toContainText("couldn't be found");
});

test("deleting an invite asks first", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  await page.getByRole("button", { name: "Generate Code" }).click();
  await expect(page.locator(".notification.is-success")).toContainText("Invite code created");

  // Other tests add and remove invites at the same time, so follow one invite by its ID.
  const forms = page.locator('form[action*="ensembles.deleteInvite"]');
  const id = await forms.last().locator('input[name="inviteId"]').inputValue();
  const invite = page.locator(`input[name="inviteId"][value="${id}"]`);
  const remove = forms.filter({ has: invite }).getByRole("button", { name: "Delete" });

  let message = "";
  page.once("dialog", (dialog) => {
    message = dialog.message();
    return dialog.dismiss();
  });
  await remove.click();
  expect(message).toContain("stop working");
  await page.reload();
  await expect(invite).toHaveCount(1);

  page.once("dialog", (dialog) => dialog.accept());
  await remove.click();
  await expect(invite).toHaveCount(0);
});

test("adding a new person without a name keeps the rest of the form", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra/members");
  const email = `e2e-nameless-${Date.now()}@example.com`;
  await page.click("#add-member-btn");
  await page.fill('#addMemberForm input[name="email"]', email);
  await page.selectOption('#addMemberForm select[name="role"]', "admin");
  await page.locator('button[type="submit"][form="addMemberForm"]').click();

  await expect(page.locator("#add-member-modal .notification.is-danger")).toBeVisible();
  await expect(page.locator('#addMemberForm input[name="email"]')).toHaveValue(email);
  await expect(page.locator('#addMemberForm select[name="role"]')).toHaveValue("admin");
});

test("the navbar menus open from the keyboard", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra");
  const navbar = page.getByRole("navigation", { name: "main navigation" });

  const settings = navbar.getByRole("link", { name: "Settings" });
  await expect(settings).toBeHidden();
  await navbar.getByRole("button", { name: "Chamber Orchestra" }).focus();
  await page.keyboard.press("Tab");
  await expect(navbar.getByRole("link", { name: "Dashboard" })).toBeFocused();
  await expect(settings).toBeVisible();

  // The person's own menu is the last thing in the navbar.
  await navbar.locator(".navbar-end .navbar-link").focus();
  await expect(settings).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(navbar.getByRole("link", { name: "Profile" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(navbar.getByRole("button", { name: "Logout" })).toBeFocused();
});

test("an invite link can be copied", async ({ page }) => {
  await page.goto("/ensembles/chamber-orchestra");
  const link = page.getByLabel("Invite link", { exact: true }).first();
  const url = await link.inputValue();
  expect(url).toContain("/invite/join?code=");

  // Stands in for the clipboard, which tests can't read in every browser.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.copied = text;
    };
  });
  const copy = page.getByRole("button", { name: "Copy invite link" }).first();
  await copy.click();
  await expect(copy).toHaveText("Copied", { useInnerText: true });
  await expect(page.locator("body")).toHaveAttribute("data-copied", url);
  await expect(copy).toHaveText("Copy", { useInnerText: true });
});

test("creating an ensemble keeps what was typed when it is rejected", async ({ page }) => {
  await page.goto("/ensembles/new");
  await page.fill("main input[name='name']", "   ");
  await page.fill("main textarea[name='description']", "Meets on Tuesdays");
  await page.click("main button[type='submit']");

  await expect(page.locator("main .notification")).toContainText("Ensemble name is required.");
  await expect(page.locator("main textarea[name='description']")).toHaveValue("Meets on Tuesdays");
});

test("an ensemble's settings keep what was typed when a slug is refused", async ({ page }) => {
  await page.goto(`/ensembles/chamber-orchestra/edit`);
  const form = page.locator("#ensembleForm");
  await form.locator("input[name='slug']").fill("!!!");
  await form.locator("textarea[name='description']").fill("Not saved yet");
  await page.getByRole("button", { name: "Save Changes" }).click();

  await expect(page.locator("main .notification")).toContainText("Invalid slug");
  await expect(form.locator("input[name='slug']")).toHaveValue("!!!");
  await expect(form.locator("textarea[name='description']")).toHaveValue("Not saved yet");
});

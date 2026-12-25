/**
 * E2E tests for the edit and delete dialogs on the ensemble's list pages. One dialog serves every
 * row, filled in from the row's button.
 * Uses the admin user's auth state (chromium-admin project).
 */
import { test, expect } from "@playwright/test";

const lists = [
  {
    page: "announcements",
    create: "New Announcement",
    title: "title",
    fields: { content: "Bring a pencil.\n\nAnd <b>water</b>." },
  },
  {
    page: "tasks",
    create: "Create Task",
    title: "title",
    fields: { description: "Before the first rehearsal", sortOrder: "7" },
  },
  {
    page: "groups",
    create: "Create Group",
    title: "name",
    fields: { description: "Sings the quiet bits", color: "warning" },
  },
  {
    page: "seasons",
    create: "Create Season",
    title: "name",
    fields: { startDate: "2031-09-01", endDate: "2032-05-31" },
  },
  {
    page: "equipment",
    create: "Add Equipment",
    title: "name",
    fields: {
      quantity: "3",
      location: "Van",
      condition: "needs_repair",
      notes: "Frayed.\nStill works.",
    },
  },
];

for (const { page: path, create, title, fields } of lists) {
  test(`${path} can be edited and deleted, and a rejected edit keeps what was typed`, async ({
    page,
  }) => {
    await page.goto(`/ensembles/chamber-orchestra/${path}`);
    const name = `Dialog ${path} ${Date.now()}`;
    const row = page.locator("tr", { hasText: name });
    const success = page.locator("main .notification.is-success");
    const field = (form: string, field: string) => page.locator(`#${form} [name="${field}"]`);
    const submit = (form: string) => page.locator(`button[type="submit"][form="${form}"]`).click();

    await page.getByRole("button", { name: create }).first().click();
    await field("createForm", title).fill(name);
    for (const [key, value] of Object.entries(fields)) {
      const input = field("createForm", key);
      if (key === "color" || key === "condition") await input.selectOption(value);
      else await input.fill(value);
    }
    await submit("createForm");
    await expect(success).toContainText(/created|added/);

    // The dialog has everything about the row. Only spaces is not a name.
    await row.getByRole("button", { name: `Edit ${name}` }).click();
    await expect(field("editForm", title)).toHaveValue(name);
    for (const [key, value] of Object.entries(fields)) {
      await expect(field("editForm", key)).toHaveValue(value);
    }
    await field("editForm", title).fill("   ");
    await submit("editForm");

    const modal = page.locator("#edit-modal");
    await expect(modal.locator(".notification.is-danger")).toContainText("is required");
    for (const [key, value] of Object.entries(fields)) {
      await expect(field("editForm", key)).toHaveValue(value);
    }
    await field("editForm", title).fill(`${name} II`);
    await submit("editForm");
    await expect(success).toContainText("updated");

    await row.getByRole("button", { name: `Delete ${name} II` }).click();
    await expect(page.locator("#delete-modal")).toContainText(`${name} II`);
    await submit("deleteForm");
    await expect(success).toContainText("deleted");
    await expect(row).toHaveCount(0);
  });
}

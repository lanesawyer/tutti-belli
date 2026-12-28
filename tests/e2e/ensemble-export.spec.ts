/**
 * E2E test for the full export on the Edit Ensemble page.
 * Uses the admin auth state (chromium-admin project) and the seeded "Chamber Orchestra".
 */
import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { readZip } from "../support/zip.ts";

test("an admin downloads everything in the ensemble as a zip", async ({ page }) => {
  await page.goto("/ensembles");
  await page.locator(".card").filter({ hasText: "Chamber Orchestra" }).locator("a").first().click();
  await expect(page).toHaveURL(/\/ensembles\/.+/);
  await page.goto(page.url() + "/edit");

  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/export/all")) requests.push(request.url());
  });
  const link = page.getByRole("link", { name: "Export Everything" });
  // Long enough on the link for the router to prefetch it, if it were allowed to.
  await link.hover();
  await page.waitForTimeout(500);
  expect(requests).toEqual([]);

  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toMatch(/-export-\d{4}-\d\d-\d\d\.zip$/);
  expect(await download.failure()).toBeNull();
  expect(requests).toHaveLength(1);

  const files = readZip(await readFile(await download.path()));
  expect(new TextDecoder().decode(files.get("members.csv"))).toContain("admin@example.com");
  expect([...files.keys()]).toEqual(expect.arrayContaining(["README.txt", "events.csv"]));
});

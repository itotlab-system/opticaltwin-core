import { test, expect } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Admin CAD import (backend/cad_import.py): only exists when the server runs
// with OT_ADMIN_PASSWORD set, so this skips otherwise. Run it with
//   OT_ADMIN_PASSWORD=e2e-admin npx playwright test cadimport
// against a server it starts itself (stop any running one first).
//
// It discards the upload instead of adding it: committing writes the part into
// cad/ and components/ of the checkout, which a test must not leave behind.
// The commit itself is covered by tests/test_cad_import.py.

import { loginIfNeeded, openProject } from "./helpers";

const PASSWORD = process.env.OT_ADMIN_PASSWORD ?? "";
const STEP = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), "../../cad/Iris/CP20D-Step.step",
);

let project = "";

// Each test converts a real STEP once or twice and draws it with software
// WebGL: well past the suite's default minute.
test.setTimeout(180_000);

test.beforeEach(async ({ page, baseURL }) => {
  const status = await (await page.request.get(`${baseURL}/api/admin/status`)).json();
  test.skip(!status.enabled || !PASSWORD, "server started without OT_ADMIN_PASSWORD");
  project = `e2e-cadimport-${Date.now()}`;
  await page.request.post(`${baseURL}/api/projects`, {
    data: { name: project, template: "blank" },
  });
  await page.goto("/");
  await loginIfNeeded(page);
  await openProject(page, project);
  await page.locator(".outliner").waitFor();
});

test.afterEach(async ({ page, baseURL }) => {
  if (project) {
    await page.request
      .post(`${baseURL}/api/projects/${project}/remove`)
      .catch(() => undefined);
  }
});

async function unlock(page: import("@playwright/test").Page) {
  const dialog = page.locator(".cad-import");
  await dialog.locator("input[type=password]").fill(PASSWORD);
  await dialog.getByRole("button", { name: /Unlock|ロック解除/ }).click();
}

test("an admin uploads a STEP, turns it, styles it, and discards it", async ({ page }) => {
  await page.locator(".browse-parts-btn:not(.build-assembly-btn)").click();
  await page.locator(".part-import").click();
  const dialog = page.locator(".cad-import");

  // First use in this browser: the admin password.
  await dialog.locator("input[type=password]").fill("wrong");
  await dialog.getByRole("button", { name: /Unlock|ロック解除/ }).click();
  await expect(dialog.locator(".cad-import-error")).toBeVisible();
  await unlock(page);

  await dialog.locator("input[type=file]").setInputFiles(STEP);
  // The name is taken from the file; this one is already in the catalogue.
  await expect(dialog.locator(".cad-name")).toHaveValue("CP20D-Step");
  await dialog.locator(".cad-import-form select").selectOption("Iris");
  await dialog.getByRole("button", { name: /Upload|アップロード/ }).click();
  await expect(dialog.locator(".cad-import-error")).toContainText("already exists");

  await dialog.locator(".cad-name").fill(`E2E-${Date.now()}`);
  await dialog.getByRole("button", { name: /Upload|アップロード/ }).click();
  await expect(dialog.locator(".cad-import-canvas")).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toHaveClass(/full/);

  // A placement change is shown at once but must be applied (converted
  // again) before the part can be added.
  const commit = dialog.getByRole("button", { name: /Add to catalogue|カタログに追加/ });
  await expect(commit).toBeEnabled({ timeout: 60_000 });
  await dialog.locator(".cad-turn").first().locator("button").last().click();
  await expect(commit).toBeDisabled();
  await dialog.getByRole("button", { name: /^(Apply|適用)$/ }).click();
  await expect(commit).toBeEnabled({ timeout: 60_000 });

  // "Set zero point": clicking the part moves it so that point is the origin.
  await dialog.getByRole("button", { name: /Set zero point|原点を指定/ }).click();
  const canvas = dialog.locator(".cad-import-canvas canvas");
  const box = (await canvas.boundingBox())!;
  // On the housing, left of the iris: the centre of the view is its hole.
  await page.mouse.click(box.x + box.width * 0.27, box.y + box.height * 0.55);
  const moveX = dialog.locator(".cad-move input").first();
  const moved = async () =>
    Promise.all([0, 1, 2].map((i) => dialog.locator(".cad-move input").nth(i).inputValue()));
  await expect.poll(async () => (await moved()).some((v) => Number(v) !== 0)).toBe(true);
  await expect(commit).toBeDisabled();
  await dialog.getByRole("button", { name: /^(Undo|元に戻す)$/ }).click();
  await expect(moveX).toHaveValue("0");
  await expect(commit).toBeEnabled();

  // Colour applies to every selected sub-part, previewed at once.
  await dialog.getByRole("button", { name: /Select parts|パーツを選択/ }).click();
  const rows = dialog.locator(".subpart");
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ["Shift"] });
  await expect(dialog.locator(".cad-target")).toContainText("2");
  await dialog.locator(".cad-swatch[title=red]").click();
  await expect(rows.nth(0).locator(".subpart-edited")).toBeVisible();
  await expect(rows.nth(1).locator(".subpart-edited")).toBeVisible();
  await expect(rows.nth(2).locator(".subpart-edited")).toHaveCount(0);
  await expect(commit).toBeEnabled();

  // A preset with nothing selected styles the whole part.
  await dialog.locator(".cad-target .link").click();
  await dialog.locator(".look-preset", { hasText: /Glass|ガラス/ }).click();
  await expect(dialog.locator(".cad-slider").first()).toContainText("0.30");

  await dialog.getByRole("button", { name: /Discard|破棄/ }).click();
  await expect(dialog).toBeHidden();
});

test("an admin opens a catalogue part to edit it, and discards", async ({ page }) => {
  await page.locator(".browse-parts-btn:not(.build-assembly-btn)").click();
  const browser = page.locator(".part-browser");
  await browser.locator(".part-search").fill("CP20D");
  const wrap = browser.locator(".part-tile-wrap", { has: page.locator('[title="Iris/CP20D-Step.usda"]') });
  await wrap.hover();
  await wrap.locator(".part-edit").click();

  const dialog = page.locator(".cad-import");
  if (await dialog.locator("input[type=password]").isVisible()) await unlock(page);
  await expect(dialog.locator(".cad-import-part")).toHaveText("Iris/CP20D-Step");
  await expect(dialog.locator(".cad-import-canvas")).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByRole("button", { name: /Save changes|変更を保存/ })).toBeEnabled();
  await dialog.getByRole("button", { name: /Discard|破棄/ }).click();
  await expect(dialog).toBeHidden();
});

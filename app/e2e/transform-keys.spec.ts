import { test, expect } from "@playwright/test";

// R / G switch the selected part's gizmo between rotate and move,
// but never while typing, and never with Ctrl (Ctrl+R is the browser's reload).

import { expandAllOutlinerTypes, loginIfNeeded, openProject } from "./helpers";

test("R picks the rotate gizmo and G the move gizmo", async ({ page, baseURL }) => {
  const project = `e2e-keys-${Date.now()}`;
  const api = baseURL!;

  try {
    await page.request.post(`${api}/api/projects`, {
      data: { name: project, template: "4f_default" },
    });
    await page.goto("/");
    await loginIfNeeded(page);
    await openProject(page, project);
    await expect(page.locator("canvas")).toBeVisible({ timeout: 30_000 });
    await expandAllOutlinerTypes(page);

    const toggle = page.locator(".transform-mode-toggle button");
    const move = toggle.nth(0);
    const rotate = toggle.nth(1);

    // Nothing selected: the keys do nothing, as the buttons are disabled.
    await page.keyboard.press("r");
    await expect(move).toHaveAttribute("aria-pressed", "true");

    await page.locator(".outliner .node").first().click();
    await page.keyboard.press("r");
    await expect(rotate).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("g");
    await expect(move).toHaveAttribute("aria-pressed", "true");

    // Typing an R into a text box is not a shortcut.
    await page.evaluate(() => {
      const input = document.createElement("input");
      input.id = "e2e-probe";
      document.body.appendChild(input);
      input.focus();
    });
    await page.keyboard.press("r");
    await expect(move).toHaveAttribute("aria-pressed", "true");

    await expect(rotate).toHaveAttribute("title", /\(R\)/);
    await expect(move).toHaveAttribute("title", /\(G\)/);
  } finally {
    await page.request.post(`${api}/api/projects/${project}/remove`)
      .catch(() => undefined);
  }
});

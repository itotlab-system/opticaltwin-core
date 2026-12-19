import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

// Renaming a project from its gallery card. The name edits in place and may
// be Japanese: it is a display title, so the project's folder (its URL) stays.

import { cardAction, loginIfNeeded, openProject } from "./helpers";

/** The card whose name is exactly `name`.
 *
 * Matched on `.card-name` rather than the card's text so a name that is a
 * prefix of another one ("bench" vs "bench_copy") can't match two cards. Note
 * a card being renamed has no `.card-name` at all — its name lives in an input
 * value, which no text locator sees.
 */
function cardNamed(page: Page, name: string) {
  return page.locator(".card").filter({
    has: page.locator(".card-name", { hasText: new RegExp(`^${name}$`) }),
  });
}

test("the card menu renames a project in place, in Japanese",
  async ({ page, baseURL }) => {
    const project = `e2e-rename-${Date.now()}`;
    const renamed = `実験ベンチ ${Date.now()}`;
    const api = baseURL!;

    try {
      await page.request.post(`${api}/api/projects`, {
        data: { name: project, template: "4f_default" },
      });

      await page.goto("/");
      await loginIfNeeded(page);

      const card = cardNamed(page, project);
      await expect(card).toBeVisible();
      const boardBefore = await card.locator(".card-board").innerText();

      await cardAction(page, project, "Rename");
      const field = page.locator(".card-rename");
      await expect(field).toBeFocused();
      await field.fill(renamed);
      await field.press("Enter");

      await expect(cardNamed(page, renamed)).toBeVisible();
      await expect(cardNamed(page, project)).toHaveCount(0);
      expect(await cardNamed(page, renamed).locator(".card-board").innerText())
        .toBe(boardBefore);

      // Only the title changed: the project still lives at its old address.
      const same = await (await page.request.get(
        `${api}/api/projects/${project}`)).json();
      expect(same.components.length).toBeGreaterThan(0);

      // The renamed card still opens, and the toolbar shows the new name.
      await openProject(page, renamed);
      await expect(page.locator("canvas")).toBeVisible();
      await expect(page.locator(".proj-name")).toHaveText(renamed);
    } finally {
      await page.request.post(`${api}/api/projects/${project}/remove`)
        .catch(() => undefined);
    }
  });

test("a project can be created with a Japanese name", async ({ page, baseURL }) => {
  const title = `実験ベンチ ${Date.now()}`;
  const api = baseURL!;
  let folder = "";

  try {
    const r = await page.request.post(`${api}/api/projects`, {
      data: { name: title, template: "blank" },
    });
    expect(r.ok()).toBe(true);
    folder = (await r.json()).name;
    expect(folder).toMatch(/^[A-Za-z0-9_-]+$/);

    await page.goto("/");
    await loginIfNeeded(page);
    await expect(cardNamed(page, title)).toBeVisible();
  } finally {
    if (folder) {
      await page.request.post(`${api}/api/projects/${folder}/remove`)
        .catch(() => undefined);
    }
  }
});

test("Escape leaves the name alone", async ({ page, baseURL }) => {
  const project = `e2e-rename-esc-${Date.now()}`;
  const api = baseURL!;

  try {
    await page.request.post(`${api}/api/projects`, {
      data: { name: project, template: "blank" },
    });

    await page.goto("/");
    await loginIfNeeded(page);

    await cardAction(page, project, "Rename");
    const field = page.locator(".card-rename");
    await field.fill("e2e-discard-me");
    await field.press("Escape");

    await expect(cardNamed(page, project)).toHaveCount(1);
    await expect(cardNamed(page, "e2e-discard-me")).toHaveCount(0);
  } finally {
    await page.request.post(`${api}/api/projects/${project}/remove`)
      .catch(() => undefined);
  }
});

test("a name already taken is refused and the project keeps its own",
  async ({ page, baseURL }) => {
    const project = `e2e-clash-a-${Date.now()}`;
    const taken = `e2e-clash-b-${Date.now()}`;
    const api = baseURL!;

    try {
      for (const name of [project, taken]) {
        await page.request.post(`${api}/api/projects`, {
          data: { name, template: "blank" },
        });
      }

      await page.goto("/");
      await loginIfNeeded(page);

      await cardAction(page, project, "Rename");
      const field = page.locator(".card-rename");
      await field.fill(taken);
      await field.press("Enter");

      await expect(page.locator(".err")).toBeVisible();
      await expect(cardNamed(page, project)).toHaveCount(1);
      await expect(cardNamed(page, taken)).toHaveCount(1);
    } finally {
      for (const name of [project, taken]) {
        await page.request.post(`${api}/api/projects/${name}/remove`)
          .catch(() => undefined);
      }
    }
  });

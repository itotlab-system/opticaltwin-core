/**
 * Filing projects in the gallery: folders and the archive.
 *
 * A folder is a label the project carries, not a directory — it exists because
 * some project is in it, and its tab disappears when the last one leaves. The
 * archive is the same mechanism used to take a finished setup off the board
 * without deleting anyone's work.
 *
 * These run against the real projects/ directory, so each test makes its own
 * throwaway project and removes it again in a finally.
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { cardAction, loginIfNeeded } from "./helpers";

function cardNamed(page: Page, name: string) {
  return page.locator(".card").filter({
    has: page.locator(".card-name", { hasText: new RegExp(`^${name}$`) }),
  });
}

/** Start from "All projects" — the view is remembered across page loads. */
async function clearTab(page: Page) {
  await page.addInitScript(() => localStorage.setItem("ot.galleryView", "all"));
}

/** A folder's entry in the gallery sidebar (its name, then its count). */
function folderNav(page: Page, folder: string) {
  return page.getByRole("navigation").getByRole("button", { name: folder });
}

test("a project moves into a new folder, and the folder gets a sidebar entry", async ({
  page, baseURL,
}) => {
  const project = `e2e-folder-${Date.now()}`;
  const folder = `2027年度 ${Date.now()}`;
  const api = baseURL!;

  try {
    await page.request.post(`${api}/api/projects`, {
      data: { name: project, template: "blank" },
    });
    await clearTab(page);
    await page.goto("/");
    await loginIfNeeded(page);
    await expect(cardNamed(page, project)).toBeVisible();

    await cardAction(page, project, "Move to folder…");
    await page.locator(".folder-new input").fill(folder);
    await page.locator(".folder-new .primary").click();

    // The folder appears in the sidebar, and the card says where it lives.
    const nav = folderNav(page, folder);
    await expect(nav).toBeVisible();
    await expect(cardNamed(page, project).locator(".card-folder")).toHaveText(folder);

    // The folder's own view shows it, titled with the folder's name.
    await nav.click();
    await expect(page.getByTestId("view-title")).toHaveText(folder);
    await expect(cardNamed(page, project)).toBeVisible();
    await page.getByTestId("nav-all").click();
    await expect(cardNamed(page, project)).toBeVisible();
  } finally {
    await page.request.post(`${api}/api/projects/${project}/remove`);
  }
});

test("the folder survives a reload, and emptying it takes its entry away", async ({
  page, baseURL,
}) => {
  const project = `e2e-folder2-${Date.now()}`;
  const folder = `卒論 ${Date.now()}`;
  const api = baseURL!;

  try {
    await page.request.post(`${api}/api/projects`, {
      data: { name: project, template: "blank" },
    });
    await page.request.post(`${api}/api/projects/${project}/meta`, {
      data: { folder },
    });
    await clearTab(page);
    await page.goto("/");
    await loginIfNeeded(page);
    // Filing lives in projects/<n>/project.json, so it is there on a cold load.
    await expect(folderNav(page, folder)).toBeVisible();

    await cardAction(page, project, "Move to folder…");
    await page.locator(".folder-opt", { hasText: "No folder" }).click();
    await expect(folderNav(page, folder)).toHaveCount(0);
    await expect(cardNamed(page, project)).toBeVisible();
  } finally {
    await page.request.post(`${api}/api/projects/${project}/remove`);
  }
});

test("archiving moves a project to the Archive view, and restoring brings it back", async ({
  page, baseURL,
}) => {
  const project = `e2e-archive-${Date.now()}`;
  const api = baseURL!;

  try {
    await page.request.post(`${api}/api/projects`, {
      data: { name: project, template: "blank" },
    });
    await clearTab(page);
    await page.goto("/");
    await loginIfNeeded(page);
    await expect(cardNamed(page, project)).toBeVisible();

    await cardAction(page, project, "Archive");
    // Off the board: gone from All, and waiting in the Archive view.
    await expect(cardNamed(page, project)).toHaveCount(0);
    await page.getByTestId("nav-archive").click();
    await expect(cardNamed(page, project)).toBeVisible();

    // Nothing was deleted — it comes back exactly as it was.
    await cardAction(page, project, "Restore from archive");
    await page.getByTestId("nav-all").click();
    await expect(cardNamed(page, project)).toBeVisible();
  } finally {
    await page.request.post(`${api}/api/projects/${project}/remove`);
  }
});

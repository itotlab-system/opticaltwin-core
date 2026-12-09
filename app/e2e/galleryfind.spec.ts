/**
 * Finding a project in a gallery that has outgrown scanning:
 * the sidebar's Home view (pins + recently opened), search, sort and pins.
 *
 * Pins, recents and the sort are this browser's own (localStorage), like the
 * editor name: they say what *I* reach for, not what the lab should see.
 * These run against the real projects/ directory, so each test makes its own
 * throwaway projects and removes them again in a finally.
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { loginIfNeeded } from "./helpers";

function cardNamed(page: Page, name: string) {
  return page.locator(".card").filter({
    has: page.locator(".card-name", { hasText: new RegExp(`^${name}$`) }),
  });
}

async function freshGallery(page: Page, editor = "e2e") {
  // Once per test, not on every load: the reload below checks what survived.
  await page.addInitScript((name) => {
    if (sessionStorage.getItem("e2e.fresh")) return;
    sessionStorage.setItem("e2e.fresh", "1");
    for (const k of ["ot.galleryView", "ot.galleryPins", "ot.galleryRecent", "ot.gallerySort"]) {
      localStorage.removeItem(k);
    }
    localStorage.setItem("ot.editorName", name);
  }, editor);
  await page.goto("/");
  await loginIfNeeded(page);
}

test("search narrows the gallery as you type, and / focuses it", async ({ page, baseURL }) => {
  const stamp = Date.now();
  const hit = `e2e-find-zebra-${stamp}`;
  const miss = `e2e-find-other-${stamp}`;
  const api = baseURL!;
  try {
    for (const name of [hit, miss]) {
      await page.request.post(`${api}/api/projects`, { data: { name, template: "blank" } });
    }
    await freshGallery(page);
    await expect(cardNamed(page, miss)).toBeVisible();

    await page.keyboard.press("/");
    const search = page.getByTestId("gallery-search");
    await expect(search).toBeFocused();
    await search.fill(`zebra-${stamp}`);
    await expect(cardNamed(page, hit)).toBeVisible();
    await expect(cardNamed(page, miss)).toHaveCount(0);

    // Nothing matches: say so rather than show a blank page.
    await search.fill(`no-such-bench-${stamp}`);
    await expect(page.getByTestId("gallery-no-match")).toBeVisible();

    // Escape clears the search and every card comes back.
    await search.press("Escape");
    await expect(cardNamed(page, miss)).toBeVisible();
  } finally {
    for (const name of [hit, miss]) await page.request.post(`${api}/api/projects/${name}/remove`);
  }
});

test("a pinned bench sorts first and stays pinned after a reload", async ({ page, baseURL }) => {
  const stamp = Date.now();
  // "aaa" sorts first by name, so pinning "zzz" is what moves it ahead.
  const first = `e2e-pin-aaa-${stamp}`;
  const pinned = `e2e-pin-zzz-${stamp}`;
  const api = baseURL!;
  try {
    for (const name of [first, pinned]) {
      await page.request.post(`${api}/api/projects`, { data: { name, template: "blank" } });
    }
    await freshGallery(page);
    const search = page.getByTestId("gallery-search");
    await search.fill(`e2e-pin-`);
    await page.getByTestId("gallery-sort").selectOption("name");

    const names = page.locator(".card .card-name");
    await expect(names.first()).toHaveText(first);
    await cardNamed(page, pinned).getByTestId("card-pin").click();
    await expect(names.first()).toHaveText(pinned);

    // Pins and the sort are this browser's, and outlive a reload.
    await page.reload();
    await expect(page.getByTestId("gallery-sort")).toHaveValue("name");
    await page.getByTestId("gallery-search").fill(`e2e-pin-`);
    await expect(names.first()).toHaveText(pinned);
  } finally {
    for (const name of [first, pinned]) await page.request.post(`${api}/api/projects/${name}/remove`);
  }
});

test("Home shows pinned and recently opened benches, and they open from it", async ({
  page, baseURL,
}) => {
  const stamp = Date.now();
  const opened = `e2e-recent-${stamp}`;
  const pinned = `e2e-home-pin-${stamp}`;
  const api = baseURL!;
  try {
    for (const name of [opened, pinned]) {
      await page.request.post(`${api}/api/projects`, { data: { name, template: "blank" } });
    }
    // A fresh browser has nothing for Home yet, so it lands on All.
    await freshGallery(page);
    await expect(page.getByTestId("nav-all")).toHaveAttribute("aria-current", "page");

    await cardNamed(page, pinned).getByTestId("card-pin").click();
    await cardNamed(page, opened).click();
    await page.getByRole("button", { name: /Projects/ }).first().click();

    await page.getByTestId("nav-home").click();
    const pins = page.getByTestId("gallery-pinned");
    const recent = page.getByTestId("gallery-recent");
    await expect(cardNamed(page, pinned)).toBeVisible();
    await expect(pins.locator(".card-name", { hasText: pinned })).toBeVisible();
    await expect(recent.locator(".card-name", { hasText: opened })).toBeVisible();

    // Home is remembered: the next visit starts there.
    await page.reload();
    await expect(page.getByTestId("nav-home")).toHaveAttribute("aria-current", "page");
    await cardNamed(page, opened).click();
    await expect(page.getByRole("button", { name: /Projects/ }).first()).toBeVisible();
  } finally {
    for (const name of [opened, pinned]) await page.request.post(`${api}/api/projects/${name}/remove`);
  }
});

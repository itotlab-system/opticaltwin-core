import { test, expect } from "@playwright/test";

// Presence: a bench open in two browsers tells each about the other, and an
// edit from the other one offers a reload instead of leaving a stale bench.

import { loginIfNeeded, openProject } from "./helpers";

test("two browsers on one bench see each other, and the other's edit offers a reload",
  async ({ browser, baseURL, request }) => {
    test.setTimeout(120_000);
    const project = `e2e-presence-${Date.now()}`;
    const api = baseURL!;
    const yamada = await browser.newContext();
    const smith = await browser.newContext();
    const a = await yamada.newPage();
    const b = await smith.newPage();

    try {
      await a.request.post(`${api}/api/projects`, {
        // Blank: two CAD benches rendering at once crash headless Chromium.
        data: { name: project, template: "blank" },
      });

      await a.goto("/");
      await a.evaluate(() => localStorage.setItem("ot.editorName", "山田"));
      await a.reload();
      await loginIfNeeded(a);
      await openProject(a, project);
      await expect(a.locator("canvas")).toBeVisible();

      await b.goto("/");
      await b.evaluate(() => localStorage.setItem("ot.editorName", "Smith"));
      await b.reload();
      await loginIfNeeded(b);
      await openProject(b, project);
      await expect(b.locator("canvas")).toBeVisible();

      // B's first heartbeat already finds A.
      const bannerB = b.getByTestId("presence-banner");
      await expect(bannerB).toContainText("山田", { timeout: 15_000 });
      // A learns about B on its next heartbeat (every 10 s).
      await expect(a.getByTestId("presence-banner")).toContainText("Smith",
        { timeout: 15_000 });

      // An edit from A's side of the room: B is offered a reload.
      const bench = await (await a.request.get(`${api}/api/projects/${project}`)).json();
      const asset = Object.keys(bench.libraryPreviews ?? {})[0];
      await a.request.post(`${api}/api/projects/${project}/add`, {
        data: { asset, x: 0, y: 0 },
        headers: { "X-OT-Client": "another-tab", "X-OT-Editor": encodeURIComponent("山田") },
      });
      const reload = bannerB.getByRole("button");
      await expect(reload).toBeVisible({ timeout: 15_000 });
      await expect(bannerB).toContainText("山田");

      // Reloading clears the prompt and goes back to "also open".
      await reload.click();
      // The reload rebuilds the whole bench payload, CAD meshes included.
      await expect(reload).toHaveCount(0, { timeout: 30_000 });
      await expect(bannerB).toContainText("山田");

      // A closes the tab: B's banner goes away on its next heartbeat.
      await a.close();
      await expect(bannerB).toHaveCount(0, { timeout: 15_000 });
    } finally {
      // Not through a page: a crashed page must not leave the project behind.
      await request.post(`${api}/api/projects/${project}/remove`).catch(() => undefined);
      await yamada.close().catch(() => undefined);
      await smith.close().catch(() => undefined);
    }
  });

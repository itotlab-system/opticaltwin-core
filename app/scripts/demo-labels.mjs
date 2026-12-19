// Records the Japanese how-to video "論文用の図にラベルを付ける".
//
//   node scripts/demo-labels.mjs [outDir]       # server must be running (BASE, default :8000)
//   python scripts/demo-assemble.py [outDir]    # frames -> demo-labels.mp4 + .srt
//
// It drives the real app on a throwaway copy of the 4f template, with the UI
// in Japanese, and captures frames through the browser's screencast rather
// than Playwright's video recorder: the recorder's low bitrate smears the
// small label text this video is about. Each scene logs when it starts and
// ends, so the assembler can squeeze the slow parts (software rendering takes
// seconds per click) into the scene's planned length. Captions, the pointer
// and the click rings are drawn in the page, so they are in the frames.
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE ?? "http://localhost:8000";
const OUT = path.resolve(process.argv[2] ?? "demo-out");
const TITLE = "4f ベンチ（ラベル動画）";

// [caption, seconds in the finished video]
const SCENES = [
  ["OpticalTwin：論文用の図にラベルを付ける", 3],
  ["ベンチを開き、図にしたい向きにカメラを合わせます", 6],
  ["右のパネルで［ラベル］タブを開きます", 4],
  ["ビームの順に L1, L2, BS… と略号が付きます", 7],
  ["ラベルはドラッグで自由に配置できます", 8],
  ["文字は右の［文字］欄で書き換えられます", 7],
  ["サイズ・引き出し線・色を選べます", 8],
  ["ボタン一つで全ラベルのスタイルを揃えます", 5],
  ["［図］タブ →［図を書き出す］で PDF・SVG・PNG に", 8],
];

// Drawn into the page: caption bar, a pointer (headless Chrome draws none),
// click rings, and the full-screen title card.
function overlay() {
  const css = document.createElement("style");
  css.textContent = `
    #demo-caption { position: fixed; left: 50%; bottom: 36px; transform: translateX(-50%);
      z-index: 2147483647; pointer-events: none; max-width: 80vw;
      background: rgba(16,18,22,.86); color: #fff; border-radius: 12px;
      padding: 16px 30px; font: 600 32px/1.4 "Meiryo UI", "IPAGothic", sans-serif;
      display: none; }
    #demo-caption b { color: #7fb0ff; margin-right: 14px; }
    #demo-cursor { position: fixed; left: 0; top: 0; width: 26px; height: 26px;
      z-index: 2147483647; pointer-events: none; transition: transform .45s ease;
      background: no-repeat url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='26' height='26'><path d='M3 2 L3 21 L8 16 L12 24 L15 22.5 L11 15 L18 15 Z' fill='white' stroke='black' stroke-width='1.5'/></svg>"); }
    .demo-ring { position: fixed; width: 56px; height: 56px; margin: -28px 0 0 -28px;
      border: 4px solid #ffb020; border-radius: 50%; z-index: 2147483646;
      pointer-events: none; animation: demo-ring .9s ease-out forwards; }
    @keyframes demo-ring { from { transform: scale(.3); opacity: 1 } to { transform: scale(1.3); opacity: 0 } }
    #demo-title { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
      background: #10141b; color: #fff; display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 22px;
      font: 700 64px/1.3 "Meiryo UI", "IPAGothic", sans-serif; }
    #demo-title small { font-size: 30px; font-weight: 500; color: #9fb3cc; }`;
  document.head.append(css);
  const caption = Object.assign(document.createElement("div"), { id: "demo-caption" });
  const cursor = Object.assign(document.createElement("div"), { id: "demo-cursor" });
  document.body.append(caption, cursor);
  window.__demo = {
    caption(n, text) {
      caption.innerHTML = n ? `<b>${n}</b>${text}` : text;
      caption.style.display = text ? "block" : "none";
    },
    cursor(x, y) { cursor.style.transform = `translate(${x}px, ${y}px)`; },
    ring(x, y) {
      const ring = Object.assign(document.createElement("div"), { className: "demo-ring" });
      ring.style.left = `${x}px`; ring.style.top = `${y}px`;
      document.body.append(ring);
      setTimeout(() => ring.remove(), 1000);
    },
    title(text, sub) {
      document.getElementById("demo-title")?.remove();
      if (!text) return;
      const card = Object.assign(document.createElement("div"), { id: "demo-title" });
      card.innerHTML = `<div>${text}</div><small>${sub}</small>`;
      document.body.append(card);
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, "frames"), { recursive: true });

  const browser = await chromium.launch({
    args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
  });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    locale: "ja-JP",
    acceptDownloads: true,
  });
  await context.addInitScript(() => {
    localStorage.setItem("ot.lang", "ja");
    localStorage.setItem("ot.editorName", "デモ");
    localStorage.setItem("ot.viewportBg", "light");
  });
  const page = await context.newPage();

  const created = await (await page.request.post(`${BASE}/api/projects`, {
    data: { name: TITLE, template: "4f_default" },
  })).json();
  const project = created.name;
  if (!project) throw new Error(`could not create the demo bench: ${JSON.stringify(created)}`);

  const frames = [];
  const scenes = [];
  try {
    await page.goto(BASE);
    await page.evaluate(overlay);

    // --- screencast: every frame the page paints, with its timestamp ---
    const cdp = await context.newCDPSession(page);
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      const file = `f${String(frames.length).padStart(6, "0")}.jpg`;
      fs.writeFileSync(path.join(OUT, "frames", file), Buffer.from(data, "base64"));
      frames.push({ file, t: metadata.timestamp });
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });

    const demo = (fn, ...args) => page.evaluate(([f, a]) => window.__demo[f](...a), [fn, args]);
    const now = () => Date.now() / 1000;
    async function scene(i, body) {
      const [caption, seconds] = SCENES[i];
      await demo("caption", i ? `${i}` : "", i ? caption : "");
      await sleep(400);
      const start = now();
      await body();
      await sleep(600);
      scenes.push({ caption, seconds, start, end: now() });
    }
    async function point(x, y) {
      await demo("cursor", x, y);
      await page.mouse.move(x, y, { steps: 6 });
      await sleep(500);
    }
    async function click(locator) {
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await point(x, y);
      await demo("ring", x, y);
      await page.mouse.click(x, y);
      await sleep(400);
    }
    async function drag(from, to) {
      await point(from.x, from.y);
      await demo("ring", from.x, from.y);
      await page.mouse.down();
      await demo("cursor", to.x, to.y);
      await page.mouse.move(to.x, to.y, { steps: 14 });
      await page.mouse.up();
      await sleep(400);
    }
    const label = (text) => page.locator(".callout-item", {
      has: page.locator("text", { hasText: new RegExp(`^${text}$`) }),
    }).locator(".callout-hit");

    await demo("title", SCENES[0][0], "OpticalTwin の使い方");
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });

    // 0. Title card, while the bench loads behind it.
    await scene(0, async () => { await sleep(1500); });
    await page.locator(".card", { hasText: TITLE }).first().click();
    await page.locator("canvas").waitFor();
    await page.locator(".outliner .node").first().waitFor();
    await sleep(12000);                       // let every CAD part finish drawing
    await demo("title", "");
    await sleep(1500);

    // 1. Open the bench and turn the camera.
    await scene(1, async () => {
      await sleep(800);
      await drag({ x: 900, y: 300 }, { x: 1010, y: 340 });
      await sleep(2000);
      // Back off a little so the whole bench, BS and SLM included, is in view.
      await page.mouse.wheel(0, 260);
      await sleep(3000);
    });

    // 2. The Label tab.
    await scene(2, async () => {
      await click(page.getByTestId("inspector-tab-label"));
      await sleep(1500);
    });

    // 3. Label every optic at once.
    await scene(3, async () => {
      await click(page.getByTestId("label-all"));
      await page.locator(".callout-item").nth(1).waitFor();
      await sleep(4000);
    });

    // 4. Drag a few labels into clear space.
    await scene(4, async () => {
      for (const [text, dx, dy] of [["L1", -40, -30], ["BS", 30, -40], ["CAM", 40, -30]]) {
        const hit = label(text);
        if (!(await hit.count())) continue;
        const box = await hit.first().boundingBox();
        if (!box) continue;
        const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await drag(from, { x: from.x + dx, y: from.y + dy });
        await sleep(1500);
      }
    });

    // 5. Retype one label in the Label tab.
    await scene(5, async () => {
      await click(label("L1").first());
      await sleep(1200);
      const field = page.getByTestId("label-text");
      await click(field);
      await field.press("Control+A");
      await field.pressSequentially("コリメートレンズ", { delay: 120 });
      await field.press("Enter");
      await sleep(2500);
    });

    // 6. Size, leader line, colour.
    await scene(6, async () => {
      const size = page.locator("#label-size");
      await click(size);
      await size.fill("20");
      await sleep(1500);
      await click(page.getByTestId("label-leader"));
      await sleep(1500);
      await click(page.getByRole("button", { name: "線: 青" }));
      await sleep(2000);
    });

    // 7. Apply that style to every label.
    await scene(7, async () => {
      await click(page.getByTestId("label-apply-all"));
      await sleep(3500);
    });

    // 8. Figure tab -> export a PDF on a white background.
    await scene(8, async () => {
      await click(page.getByTestId("inspector-tab-figure"));
      await sleep(1000);
      await click(page.locator(".inspector").getByRole("button", { name: "図を書き出す" }));
      const rows = page.locator(".figure-export-row select");
      await rows.first().selectOption("pdf");
      await sleep(800);
      await rows.nth(2).selectOption("white");
      await sleep(800);
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 120_000 }),
        click(page.locator(".figure-export-actions .primary")),
      ]);
      await download.saveAs(path.join(OUT, "figure.pdf"));
      await sleep(2000);
    });

    await cdp.send("Page.stopScreencast");
  } finally {
    fs.writeFileSync(path.join(OUT, "timeline.json"), JSON.stringify({ frames, scenes }, null, 1));
    await page.request.post(`${BASE}/api/projects/${project}/remove`).catch(() => {});
    await browser.close();
  }
  console.log(`${frames.length} frames, ${scenes.length} scenes -> ${OUT}`);
}

main().catch((error) => { console.error(error); process.exit(1); });

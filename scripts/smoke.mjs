import { chromium, devices } from "playwright";

const host = (process.env.PREVIEW_HOST || "http://127.0.0.1:4173").replace(/\/$/, "");
const appBase = process.env.APP_BASE_PATH || "/orchard-heights-planner/";
const pathSeg = appBase.startsWith("/") ? appBase : `/${appBase}`;
const defaultUrl = `${host}${pathSeg}`;
const startUrl = (process.env.BASE_URL || defaultUrl).replace(/\/?$/, "/");

const HUD_SELECTOR = "[data-hud]";

async function visibleHudRects(page) {
  return page.evaluate((sel) => {
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      out.push({
        id: el.getAttribute("data-hud"),
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      });
    }
    return out;
  }, HUD_SELECTOR);
}

function overlaps(a, b) {
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
}

async function assertNoHudCollisions(page, label) {
  const rects = await visibleHudRects(page);
  const pairs = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (overlaps(rects[i], rects[j])) pairs.push([rects[i].id, rects[j].id]);
    }
  }
  if (pairs.length) {
    throw new Error(`[${label}] HUD overlaps: ${JSON.stringify(pairs)}`);
  }
}

async function assertMapUnobstructed(page, label, minPct = 0.8) {
  const pct = await page.evaluate((sel) => {
    const vp = window.innerWidth * window.innerHeight;
    let hud = 0;
    for (const el of document.querySelectorAll(sel)) {
      const st = getComputedStyle(el);
      if (st.display === "none") continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0) hud += r.width * r.height;
    }
    return 1 - Math.min(1, hud / vp);
  }, HUD_SELECTOR);
  if (pct < minPct) {
    throw new Error(`[${label}] map unobstructed ${(pct * 100).toFixed(1)}% < ${minPct * 100}%`);
  }
}

async function assertDockInView(page, label) {
  const ok = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return true;
    const r = el.getBoundingClientRect();
    return (
      r.bottom <= window.innerHeight + 2 &&
      document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
    );
  }, '[data-hud="bottom-dock"]');
  if (!ok) throw new Error(`[${label}] bottom dock clipped or horizontal overflow`);
}

async function assertTouchTargets(page, label) {
  const small = await page.evaluate(() => {
    const bad = [];
    const nodes = document.querySelectorAll(".bottom-bar button, .circle-btn, .icon-btn");
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.width < 44 || r.height < 44)) bad.push({ w: r.width, h: r.height, text: el.textContent?.trim() });
    }
    return bad;
  });
  if (small.length) throw new Error(`[${label}] touch targets < 44px: ${JSON.stringify(small)}`);
}

async function assertTerrainReady(page, label) {
  await page.waitForSelector('[data-terrain-view][data-terrain-mesh="ready"]', { timeout: 30000 });
  await page.waitForTimeout(800);
  const canvasOk = await page.evaluate(() => {
    const canvas = document.querySelector("[data-terrain-view] canvas");
    if (!canvas) return false;
    const url = canvas.toDataURL("image/jpeg", 0.72);
    return url.length > 4500;
  });
  if (!canvasOk) throw new Error(`[${label}] 3D canvas appears empty or failed readiness check`);
}

async function assertSolarNumbers(page, label) {
  const body = await page.locator("body").innerText();
  if (!body.includes("598") || !body.includes("712")) {
    throw new Error(`[${label}] expected solar yields 598 / 712 kWh/kW-yr in UI`);
  }
  if (body.includes("48.4")) {
    throw new Error(`[${label}] mis-scaled solar value 48.4 still present`);
  }
}

async function exerciseMobile(page, label) {
  await assertNoHudCollisions(page, `${label}-initial`);
  await assertMapUnobstructed(page, `${label}-initial`, 0.8);
  const sheet = await page.getAttribute(".app-root", "data-active-sheet");
  if (sheet !== "none") throw new Error(`[${label}] expected no active sheet on load, got ${sheet}`);

  await page.click('button:has-text("Layers")');
  await page.waitForSelector('[data-hud="layers"]', { timeout: 10000 });
  await assertNoHudCollisions(page, `${label}-layers`);

  await page.click('[data-hud="layers"] .close-btn');
  await page.waitForTimeout(300);

  await page.click('button:has-text("Solar")');
  await page.waitForSelector('[data-hud="solar"]', { timeout: 10000 });
  await assertSolarNumbers(page, `${label}-solar`);
  await assertNoHudCollisions(page, `${label}-solar`);

  await page.click('[data-hud="solar"] .close-btn');
  await page.waitForTimeout(200);

  await page.click(".view-2d3d-pill");
  await page.waitForSelector('[data-terrain-view]', { timeout: 30000 });
  await assertTerrainReady(page, `${label}-3d`);
  await assertNoHudCollisions(page, `${label}-3d`);

  await page.click('button[aria-label="3D cameras"]');
  await page.waitForSelector('[data-hud="cameras"]', { timeout: 5000 });
  await assertNoHudCollisions(page, `${label}-cameras`);

  await page.click('button:has-text("Draw")');
  await page.waitForSelector('[data-ui-mode="draw"]', { timeout: 5000 });
  await assertNoHudCollisions(page, `${label}-draw`);

  await page.click('button:has-text("Done")');
  await assertDockInView(page, label);
  await assertTouchTargets(page, label);
}

async function exerciseDesktop(page, label) {
  const split = page.locator('button:has-text("Split")');
  if (await split.isVisible()) {
    await split.click();
    await page.waitForSelector("[data-terrain-view]", { timeout: 30000 });
    await assertTerrainReady(page, `${label}-split`);
    await assertNoHudCollisions(page, `${label}-split`);
  }

  await page.click('button:has-text("3D Terrain")');
  await page.waitForSelector("[data-terrain-view]", { timeout: 30000 });
  await assertTerrainReady(page, `${label}-3d`);
  await assertNoHudCollisions(page, `${label}-3d`);

  await page.click('button:has-text("☀ Solar")');
  await page.waitForSelector('[data-hud="solar"]', { timeout: 10000 });
  await assertSolarNumbers(page, `${label}-solar`);
  await assertNoHudCollisions(page, `${label}-solar`);

  if (!(await page.locator('[data-hud="layers"]').isVisible())) {
    await page.click('button:has-text("Layers (L)")');
  }
  await page.waitForSelector('[data-hud="layers"]', { timeout: 10000 });
  await assertNoHudCollisions(page, `${label}-layers`);

  await page.click('button:has-text("2D Plan")');
  await assertDockInView(page, label);
}

async function runViewport(page, viewport, label) {
  const errors = [];
  const failedRequests = [];

  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
  });
  page.on("response", (res) => {
    const status = res.status();
    if (status >= 400 && !res.url().includes("favicon")) {
      failedRequests.push(`${status} ${res.url()}`);
    }
  });

  await page.goto(startUrl, { waitUntil: "networkidle", timeout: 120000 });
  await page.waitForSelector(".app-root", { timeout: 30000 });

  if (viewport === "mobile") await exerciseMobile(page, label);
  else await exerciseDesktop(page, label);

  if (failedRequests.length) {
    console.error(`[${label}] HTTP failures:`, failedRequests);
    process.exit(1);
  }
  if (errors.length) {
    console.error(`[${label}] console errors:`, errors);
    process.exit(1);
  }
  console.log(`[${label}] ok (${startUrl})`);
}

const browser = await chromium.launch();

const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await runViewport(await desktopCtx.newPage(), null, "desktop");
await desktopCtx.close();

const iPhone = devices["iPhone 13"];
const mobileCtx = await browser.newContext({ ...iPhone });
await runViewport(await mobileCtx.newPage(), "mobile", "mobile");
await mobileCtx.close();

await browser.close();
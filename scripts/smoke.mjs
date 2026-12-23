import { chromium, devices } from "playwright";

const host = (process.env.PREVIEW_HOST || "http://127.0.0.1:4173").replace(/\/$/, "");
const appBase = process.env.APP_BASE_PATH || "/orchard-heights-planner/";
const pathSeg = appBase.startsWith("/") ? appBase : `/${appBase}`;
const defaultUrl = `${host}${pathSeg}`;
const startUrl = (process.env.BASE_URL || defaultUrl).replace(/\/?$/, "/");

async function exercise(page, label) {
  if (label === "desktop") {
    const split = page.locator('button:has-text("Split")');
    if (await split.isVisible()) {
      await split.click();
      await page.waitForSelector("[data-terrain-view]", { timeout: 30000 });
    }
  }

  await page.click('button:has-text("2D Plan")');
  await page.waitForSelector(".app-root", { timeout: 10000 });

  await page.click('button:has-text("3D Terrain")');
  await page.waitForSelector("[data-terrain-view]", { timeout: 30000 });

  await page.click('button:has-text("☀ Solar")');
  await page.click('button:has-text("Compare")');
  await page.click('button:has-text("P")');
  await page.click('button:has-text("Share Annotations")');
  await page.waitForTimeout(800);
}

async function run(viewport, label) {
  const browser = await chromium.launch();
  const context = await browser.newContext(
    viewport ? { ...devices[viewport] } : { viewport: { width: 1400, height: 900 } },
  );
  const page = await context.newPage();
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
  await exercise(page, label);
  await browser.close();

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

await run(null, "desktop");
await run("iPhone 13", "mobile");
import { chromium, devices } from "playwright";

const base = process.env.BASE_URL || "http://127.0.0.1:4173";

async function run(viewport, label) {
  const browser = await chromium.launch();
  const context = await browser.newContext(viewport ? { ...devices[viewport] } : {});
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.goto(base, { waitUntil: "networkidle", timeout: 120000 });
  await page.waitForSelector(".app-root", { timeout: 30000 });
  await page.click('button:has-text("3D Terrain")');
  await page.waitForSelector("[data-terrain-view]", { timeout: 30000 });
  await page.click('button:has-text("☀ Solar")');
  await page.click('button:has-text("Compare")');
  await page.click('button:has-text("P")');
  await page.click('button:has-text("Share Annotations")');
  await page.waitForTimeout(500);
  await browser.close();
  if (errors.length) {
    console.error(`[${label}] console errors:`, errors);
    process.exit(1);
  }
  console.log(`[${label}] ok`);
}

await run(null, "desktop");
await run("iPhone 13", "mobile");
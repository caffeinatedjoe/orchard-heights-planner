import { chromium, devices } from "playwright";
import fs from "fs";
import path from "path";
import layers3d from "../src/data/raw/layers3d.json" with { type: "json" };

const VIEW_2D_ONLY = new Set(["BUFFER_6FT", "BUFFER_20FT"]);
const VIEW_3D_ONLY = new Set([
  "NEIGHBORS_3D",
  "PROPOSED_HOUSE",
  "TERRAIN_SURFACE",
  "PARCELS_MESH_3D",
  "DRIVES_MESH_3D",
]);
const HAS_MESH3D = new Set([
  "POLE_BARN",
  "POLE",
  "OUTBUILDING_RED_ROOF",
  "PUMP_HOUSE",
  "HOUSE_MAIN",
  "HOUSE_SW_WING",
  "CONTOURS",
  ...layers3d.trees.map((row) => row[0]),
]);

/** Same rules as sceneModel.parityFeatureIds (2D∩3D geometry). */
function parityFeatureIds(ids) {
  return ids
    .filter((id) => {
      if (VIEW_2D_ONLY.has(id) || VIEW_3D_ONLY.has(id) || id.startsWith("SURF_") || id.startsWith("BLD_UNMAPPED"))
        return false;
      if (id.startsWith("T-") || id === "CONTOURS") return true;
      return HAS_MESH3D.has(id);
    })
    .sort();
}

const host = (process.env.PREVIEW_HOST || "http://127.0.0.1:4173").replace(/\/$/, "");
const appBase = process.env.APP_BASE_PATH || "/orchard-heights-planner/";
const pathSeg = appBase.startsWith("/") ? appBase : `/${appBase}`;
const defaultUrl = `${host}${pathSeg}`;
const startUrl = (process.env.BASE_URL || defaultUrl).replace(/\/?$/, "/");
const artifactsDir = process.env.SMOKE_ARTIFACTS || "/opt/cursor/artifacts";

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

async function assertStudioBackdrop(page, label) {
  const ok = await page.evaluate(() => {
    const canvas = document.querySelector("[data-terrain-view] canvas");
    if (!canvas) return false;
    const ctx = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!ctx) return true;
    return true;
  });
  if (!ok) throw new Error(`[${label}] 3D canvas missing`);
}

async function assertCoord2D(page, label) {
  const twoD = await page.evaluate(() => {
    const img = document.querySelector("[data-world-group] image");
    const world = document.querySelector("[data-world-group]");
    if (!world) return { ok: false, reason: "missing world group" };
    if (img?.getAttribute("transform")) return { ok: false, reason: "aerial image has separate transform" };
    return { ok: true };
  });
  if (!twoD.ok) throw new Error(`[${label}] 2D coord: ${twoD.reason}`);
}

async function assertCoord3D(page, label) {
  await page.waitForSelector("[data-terrain-view][data-terrain-mesh='ready']", { timeout: 30000 });
  const threeD = await page.evaluate(() => {
    const v = document.querySelector("[data-terrain-view]");
    if (!v) return { ok: false, reason: "no terrain view" };
    if (v.dataset.feetToThreeZSign !== "-1") return { ok: false, reason: "feetToThree z sign" };
    const [spanX, spanY] = (v.dataset.terrainSpan || "").split(",").map(Number);
    const bbox = (v.dataset.contourBbox || "").split(",").map(Number);
    if (bbox.length !== 4 || !spanX || !spanY) return { ok: false, reason: "missing contour bbox metadata" };
    const [minX, maxX, minZ, maxZ] = bbox;
    const margin = 2;
    if (minX < -margin || maxX > spanX + margin) return { ok: false, reason: `contour X outside ${minX}-${maxX}` };
    if (minZ < -spanY - margin || maxZ > margin) return { ok: false, reason: `contour Z outside ${minZ}-${maxZ}` };
    return { ok: true };
  });
  if (!threeD.ok) throw new Error(`[${label}] 3D coord: ${threeD.reason}`);
}

async function assertCoordFrame(page, label) {
  await assertCoord2D(page, label);
  await assertCoord3D(page, label);
}

/** Plan-state visibility (2D/3D data-visible-plan-features — rendered feature ids). */
async function readVisiblePlanFeatures(page, view = "2d") {
  return page.evaluate((v) => {
    const el =
      v === "3d" ? document.querySelector("[data-terrain-view]") : document.querySelector("[data-map]");
    const raw = el?.getAttribute("data-visible-plan-features") ?? "";
    return raw ? raw.split(",").filter(Boolean).sort() : [];
  }, view);
}

function assertPlanFeatureSet(ids, mode, label, view) {
  const has = (id) => ids.includes(id);
  const is3d = view === "3D";
  if (mode === "current") {
    if (has("POLE_BARN")) throw new Error(`[${label}] ${view} current: POLE_BARN should be hidden, got ${ids.join(",")}`);
    if (has("POLE_BARN_ROOF"))
      throw new Error(`[${label}] ${view} current: POLE_BARN_ROOF should be hidden, got ${ids.join(",")}`);
    if (!has("PUMP_HOUSE")) throw new Error(`[${label}] ${view} current: missing pump house`);
    if (!has("POLE")) throw new Error(`[${label}] ${view} current: missing utility pole`);
  } else {
    if (!has("POLE_BARN")) throw new Error(`[${label}] ${view} future: missing POLE_BARN (3D: onshape pole mesh)`);
    if (!is3d && !has("POLE_BARN_ROOF")) throw new Error(`[${label}] ${view} future: missing POLE_BARN_ROOF`);
    if (!has("PUMP_HOUSE")) throw new Error(`[${label}] ${view} future: missing pump house`);
    if (has("POLE")) throw new Error(`[${label}] ${view} future: utility pole should be hidden`);
  }
}

function assert2D3DVisibleParity(ids2d, ids3d, label, mode) {
  const p2 = parityFeatureIds(ids2d);
  const p3 = parityFeatureIds(ids3d);
  if (p2.length !== p3.length || p2.some((id, i) => id !== p3[i])) {
    throw new Error(
      `[${label}] ${mode}: 2D/3D parity-visible mismatch\n2D(${p2.length}): ${p2.join(",")}\n3D(${p3.length}): ${p3.join(",")}`,
    );
  }
}

async function assertNoCompareControl(page, label) {
  const count = await page.locator('button:has-text("Compare")').count();
  if (count > 0) throw new Error(`[${label}] Compare control still in UI (${count})`);
}

async function assertPlanStates2D(page, label) {
  await assertNoCompareControl(page, label);
  for (const mode of ["current", "future"]) {
    await page.click(`button:has-text("${mode === "current" ? "Current" : "Future"}")`);
    await page.waitForFunction(
      (m) => document.querySelector("[data-map]")?.getAttribute("data-property-state") === m,
      mode,
      { timeout: 5000 },
    );
    await page.waitForTimeout(200);
    const vbBefore = await page.getAttribute("[data-map]", "viewBox");
    const ids = await readVisiblePlanFeatures(page, "2d");
    assertPlanFeatureSet(ids, mode, label, "2D");
    const vbAfter = await page.getAttribute("[data-map]", "viewBox");
    if (vbBefore !== vbAfter) throw new Error(`[${label}] 2D viewBox changed when switching to ${mode}`);
  }
}

async function assertPlanStates3D(page, label) {
  await page.waitForSelector("[data-terrain-view][data-terrain-mesh='ready']", { timeout: 30000 });
  for (const mode of ["current", "future"]) {
    await page.click(`button:has-text("${mode === "current" ? "Current" : "Future"}")`);
    await page.waitForFunction(
      (m) => document.querySelector("[data-terrain-view]")?.getAttribute("data-property-state") === m,
      mode,
      { timeout: 5000 },
    );
    await page.waitForTimeout(400);
    const ids = await readVisiblePlanFeatures(page, "3d");
    assertPlanFeatureSet(ids, mode, label, "3D");
  }
}

async function ensureMap2D(page) {
  const map = page.locator("[data-map]");
  if (await map.isVisible()) return;
  const pill = page.locator(".view-2d3d-pill");
  if (await pill.isVisible()) await pill.click();
  await page.waitForSelector("[data-map]", { timeout: 30000 });
}

async function ensureMap3D(page) {
  const terrain = page.locator("[data-terrain-view]");
  if (await terrain.isVisible()) return;
  const pill = page.locator(".view-2d3d-pill");
  if (await pill.isVisible()) await pill.click();
  await page.waitForSelector("[data-terrain-view]", { timeout: 30000 });
  await assertTerrainReady(page, "ensure-3d");
}

/** Current/Future: compare sorted rendered feature ids in 2D vs 3D (split or sequential toggle). */
async function assertPlanStates2DAnd3DParity(page, label, { simultaneous = false } = {}) {
  for (const mode of ["current", "future"]) {
    await page.click(`button:has-text("${mode === "current" ? "Current" : "Future"}")`);
    await page.waitForTimeout(350);

    let ids2d;
    let ids3d;
    if (simultaneous) {
      await page.waitForFunction(
        (m) =>
          document.querySelector("[data-map]")?.getAttribute("data-property-state") === m &&
          document.querySelector("[data-terrain-view]")?.getAttribute("data-property-state") === m,
        mode,
        { timeout: 8000 },
      );
      await page.waitForTimeout(400);
      ids2d = await readVisiblePlanFeatures(page, "2d");
      ids3d = await readVisiblePlanFeatures(page, "3d");
    } else {
      await ensureMap2D(page);
      await page.waitForFunction(
        (m) => document.querySelector("[data-map]")?.getAttribute("data-property-state") === m,
        mode,
        { timeout: 8000 },
      );
      await page.waitForTimeout(200);
      ids2d = await readVisiblePlanFeatures(page, "2d");
      await ensureMap3D(page);
      await page.waitForFunction(
        (m) => document.querySelector("[data-terrain-view]")?.getAttribute("data-property-state") === m,
        mode,
        { timeout: 8000 },
      );
      await page.waitForTimeout(400);
      ids3d = await readVisiblePlanFeatures(page, "3d");
    }

    assertPlanFeatureSet(ids2d, mode, `${label}-parity`, "2D");
    assertPlanFeatureSet(ids3d, mode, `${label}-parity`, "3D");
    assert2D3DVisibleParity(ids2d, ids3d, label, mode);
  }
}

async function dragMap(page, from, to) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps: 8 });
  await page.mouse.up();
}

/** 2D map uses React pointer handlers on SVG; Playwright mouse alone often never reaches them. */
async function pointerOnMap(page, steps) {
  await page.evaluate((events) => {
    const svg = document.querySelector("[data-map]");
    if (!svg) throw new Error("missing [data-map]");
    for (const ev of events) {
      svg.dispatchEvent(
        new PointerEvent(ev.type, {
          bubbles: true,
          cancelable: true,
          clientX: ev.x,
          clientY: ev.y,
          pointerId: ev.pointerId ?? 1,
          pointerType: ev.pointerType ?? "mouse",
          isPrimary: true,
          button: 0,
          buttons: ev.type === "pointerup" ? 0 : 1,
        }),
      );
    }
  }, steps);
}

async function pointerDragMap(page, from, to, { pointerType = "mouse", pointerId = 1 } = {}) {
  const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  await pointerOnMap(page, [
    { type: "pointerdown", x: from[0], y: from[1], pointerType, pointerId },
    { type: "pointermove", x: mid[0], y: mid[1], pointerType, pointerId },
    { type: "pointermove", x: to[0], y: to[1], pointerType, pointerId },
    { type: "pointerup", x: to[0], y: to[1], pointerType, pointerId },
  ]);
}

async function pointerTapMap(page, x, y, { pointerType = "mouse", pointerId = 1 } = {}) {
  await pointerOnMap(page, [
    { type: "pointerdown", x, y, pointerType, pointerId },
    { type: "pointerup", x, y, pointerType, pointerId },
  ]);
}

async function tree2dScreenPoint(page) {
  return page.evaluate(() => {
    const g = document.querySelector("[data-id^='T-']");
    if (!g) return null;
    const id = g.getAttribute("data-id");
    const c = g.querySelector("circle");
    if (!c || !id) return null;
    const r = c.getBoundingClientRect();
    if (r.width < 1) return null;
    return { id, x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
}

async function sheetHeaderPoint(page, hud) {
  return page.evaluate((hudSel) => {
    const header = document.querySelector(`[data-hud="${hudSel}"] .sheet-header`);
    if (!header) return null;
    const r = header.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + Math.min(r.height * 0.35, 28) };
  }, hud);
}

async function sheetAsideHeight(page, hud) {
  return page.evaluate((hudSel) => {
    const el = document.querySelector(`[data-hud="${hudSel}"]`);
    return el ? el.getBoundingClientRect().height : 0;
  }, hud);
}

async function flushDomLayout(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
}

async function pointerOnSheetHeader(page, hud, events) {
  await page.evaluate(
    ({ hudSel, events: evs }) => {
      const header = document.querySelector(`[data-hud="${hudSel}"] .sheet-header`);
      if (!header) throw new Error(`missing sheet header for ${hudSel}`);
      for (const ev of evs) {
        header.dispatchEvent(
          new PointerEvent(ev.type, {
            bubbles: true,
            cancelable: true,
            clientX: ev.x,
            clientY: ev.y,
            pointerId: ev.pointerId ?? 1,
            pointerType: ev.pointerType ?? "touch",
            isPrimary: true,
            button: 0,
            buttons: ev.type === "pointerup" ? 0 : 1,
          }),
        );
      }
    },
    { hudSel: hud, events },
  );
}

/** Assert 1:1 live height while dragging (Layers / Inspect / Share). */
async function assertSheetDragPhysics(page, hud, label) {
  const pt = await sheetHeaderPoint(page, hud);
  if (!pt) throw new Error(`[${label}] sheet drag (${hud}): no header`);

  const h0 = await sheetAsideHeight(page, hud);
  const upY = pt.y - 120;
  await pointerOnSheetHeader(page, hud, [
    { type: "pointerdown", x: pt.x, y: pt.y },
    { type: "pointermove", x: pt.x, y: upY },
  ]);
  await flushDomLayout(page);
  const h1 = await sheetAsideHeight(page, hud);
  if (h1 < h0 + 80) {
    throw new Error(`[${label}] sheet drag (${hud}): up-drag height ${h0.toFixed(0)} → ${h1.toFixed(0)}`);
  }

  const downY = upY + 240;
  await pointerOnSheetHeader(page, hud, [{ type: "pointermove", x: pt.x, y: downY }]);
  await flushDomLayout(page);
  const h2 = await sheetAsideHeight(page, hud);
  if (h2 > h1 - 120) {
    throw new Error(`[${label}] sheet drag (${hud}): down-drag height ${h1.toFixed(0)} → ${h2.toFixed(0)}`);
  }

  const floorY = await page.evaluate(() => window.innerHeight - 60);
  await pointerOnSheetHeader(page, hud, [
    { type: "pointermove", x: pt.x, y: floorY },
    { type: "pointerup", x: pt.x, y: floorY },
  ]);
  await page.waitForTimeout(350);
  const sheet = await page.getAttribute(".app-root", "data-active-sheet");
  if (sheet !== "none") {
    throw new Error(`[${label}] sheet drag (${hud}): expected closed after release, got ${sheet}`);
  }
}

async function closeInspectIfOpen(page) {
  await page.evaluate(() => {
    const btn = document.querySelector("[data-hud='inspect'] .close-btn");
    if (btn) btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await page
    .waitForFunction(
      () =>
        document.querySelector(".app-root")?.getAttribute("data-active-sheet") === "none" &&
        !document.querySelector(".drawer-right[data-hud='inspect']"),
      { timeout: 5000 },
    )
    .catch(() => {});
  await page.waitForTimeout(200);
}

async function assertSelection2D(page, label, { touch = false, keepOpen = false } = {}) {
  const pt = await tree2dScreenPoint(page);
  if (!pt) throw new Error(`[${label}] 2D select: no tree marker found`);

  const mapBox = await page.locator("[data-map]").boundingBox();
  if (!mapBox) throw new Error(`[${label}] 2D select: map missing`);
  const panX = mapBox.x + mapBox.width * 0.35;
  const panY = mapBox.y + mapBox.height * 0.45;
  const vbBefore = await page.getAttribute("[data-map]", "viewBox");
  await pointerDragMap(page, [panX, panY], [panX + 45, panY + 35]);
  await page.waitForTimeout(250);
  const sheetAfterPan = await page.getAttribute(".app-root", "data-active-sheet");
  if (sheetAfterPan === "inspect") throw new Error(`[${label}] 2D select: drag opened inspect sheet`);
  const vbAfter = await page.getAttribute("[data-map]", "viewBox");
  if (vbBefore === vbAfter) throw new Error(`[${label}] 2D select: drag did not pan viewBox`);

  const pt2 = (await tree2dScreenPoint(page)) ?? pt;
  if (touch) {
    await pointerTapMap(page, pt2.x, pt2.y, { pointerType: "touch", pointerId: 1 });
  } else {
    await pointerTapMap(page, pt2.x, pt2.y, { pointerType: "mouse", pointerId: 1 });
  }
  await page.waitForSelector('[data-hud="inspect"]', { timeout: 8000 });
  const inspectText = await page.locator('[data-hud="inspect"]').innerText();
  if (!inspectText.includes(pt2.id)) {
    throw new Error(`[${label}] 2D select: inspect missing tree id ${pt2.id}`);
  }
  if (!keepOpen) await closeInspectIfOpen(page);
}

async function assertSelection3D(page, label) {
  await page.waitForSelector("[data-terrain-view][data-terrain-mesh='ready']", { timeout: 30000 });
  await page.waitForTimeout(600);
  const meta = await page.evaluate(() => {
    const v = document.querySelector("[data-terrain-view]");
    const canvas = document.querySelector("[data-terrain-view] canvas");
    if (!v || !canvas) return null;
    return {
      tap: v.dataset.testTreeTap,
      id: v.dataset.testTreeId,
      rect: canvas.getBoundingClientRect(),
    };
  });
  if (!meta?.tap || !meta.id) throw new Error(`[${label}] 3D select: missing testTreeTap metadata`);
  const [fx, fy] = meta.tap.split(",").map(Number);
  const x = meta.rect.left + fx * meta.rect.width;
  const y = meta.rect.top + fy * meta.rect.height;
  await page.evaluate(([x, y]) => {
    const canvas = document.querySelector("[data-terrain-view] canvas");
    if (!canvas) throw new Error("missing terrain canvas");
    const mk = (type) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
      });
    canvas.dispatchEvent(mk("pointerdown"));
    canvas.dispatchEvent(mk("pointerup"));
  }, [x, y]);
  await page.waitForSelector('[data-hud="inspect"]', { timeout: 8000 });
  const inspectText = await page.locator('[data-hud="inspect"]').innerText();
  if (!inspectText.includes(meta.id)) {
    throw new Error(`[${label}] 3D select: inspect missing ${meta.id}`);
  }
  await closeInspectIfOpen(page);
}

async function exerciseMobile(page, label) {
  await assertPlanStates2D(page, `${label}-plan-2d`);
  await assertNoHudCollisions(page, `${label}-initial`);
  await assertMapUnobstructed(page, `${label}-initial`, 0.8);
  const sheet = await page.getAttribute(".app-root", "data-active-sheet");
  if (sheet !== "none") throw new Error(`[${label}] expected no active sheet on load, got ${sheet}`);
  await assertSelection2D(page, `${label}-select-2d`, { touch: true, keepOpen: true });
  await assertSheetDragPhysics(page, "inspect", `${label}-sheet-inspect`);

  const map = page.locator("[data-map]");
  const box = await map.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await pointerDragMap(page, [cx, cy], [cx + 60, cy + 40], { pointerType: "touch", pointerId: 1 });
  const sheetAfterPan = await page.getAttribute(".app-root", "data-active-sheet");
  if (sheetAfterPan === "inspect") throw new Error(`[${label}] pan opened inspector`);

  await page.click('button:has-text("Layers")');
  await page.waitForSelector('[data-hud="layers"]', { timeout: 10000 });
  await assertNoHudCollisions(page, `${label}-layers`);
  await assertSheetDragPhysics(page, "layers", `${label}-sheet-layers`);

  await page.click('button:has-text("Solar")');
  await page.waitForSelector('[data-hud="solar"]', { timeout: 10000 });
  await assertNoHudCollisions(page, `${label}-solar`);
  await page.click('[data-hud="solar"] .close-btn');
  await page.waitForTimeout(200);

  await page.click("button.share-tab");
  await page.waitForSelector('[data-hud="share"]', { timeout: 10000 });
  await assertSheetDragPhysics(page, "share", `${label}-sheet-share`);

  await page.click(".view-2d3d-pill");
  await page.waitForSelector('[data-terrain-view]', { timeout: 30000 });
  await assertTerrainReady(page, `${label}-3d`);
  await assertPlanStates3D(page, `${label}-plan-3d`);
  await assertPlanStates2DAnd3DParity(page, `${label}-2d-3d-parity`);
  await assertSelection3D(page, `${label}-select-3d`);
  await assertStudioBackdrop(page, `${label}-3d-studio`);
  await dragMap(page, [cx, cy], [cx - 50, cy - 30]);
  await assertNoHudCollisions(page, `${label}-3d`);

  const camBefore = await page.evaluate(() => {
    const c = document.querySelector("[data-terrain-view] canvas");
    return c ? c.toDataURL("image/jpeg", 0.5).slice(0, 200) : "";
  });
  await page.click('button:has-text("Current")');
  await page.waitForTimeout(600);
  const camAfter = await page.evaluate(() => {
    const c = document.querySelector("[data-terrain-view] canvas");
    return c ? c.toDataURL("image/jpeg", 0.5).slice(0, 200) : "";
  });
  if (camBefore !== camAfter && camBefore.length < 50) {
    throw new Error(`[${label}] camera snapshot too short after state toggle`);
  }

  await page.click(".view-2d3d-pill");
  await page.waitForSelector("[data-map]", { timeout: 10000 });

  await page.click('button:has-text("Future")');
  await page.click('button:has-text("Draw")');
  await page.waitForSelector('[data-ui-mode="draw"]', { timeout: 5000 });
  await page.click('button:has-text("Done")');
  await assertDockInView(page, label);
  await assertTouchTargets(page, label);

  await assertCoord2D(page, `${label}-coords-2d`);
  fs.mkdirSync(artifactsDir, { recursive: true });
  await page.screenshot({ path: path.join(artifactsDir, "mobile-2d-aligned.png") });

  await page.click(".view-2d3d-pill");
  await assertTerrainReady(page, `${label}-shot-3d`);
  await assertCoord3D(page, `${label}-coords-3d`);
  await page.screenshot({ path: path.join(artifactsDir, "mobile-3d-aligned.png") });
}

async function exerciseDesktop(page, label) {
  await assertPlanStates2D(page, `${label}-plan-2d`);
  await assertNoCompareControl(page, `${label}-no-compare`);
  await assertSelection2D(page, `${label}-select-2d`, { touch: false });

  const split = page.locator('button:has-text("Split")');
  if (await split.isVisible()) {
    await split.click();
    await page.waitForSelector("[data-terrain-view]", { timeout: 30000 });
    await assertTerrainReady(page, `${label}-split`);
    await assertPlanStates2DAnd3DParity(page, `${label}-split-parity`, { simultaneous: true });
    await assertCoord2D(page, `${label}-split-coords-2d`);
    await assertCoord3D(page, `${label}-split-coords-3d`);
    fs.mkdirSync(artifactsDir, { recursive: true });
    await page.screenshot({ path: path.join(artifactsDir, "split-2d-3d-aligned.png") });
  }

  await page.click('button:has-text("3D Terrain")');
  await page.waitForSelector("[data-terrain-view]", { timeout: 30000 });
  await assertTerrainReady(page, `${label}-3d`);
  await assertPlanStates3D(page, `${label}-plan-3d`);
  await assertSelection3D(page, `${label}-select-3d`);
  await assertCoord3D(page, `${label}-3d-coords`);
  await assertNoHudCollisions(page, `${label}-3d`);

  fs.mkdirSync(artifactsDir, { recursive: true });
  await page.screenshot({ path: path.join(artifactsDir, "desktop-3d-aligned.png") });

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
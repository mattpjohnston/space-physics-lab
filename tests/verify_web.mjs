/* End-to-end Playwright browser regression test for space-physics-lab. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const WEB_DIR = path.join(REPO_ROOT, "web");
const require = createRequire(import.meta.url);

const LEAK_RE =
  /\b(Rust|WASM|WebAssembly|WebGPU|WebGL|Three\.js|Float64|pytest|Databricks|MLflow|Socratic Packet|ML-1|PM2|CM1|OM1|DM1|DB0|SCB1|Sim20|strictly causal|sibling repo)\b/i;

function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_CORE_PATH, "playwright", "playwright-core"].filter(
    Boolean
  );
  for (const mod of candidates) {
    try {
      return require(mod);
    } catch {
      // Try next resolution path.
    }
  }
  const cacheLinks = path.join(os.homedir(), "Library", "Caches", "ms-playwright", ".links");
  if (fs.existsSync(cacheLinks)) {
    for (const entry of fs.readdirSync(cacheLinks)) {
      const target = fs.readFileSync(path.join(cacheLinks, entry), "utf8").trim();
      if (target && fs.existsSync(target)) {
        return require(target);
      }
    }
  }
  throw new Error(
    "Playwright not found. Set PLAYWRIGHT_CORE_PATH or install playwright / playwright-core."
  );
}

const args = process.argv.slice(2);
const ssIdx = args.indexOf("--screenshots");
const screenshotDir = ssIdx >= 0 && args[ssIdx + 1] ? path.resolve(args[ssIdx + 1]) : null;
if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });

if (!fs.existsSync(path.join(WEB_DIR, "dist", "client"))) {
  throw new Error("Missing web/dist/client. Run `cd web && pnpm run build` first.");
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on("error", reject);
  });
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Keep polling until server listens.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function assertZeroLeaks(page, routeLabel) {
  const bodyText = await page.evaluate(() => document.body.innerText);
  const match = bodyText.match(LEAK_RE);
  if (match) {
    throw new Error(`Implementation/jargon leak "${match[0]}" found on ${routeLabel}`);
  }
}

const { chromium } = loadPlaywright();
const port = await getFreePort();
const previewProc = spawn(
  "pnpm",
  ["exec", "vite", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  {
    cwd: WEB_DIR,
    stdio: ["ignore", "pipe", "pipe"],
  }
);

let serverLogs = "";
previewProc.stdout.on("data", (d) => {
  serverLogs += String(d);
});
previewProc.stderr.on("data", (d) => {
  serverLogs += String(d);
});

const browser = await chromium.launch({ headless: true });

try {
  await waitForHttp(`http://127.0.0.1:${port}/`);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("requestfailed", (req) =>
    failedRequests.push(`${req.url()} (${req.failure()?.errorText})`)
  );
  page.on("response", (res) => {
    if (res.status() >= 400) {
      failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
    }
  });

  // 1. Entrance (/): verify photorealistic Earth + spacecraft canvas mounts & zero leaks
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
  await page.waitForSelector("h1.monumental-h1");
  await page.waitForSelector(".stage-canvas-host canvas", { timeout: 10000 });
  await page.waitForFunction(
    () => !document.querySelector(".stage-fallback")?.textContent?.includes("Loading"),
    { timeout: 12000 }
  );
  const canvasBox = await page.locator(".stage-canvas-host canvas").boundingBox();
  if (!canvasBox || canvasBox.width < 300 || canvasBox.height < 200) {
    throw new Error(`Unexpected canvas dimensions: ${JSON.stringify(canvasBox)}`);
  }
  await assertZeroLeaks(page, "/");

  await page.getByRole("link", { name: /Start Unit 1/i }).click();
  await page.waitForSelector('[data-beat-index="0"]', { timeout: 10000 });

  // 2. Unit 1 (/labs/orbital-mechanics): 5-chapter flow + Predict-Before-Seeing gates
  await assertZeroLeaks(page, "/labs/orbital-mechanics (initial)");

  const beat0 = page.locator('[data-beat-index="0"]');
  if ((await beat0.locator(".inline-metrics").count()) > 0) {
    throw new Error("Cannonball gate leaked circular speed threshold before commit.");
  }

  await page.getByRole("button", { name: /Engineer/i }).click();
  await page.getByRole("button", { name: /Plain English/i }).click();

  await beat0.getByRole("button", { name: /Commit prediction/i }).click();
  await beat0.locator(".inline-metrics").waitFor({ timeout: 8000 });
  const cannonText = await beat0.innerText();
  if (!cannonText.includes("Bound orbit") || !cannonText.includes("km/s")) {
    throw new Error(`Unexpected cannonball metrics after commit: ${cannonText}`);
  }

  // Chapter 3 Kepler Ellipses
  const beat2 = page.locator('[data-beat-index="2"]');
  await beat2.scrollIntoViewIfNeeded();
  const beat2Text = await beat2.innerText();
  if (!beat2Text.includes("Eccentricity")) {
    throw new Error(`Missing Kepler ellipse readouts on Chapter 3: ${beat2Text}`);
  }

  // Chapter 4 Mars Hohmann Predict-Before-Seeing
  const beat3 = page.locator('[data-beat-index="3"]');
  await beat3.scrollIntoViewIfNeeded();
  await beat3.getByRole("button", { name: /Commit prediction/i }).click();
  await beat3.locator(".inline-metrics").waitFor({ timeout: 8000 });
  const marsText = await beat3.innerText();
  if (!marsText.includes("5.594 km/s") || !marsText.includes("258.9 days")) {
    throw new Error(`Unexpected Hohmann metrics after commit: ${marsText}`);
  }

  // Chapter 5 Rocket equation & Mastery dialog
  const beat4 = page.locator('[data-beat-index="4"]');
  await beat4.scrollIntoViewIfNeeded();
  await page.waitForSelector('svg[aria-label*="Propellant"]', { timeout: 8000 });
  await beat4.locator(".choice-btn").first().click();

  await assertZeroLeaks(page, "/labs/orbital-mechanics (unlocked)");

  await page.getByRole("button", { name: /Mastery/i }).click();
  const drawerOpen = await page.evaluate(
    () => Boolean(document.querySelector("dialog.mastery-drawer")?.hasAttribute("open"))
  );
  if (!drawerOpen) throw new Error("Mastery <dialog> drawer failed to open.");
  await page.locator("dialog.mastery-drawer").getByRole("button", { name: "Close" }).click();

  // 3. Sandbox (/sandbox): Unit 5 Radar EKF preview + Sabotage R + theme persistence
  await page.getByRole("link", { name: /Sandbox/i }).first().click();
  await page.waitForSelector(".sandbox-dock", { timeout: 10000 });
  await page.getByRole("button", { name: /Expose overconfident noise/i }).click();
  await page.waitForFunction(
    () => {
      const text = document.querySelector(".sandbox-dock")?.textContent ?? "";
      return text.includes("EKF RMSE") && text.includes("Sabotage: On");
    },
    { timeout: 8000 }
  );
  const dockBox = await page.locator(".sandbox-dock").boundingBox();
  if (!dockBox || dockBox.height > 260) {
    throw new Error(`Sandbox dock unexpectedly oversized: ${JSON.stringify(dockBox)}`);
  }
  await assertZeroLeaks(page, "/sandbox");

  const themeBtn = page.getByRole("button", { name: /Paper Light|Observatory Dark/i });
  const initialBtnText = await themeBtn.innerText();
  const expectedScheme = initialBtnText.includes("Paper Light") ? "light" : "dark";
  await themeBtn.click();

  const metaContent = await page.locator('meta[name="color-scheme"]').getAttribute("content");
  if (metaContent !== expectedScheme) {
    throw new Error(
      `Expected meta[name="color-scheme"] to be "${expectedScheme}", got "${metaContent}"`
    );
  }

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".sandbox-dock", { timeout: 10000 });
  const reloadedMeta = await page.locator('meta[name="color-scheme"]').getAttribute("content");
  if (reloadedMeta !== expectedScheme) {
    throw new Error(`Theme "${expectedScheme}" did not persist across reload: got "${reloadedMeta}"`);
  }

  if (screenshotDir) {
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(screenshotDir, "03-sandbox-theme.png") });
  }

  if (pageErrors.length > 0 || consoleErrors.length > 0 || failedRequests.length > 0) {
    throw new Error(
      `Browser runtime errors detected:\npageErrors=${JSON.stringify(pageErrors)}\nconsoleErrors=${JSON.stringify(consoleErrors)}\nfailedRequests=${JSON.stringify(failedRequests)}`
    );
  }

  console.log(
    JSON.stringify({
      ok: true,
      canvas: canvasBox,
      unit1Verified: true,
      sandboxEkfVerified: true,
      lightThemePersisted: true,
      zeroLeaksVerified: true,
    })
  );
} finally {
  await browser.close();
  previewProc.kill("SIGTERM");
  setTimeout(() => {
    if (!previewProc.killed) previewProc.kill("SIGKILL");
  }, 1500).unref();
  if (process.exitCode && serverLogs) {
    console.error(serverLogs);
  }
}

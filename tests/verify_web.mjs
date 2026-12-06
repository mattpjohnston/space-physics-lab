/* End-to-end Playwright browser regression test for space-physics-lab (TanStack React Start + Three.js WebGPU + Float64 Worker). */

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

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
  await page.waitForSelector("h1.brand-title");

  // Wait for WebGPU/WebGL canvas mount and initialization text to clear
  await page.waitForSelector(".stage-canvas-host canvas", { timeout: 10000 });
  await page.waitForFunction(
    () => !document.querySelector(".stage-fallback")?.textContent?.includes("Initializing"),
    { timeout: 10000 }
  );
  const canvasBox = await page.locator(".stage-canvas-host canvas").boundingBox();
  if (!canvasBox || canvasBox.width < 300 || canvasBox.height < 200) {
    throw new Error(`Unexpected canvas dimensions: ${JSON.stringify(canvasBox)}`);
  }

  // 1. Productive Failure gate: ground truth locked before prediction commit
  const preCommitText = await page.locator(".narrative-rail").innerText();
  if (preCommitText.includes("Total Hohmann")) {
    throw new Error("Productive Failure gate leaked Hohmann ground truth before commit.");
  }

  await page.getByRole("button", { name: /Commit Prediction/i }).click();
  await page.waitForSelector(".metrics-strip");
  const postCommitText = await page.locator(".metrics-strip").innerText();
  if (!postCommitText.includes("5.594 km/s") || !postCommitText.includes("258.9 days")) {
    throw new Error(`Unexpected Hohmann metrics after commit: ${postCommitText}`);
  }
  await page.waitForSelector('svg[aria-label*="Propellant"]');

  if (screenshotDir) {
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(screenshotDir, "01-lab1-hohmann-dark.png") });
  }

  // 2. Switch to Mission 1B · Polar EKF (Web Worker Float64Array transfer)
  await page.getByRole("button", { name: /1B · Polar EKF/i }).click();
  await page.waitForFunction(
    () => document.querySelector(".metrics-strip")?.textContent?.includes("EKF Position RMSE"),
    { timeout: 8000 }
  );
  await page.waitForSelector('svg[aria-label*="Normalized Estimation Error Squared"]');

  const ekfMetrics = await page.locator(".metrics-strip").innerText();
  const rawMatch = ekfMetrics.match(/Raw Radar RMSE\s*([\d.]+)\s*km/i);
  const ekfMatch = ekfMetrics.match(/EKF Position RMSE\s*([\d.]+)\s*km/i);
  if (!rawMatch || !ekfMatch) {
    throw new Error(`Could not parse EKF RMSE metrics: ${ekfMetrics}`);
  }
  const rawRmse = Number(rawMatch[1]);
  const ekfRmse = Number(ekfMatch[1]);
  if (!(ekfRmse < rawRmse * 0.5)) {
    throw new Error(`EKF RMSE (${ekfRmse}) did not cut Raw RMSE (${rawRmse}) by >50%.`);
  }

  if (screenshotDir) {
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(screenshotDir, "02-lab1-ekf-dark.png") });
  }

  // 3. Cockpit View Transition & Theme Override Persistence across reload
  await page.getByRole("button", { name: /Enter Cockpit/i }).click();
  await page.waitForSelector('.workspace-grid[data-mode="cockpit"]');

  const themeBtn = page.getByRole("button", { name: /Paper Light|Observatory Dark/i });
  const initialBtnText = await themeBtn.innerText();
  const expectedScheme = initialBtnText.includes("Paper Light") ? "light" : "dark";
  await themeBtn.click();

  const metaContent = await page
    .locator('meta[name="color-scheme"]')
    .getAttribute("content");
  if (metaContent !== expectedScheme) {
    throw new Error(
      `Expected meta[name="color-scheme"] to be "${expectedScheme}", got "${metaContent}"`
    );
  }

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".stage-canvas-host canvas", { timeout: 10000 });
  const reloadedMeta = await page
    .locator('meta[name="color-scheme"]')
    .getAttribute("content");
  if (reloadedMeta !== expectedScheme) {
    throw new Error(`Theme "${expectedScheme}" did not persist across reload: got "${reloadedMeta}"`);
  }

  if (screenshotDir) {
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(screenshotDir, "03-lab1-toggled-theme.png") });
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
      hohmannVerified: true,
      rawRmseKm: rawRmse,
      ekfRmseKm: ekfRmse,
      lightThemePersisted: true,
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

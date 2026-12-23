/* End-to-end Playwright browser regression test for space-physics-lab. */

import { fork } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const WEB_DIR = path.join(REPO_ROOT, "web");
const requireWeb = createRequire(path.join(WEB_DIR, "package.json"));

const LEAK_RE =
  /\b(Rust|WASM|WebAssembly|WebGPU|WebGL|Three\.js|Float64|pytest|Databricks|MLflow|Socratic Packet|ML-1|PM2|CM1|OM1|DM1|DB0|SCB1|Sim20|strictly causal|sibling repo)\b/i;

const args = process.argv.slice(2);
const ssIdx = args.indexOf("--screenshots");
const screenshotDir = ssIdx >= 0 && args[ssIdx + 1] ? path.resolve(args[ssIdx + 1]) : null;
if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });

if (!fs.existsSync(path.join(WEB_DIR, "dist", "client"))) {
  throw new Error("Missing web/dist/client. Run `cd web && pnpm run build` first.");
}

async function assertZeroLeaks(page, routeLabel) {
  const bodyText = await page.evaluate(() => document.body.innerText);
  const match = bodyText.match(LEAK_RE);
  if (match) {
    throw new Error(`Implementation/jargon leak "${match[0]}" found on ${routeLabel}`);
  }
}

function waitForFlightDeck(page) {
  // Both the 3D scene and the supported 2D view replace the loading message.
  return page.locator(".stage-fallback").filter({ hasText: "Loading" }).waitFor({
    state: "detached",
    timeout: 10000,
  });
}

const { chromium } = process.env.PLAYWRIGHT_CORE_PATH
  ? createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE_PATH)
  : requireWeb("playwright-core");

const previewProc = fork(path.join(WEB_DIR, "verify-preview.mjs"), {
  cwd: WEB_DIR,
  stdio: ["ignore", "pipe", "pipe", "ipc"],
});
let serverLogs = "";
for (const stream of [previewProc.stdout, previewProc.stderr]) {
  stream.on("data", (data) => {
    serverLogs += data;
  });
}

const previewReady = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Preview did not start within 15s")), 15000);
  previewProc.once("error", reject);
  previewProc.once("close", (code, signal) => {
    clearTimeout(timer);
    reject(new Error(`Preview exited before listening (${signal ?? code})`));
  });
  previewProc.once("message", (url) => {
    clearTimeout(timer);
    resolve(url);
  });
});

async function stopPreview() {
  if (previewProc.exitCode !== null || previewProc.signalCode !== null) return;
  const closed = once(previewProc, "close");
  previewProc.kill("SIGTERM");
  const forceStop = setTimeout(() => previewProc.kill("SIGKILL"), 1500);
  try {
    await closed;
  } finally {
    clearTimeout(forceStop);
  }
}

const launching = chromium.launch({ headless: true });
try {
  const [url, browser] = await Promise.all([previewReady, launching]);
  // Reduced motion renders 3D scenes on demand (eliminating 60fps SwiftShader saturation
  // while still mounting the real WebGPU/WebGL canvas, textures, shaders, and HUD).
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  // Keep browser verification deterministic and offline-safe without external font latency.
  await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" })
  );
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
  const response = await page.goto(url, { waitUntil: "load" });
  if (!response?.ok()) throw new Error(`Entrance failed to load (HTTP ${response?.status()})`);
  await page.locator("h1.monumental-h1").waitFor();
  const canvas = page.locator(".stage-canvas-host canvas");
  await canvas.waitFor({ timeout: 10000 });
  // Mount appends the canvas before initialization. Failure leaves an empty fallback.
  await page.locator(".stage-fallback").waitFor({ state: "detached", timeout: 12000 });
  const canvasBox = await canvas.boundingBox();
  if (!canvasBox || canvasBox.width < 300 || canvasBox.height < 200) {
    throw new Error(`Unexpected canvas dimensions: ${JSON.stringify(canvasBox)}`);
  }
  await assertZeroLeaks(page, "/");

  await page.getByRole("link", { name: /Start Unit 1/i }).click();
  const beat0 = page.locator('[data-beat-index="0"]');
  await beat0.waitFor({ timeout: 10000 });

  // 2. Unit 1 (/labs/orbital-mechanics): 5-chapter flow + Predict-Before-Seeing gates
  await assertZeroLeaks(page, "/labs/orbital-mechanics (initial)");

  if ((await beat0.locator(".inline-metrics").count()) > 0) {
    throw new Error("Cannonball gate leaked circular speed threshold before commit.");
  }

  await page.getByRole("button", { name: /Engineer/i }).click();
  const engineerText = await beat0.innerText();
  if (!engineerText.includes("sqrt(mu / r)")) {
    throw new Error(`Engineer depth toggle did not switch prose: ${engineerText}`);
  }
  await page.getByRole("button", { name: /Plain English/i }).click();
  const plainText = await beat0.innerText();
  if (!plainText.includes("mountain above Earth")) {
    throw new Error(`Plain English depth toggle did not restore prose: ${plainText}`);
  }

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
  await page.locator('svg[aria-label*="Propellant"]').waitFor({ timeout: 8000 });
  const correctChoice = beat4.locator(".choice-btn").first();
  await correctChoice.click();
  const choiceState = await correctChoice.getAttribute("data-state");
  if (choiceState !== "correct") {
    throw new Error(`Expected propellant checkpoint data-state="correct", got "${choiceState}"`);
  }

  await assertZeroLeaks(page, "/labs/orbital-mechanics (unlocked)");

  const masteryBtn = page.getByRole("button", { name: /Mastery \(3\/3\)/i });
  await masteryBtn.click();
  const drawerOpen = await page.evaluate(() =>
    Boolean(document.querySelector("dialog.mastery-drawer")?.hasAttribute("open"))
  );
  if (!drawerOpen) throw new Error("Mastery <dialog> drawer failed to open.");
  await page.locator("dialog.mastery-drawer").getByRole("button", { name: "Close" }).click();
  const drawerStillOpen = await page.evaluate(() =>
    Boolean(document.querySelector("dialog.mastery-drawer")?.hasAttribute("open"))
  );
  if (drawerStillOpen) throw new Error("Mastery <dialog> drawer failed to close.");

  // 3. Sandbox (/sandbox): Unit 5 Radar EKF preview + Sabotage R + theme persistence
  await page
    .getByRole("link", { name: /Sandbox/i })
    .first()
    .click();
  const dock = page.locator(".sandbox-dock");
  await dock.waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: /Expose overconfident noise/i }).click();
  await Promise.all([
    page.waitForFunction(
      () => {
        const dockEl = document.querySelector(".sandbox-dock");
        const text = dockEl?.textContent ?? "";
        const neesAlert = dockEl?.querySelector('.stat-v[data-alert="true"]');
        return text.includes("EKF RMSE") && text.includes("Sabotage: On") && Boolean(neesAlert);
      },
      undefined,
      { timeout: 8000 }
    ),
    page.locator('svg[aria-label*="Normalized Estimation Error Squared"]').waitFor({
      timeout: 8000,
    }),
    waitForFlightDeck(page),
  ]);
  const dockBox = await dock.boundingBox();
  if (!dockBox || dockBox.height > 260) {
    throw new Error(`Sandbox dock unexpectedly oversized: ${JSON.stringify(dockBox)}`);
  }
  await assertZeroLeaks(page, "/sandbox");

  // Exercise the continuous animation loop and transition back to reduced motion.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  );
  const reducedHudFrame = await page.evaluate(() => {
    const hud = document.querySelector(".stage-backdrop > canvas");
    return hud instanceof HTMLCanvasElement ? hud.toDataURL() : "";
  });
  if (!reducedHudFrame) {
    throw new Error("Missing 2D HUD overlay canvas on /sandbox.");
  }

  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Wait for the motion-change frame to finish before checking subsequent continuous frames.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  );
  const firstMotionHudFrame = await page.evaluate(() => {
    const hud = document.querySelector(".stage-backdrop > canvas");
    return hud instanceof HTMLCanvasElement ? hud.toDataURL() : "";
  });
  await page.waitForFunction(
    (prevFrame) => {
      const hud = document.querySelector(".stage-backdrop > canvas");
      return hud instanceof HTMLCanvasElement && hud.toDataURL() !== prevFrame;
    },
    firstMotionHudFrame,
    { timeout: 6000 }
  );

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(
    (expectedFrame) => {
      const hud = document.querySelector(".stage-backdrop > canvas");
      return hud instanceof HTMLCanvasElement && hud.toDataURL() === expectedFrame;
    },
    reducedHudFrame,
    { timeout: 6000 }
  );

  // Confirm reduced-motion rendering actually stops while idle and resumes on state change.
  const idleHudRedraws = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const hud = document.querySelector(".stage-backdrop > canvas");
        const ctx = hud instanceof HTMLCanvasElement ? hud.getContext("2d") : null;
        if (!ctx) {
          resolve(-1);
          return;
        }
        let redraws = 0;
        const origClearRect = ctx.clearRect.bind(ctx);
        ctx.clearRect = (...args) => {
          redraws += 1;
          return origClearRect(...args);
        };
        globalThis.__hudRedrawTracker = {
          count: () => redraws,
          restore: () => {
            ctx.clearRect = origClearRect;
            delete globalThis.__hudRedrawTracker;
          },
        };
        let remaining = 4;
        const step = () => {
          remaining -= 1;
          if (remaining <= 0) {
            resolve(redraws);
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      })
  );
  if (idleHudRedraws !== 0) {
    throw new Error(
      `Expected 0 reduced-motion HUD redraws while idle, observed ${idleHudRedraws}`
    );
  }

  const themeBtn = page.getByRole("button", { name: /Paper Light|Observatory Dark/i });
  const initialBtnText = await themeBtn.innerText();
  const expectedScheme = initialBtnText.includes("Paper Light") ? "light" : "dark";
  await themeBtn.click();

  await page.waitForFunction(() => (globalThis.__hudRedrawTracker?.count() ?? 0) > 0, undefined, {
    timeout: 4000,
  });
  await page.evaluate(() => globalThis.__hudRedrawTracker?.restore());

  const metaContent = await page.locator('meta[name="color-scheme"]').getAttribute("content");
  if (metaContent !== expectedScheme) {
    throw new Error(
      `Expected meta[name="color-scheme"] to be "${expectedScheme}", got "${metaContent}"`
    );
  }

  await page.reload({ waitUntil: "load" });
  // The server renders the dock with the default theme. Its first reading comes
  // from the worker after hydration and theme restoration.
  await Promise.all([
    dock.waitFor({ timeout: 10000 }),
    dock.locator(".stat-v").first().waitFor({ timeout: 10000 }),
    waitForFlightDeck(page),
  ]);
  const reloadedMeta = await page.locator('meta[name="color-scheme"]').getAttribute("content");
  if (reloadedMeta !== expectedScheme) {
    throw new Error(
      `Theme "${expectedScheme}" did not persist across reload: got "${reloadedMeta}"`
    );
  }

  if (screenshotDir) {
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
} catch (error) {
  if (serverLogs) console.error(serverLogs);
  throw error;
} finally {
  await Promise.all([
    stopPreview(),
    launching.then(
      (browser) => browser.close(),
      () => {}
    ),
  ]);
}

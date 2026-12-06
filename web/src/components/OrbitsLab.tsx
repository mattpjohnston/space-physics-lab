import { useEffect, useId, useRef, useState } from "react";
import type { OrbitsStageController, StageMission } from "../graphics/OrbitsStageController";
import { createLocalProgressStore } from "../lib/progressStore";
import {
  LAB1_CROSS_LAB_LINKS,
  LAB1_SOURCES,
  exportSocraticMarkdown,
  type EntryLens,
} from "../lib/socratic";
import { OrbitalSonifier } from "../lib/sonification";
import { EARTH, MARS } from "../physics/orbits";
import type {
  EkfWorkerPayload,
  HohmannWorkerPayload,
  OrbitWorkerRequest,
  OrbitWorkerResponse,
} from "../workers/orbits.worker";
import { EkfNeesChart, TsiolkovskyChart } from "./TelemetryCharts";

const progressStore = createLocalProgressStore("space-physics-lab");

type UiMode = "guided" | "cockpit";

const LENS_COPY: Record<EntryLens, { title: string; focus: string }> = {
  physics: {
    title: "Conservation & Numerical Integration",
    focus:
      "Track specific orbital energy v^2/2 - mu/r and angular momentum r x v. Notice how equal-time markers compress at apoapsis and accelerate through periapsis.",
  },
  space: {
    title: "Interplanetary Delta-V & Rocket Equation",
    focus:
      "Heliocentric Hohmann transfers trade time for minimum propellant. Lowering Isp exponentially inflates the required propellant mass fraction.",
  },
  ml_estimation: {
    title: "Joseph-Form EKF & Calibration (NEES)",
    focus:
      "Radar measures only range and bearing, yet gravity-gradient Jacobians couple position into velocity—collapsing tracking RMSE while keeping 4-DOF NEES calibrated.",
  },
};

export function OrbitsLab() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const sonifierRef = useRef<OrbitalSonifier | null>(null);
  const requestIdRef = useRef(0);
  const missionHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const stageTitleId = useId();
  const [mission, setMission] = useState<StageMission>("hohmann");
  const [lens, setLens] = useState<EntryLens>("space");
  const [mode, setMode] = useState<UiMode>("guided");
  const [soundOn, setSoundOn] = useState(false);
  const [isDark, setIsDark] = useState(true);
  const [showGravityWell, setShowGravityWell] = useState(true);
  const [webGpuReady, setWebGpuReady] = useState<"loading" | "ready" | "fallback">("loading");

  // Productive Failure gate
  const [predDv, setPredDv] = useState("6.5");
  const [predDays, setPredDays] = useState("240");
  const [pfCommitted, setPfCommitted] = useState(false);

  // Mission 1A sliders
  const [targetAu, setTargetAu] = useState(
    (MARS.semiMajorAxisKm ?? 227939200) / (EARTH.semiMajorAxisKm ?? 149597870.7),
  );
  const [ispS, setIspS] = useState(350);

  // Mission 1B EKF sliders
  const [rangeSigmaKm, setRangeSigmaKm] = useState(25);
  const [bearingSigmaMrad, setBearingSigmaMrad] = useState(2.0);
  const [eccentricity, setEccentricity] = useState(0.25);

  const [hohmannData, setHohmannData] = useState<HohmannWorkerPayload | null>(null);
  const [ekfData, setEkfData] = useState<EkfWorkerPayload | null>(null);
  const [copiedBanner, setCopiedBanner] = useState(false);
  const [exportedBanner, setExportedBanner] = useState(false);

  // Hydrate learner Productive Failure state and active lens from versioned ProgressStore
  useEffect(() => {
    void progressStore.load().then((snap) => {
      const savedEntry = snap.decisions["earth-mars-hohmann-budget"];
      if (savedEntry?.chosenOption) {
        try {
          const parsed = JSON.parse(savedEntry.chosenOption) as { dv?: string; days?: string };
          if (typeof parsed.dv === "string") setPredDv(parsed.dv);
          if (typeof parsed.days === "string") setPredDays(parsed.days);
        } catch {
          // Ignore legacy plain-text entries
        }
        setPfCommitted(true);
      }
      const savedLens = snap.preferences.activeLens;
      if (savedLens === "physics" || savedLens === "space" || savedLens === "ml_estimation") {
        setLens(savedLens);
      }
    });
  }, []);

  // Sync light/dark theme with <meta name="color-scheme"> and localStorage
  useEffect(() => {
    const syncResolvedTheme = () => {
      const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
      let stored: string | null = null;
      try {
        stored = localStorage.getItem("color-scheme");
      } catch {
        stored = null;
      }
      const content = stored === "dark" || stored === "light" ? stored : "light dark";
      if (meta) {
        meta.content = content;
      }
      document.documentElement.style.colorScheme = "";
      if (content === "dark") {
        setIsDark(true);
      } else if (content === "light") {
        setIsDark(false);
      } else {
        setIsDark(window.matchMedia("(prefers-color-scheme: dark)").matches);
      }
    };

    syncResolvedTheme();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", syncResolvedTheme);
    window.addEventListener("storage", syncResolvedTheme);
    return () => {
      mq.removeEventListener("change", syncResolvedTheme);
      window.removeEventListener("storage", syncResolvedTheme);
    };
  }, []);

  const toggleTheme = () => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    const nextDark = !isDark;
    const targetLiteral = nextDark ? "dark" : "light";
    const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;

    try {
      if (nextDark === systemDark) {
        localStorage.removeItem("color-scheme");
        if (meta) meta.content = "light dark";
      } else {
        localStorage.setItem("color-scheme", targetLiteral);
        if (meta) meta.content = targetLiteral;
      }
    } catch {
      if (meta) meta.content = targetLiteral;
    }
    setIsDark(nextDark);
  };

  // Mount Three.js WebGPU controller client-side only
  useEffect(() => {
    let active = true;
    const host = stageHostRef.current;
    if (!host) return;

    const sonifier = new OrbitalSonifier();
    sonifierRef.current = sonifier;

    void import("../graphics/OrbitsStageController")
      .then(({ OrbitsStageController }) =>
        OrbitsStageController.mount(host, (normSpeed) => {
          sonifier.updateNormalizedSpeed(normSpeed);
        }),
      )
      .then((ctrl) => {
        if (!active) {
          ctrl.dispose();
          return;
        }
        controllerRef.current = ctrl;
        setWebGpuReady("ready");
      })
      .catch(() => {
        if (active) setWebGpuReady("fallback");
      });

    return () => {
      active = false;
      controllerRef.current?.dispose();
      controllerRef.current = null;
      sonifier.dispose();
      sonifierRef.current = null;
    };
  }, []);

  // Spawn dedicated Float64Array physics Worker
  useEffect(() => {
    const worker = new Worker(new URL("../workers/orbits.worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<OrbitWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === "hohmann") {
        setHohmannData(msg);
      } else if (msg.kind === "ekf") {
        setEkfData(msg);
      }
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Dispatch zero-copy physics computations whenever sliders change
  useEffect(() => {
    const worker = workerRef.current;
    if (!worker) return;
    requestIdRef.current += 1;
    const requestId = requestIdRef.current;

    if (mission === "hohmann") {
      const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
      const req: OrbitWorkerRequest = {
        kind: "hohmann",
        requestId,
        r1Km,
        r2Km: r1Km * targetAu,
        ispS,
        steps: 180,
      };
      worker.postMessage(req);
    } else {
      const req: OrbitWorkerRequest = {
        kind: "ekf",
        requestId,
        rangeSigmaKm,
        bearingSigmaRad: bearingSigmaMrad * 1e-3,
        eccentricity,
        seed: 42,
      };
      worker.postMessage(req);
    }
  }, [mission, targetAu, ispS, rangeSigmaKm, bearingSigmaMrad, eccentricity]);

  // Push worker buffers to Three.js stage
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || webGpuReady !== "ready") return;
    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;

    if (mission === "hohmann" && hohmannData) {
      ctrl.updateScene({
        mission: "hohmann",
        isDark,
        showGravityWell,
        r1Km,
        r2Km: r1Km * targetAu,
        transferStates: hohmannData.transferStates,
      });
    } else if (mission === "ekf" && ekfData) {
      ctrl.updateScene({
        mission: "ekf",
        isDark,
        showGravityWell: false,
        r1Km,
        r2Km: r1Km * targetAu,
        truthStates: ekfData.ekf.truthStates,
        rawXY: ekfData.ekf.rawXY,
        estStates: ekfData.ekf.estStates,
        covEllipses: ekfData.ekf.covEllipses,
        meanNees: ekfData.ekf.meanNees,
      });
    }
  }, [mission, isDark, showGravityWell, targetAu, hohmannData, ekfData, webGpuReady]);

  const toggleViewMode = () => {
    const nextMode: UiMode = mode === "guided" ? "cockpit" : "guided";
    const apply = () => setMode(nextMode);
    if (!document.startViewTransition) {
      apply();
      missionHeadingRef.current?.focus();
      return;
    }
    const transition = document.startViewTransition(apply);
    void transition.finished.finally(() => {
      missionHeadingRef.current?.focus();
    });
  };

  const commitHohmannPrediction = () => {
    setPfCommitted(true);
    void progressStore.recordDecision(
      "earth-mars-hohmann-budget",
      JSON.stringify({ dv: predDv, days: predDays }),
    );
  };

  const exportProgressSnapshot = async () => {
    const json = await progressStore.exportJson();
    try {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "space-physics-lab-progress.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      await navigator.clipboard?.writeText(json).catch(() => undefined);
    }
    setExportedBanner(true);
    window.setTimeout(() => setExportedBanner(false), 3000);
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    sonifierRef.current?.setEnabled(next);
  };

  const copySocraticPacket = async () => {
    const markdown = exportSocraticMarkdown({
      labId: "lab-01-orbital-mechanics",
      missionId: mission === "hohmann" ? "earth-mars-hohmann-budget" : "noisy-polar-orbit-ekf",
      activeLens: lens,
      productiveFailureCommitted: pfCommitted,
      learnerPrediction: {
        predicted_total_dv_km_s: Number(predDv) || 0,
        predicted_transfer_days: Number(predDays) || 0,
      },
      simulationState:
        mission === "hohmann"
          ? { target_au: targetAu, isp_s: ispS }
          : {
              eccentricity,
              range_sigma_km: rangeSigmaKm,
              bearing_sigma_mrad: bearingSigmaMrad,
            },
      groundTruth:
        mission === "hohmann" && hohmannData
          ? {
              total_dv_km_s: Number(hohmannData.transfer.totalDvKmS.toFixed(4)),
              transfer_time_days: Number(hohmannData.transfer.transferTimeDays.toFixed(1)),
              propellant_mass_fraction: Number(hohmannData.propellantFraction.toFixed(4)),
            }
          : ekfData
            ? {
                ekf_position_rmse_km: Number(ekfData.ekf.positionRmseKm.toFixed(2)),
                raw_position_rmse_km: Number(ekfData.ekf.rawPositionRmseKm.toFixed(2)),
                mean_nees: Number(ekfData.ekf.meanNees.toFixed(2)),
              }
            : {},
      subskills: [
        {
          subskillId: "1A.4",
          label: "Hohmann transfer orbits & delta-v budgets",
          level: pfCommitted ? 3 : 1,
          lens: "space",
        },
        {
          subskillId: "1B.3",
          label: "EKF NEES consistency & polar measurement fusion",
          level: ekfData ? 3 : 1,
          lens: "ml_estimation",
        },
      ],
      sources: LAB1_SOURCES,
      crossLabLinks: LAB1_CROSS_LAB_LINKS,
      promptQuestion:
        mission === "hohmann"
          ? "Why is heliocentric Earth->Mars delta-v (~5.59 km/s) lower than reaching LEO, yet demands steep propellant fractions?"
          : "How does the EKF infer velocity accurately when radar observes only scalar range and bearing?",
    });

    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedBanner(true);
      window.setTimeout(() => setCopiedBanner(false), 2600);
    } catch {
      setCopiedBanner(false);
    }
  };

  return (
    <div className="lab-shell">
      <div className="stage-backdrop" aria-labelledby={stageTitleId}>
        <div ref={stageHostRef} className="stage-canvas-host" />
        {webGpuReady !== "ready" ? (
          <div className="stage-fallback">
            {webGpuReady === "loading"
              ? "Initializing Three.js WebGPU stage & Float64 physics worker..."
              : "WebGPU/WebGL context unavailable — analytical telemetry remains active."}
          </div>
        ) : null}
      </div>

      <header className="top-rail">
        <div className="brand-cluster">
          <span className="brand-kicker">SPACE-PHYSICS-LAB // EXHIBIT 01</span>
          <h1 id={stageTitleId} className="brand-title">
            Orbital Mechanics &amp; Kalman Estimation
          </h1>
        </div>

        <nav className="rail-controls" aria-label="Exhibit controls">
          <div className="segmented" role="group" aria-label="Mission mode">
            <button
              type="button"
              className="seg-btn"
              aria-pressed={mission === "hohmann"}
              onClick={() => {
                setMission("hohmann");
                if (lens === "ml_estimation") setLens("space");
              }}
            >
              1A · Hohmann Transfer
            </button>
            <button
              type="button"
              className="seg-btn"
              aria-pressed={mission === "ekf"}
              onClick={() => {
                setMission("ekf");
                setLens("ml_estimation");
              }}
            >
              1B · Polar EKF
            </button>
          </div>

          <div className="segmented" role="group" aria-label="Entry lens">
            <button
              type="button"
              className="seg-btn"
              aria-pressed={lens === "physics"}
              onClick={() => {
                setLens("physics");
                void progressStore.setPreference("activeLens", "physics");
              }}
            >
              Physics
            </button>
            <button
              type="button"
              className="seg-btn"
              aria-pressed={lens === "space"}
              onClick={() => {
                setLens("space");
                void progressStore.setPreference("activeLens", "space");
              }}
            >
              Space
            </button>
            <button
              type="button"
              className="seg-btn"
              aria-pressed={lens === "ml_estimation"}
              onClick={() => {
                setLens("ml_estimation");
                setMission("ekf");
                void progressStore.setPreference("activeLens", "ml_estimation");
              }}
            >
              ML / EKF
            </button>
          </div>

          <button
            type="button"
            className="rail-btn"
            data-active={mode === "cockpit"}
            onClick={toggleViewMode}
          >
            {mode === "guided" ? "Enter Cockpit" : "Guided Mode"}
          </button>

          <button
            type="button"
            className="rail-btn"
            data-active={soundOn}
            onClick={toggleSound}
            aria-pressed={soundOn}
          >
            {soundOn ? "Doppler Sound: On" : "Sound: Off"}
          </button>

          <button type="button" className="rail-btn" onClick={toggleTheme}>
            {isDark ? "Paper Light" : "Observatory Dark"}
          </button>
        </nav>
      </header>

      <main className="workspace-grid" data-mode={mode}>
        <section className="narrative-rail" aria-label="Interactive mission panel">
          <div className="panel-header">
            <span className="meta-line">
              LENS: {lens.toUpperCase()} // ENGINE: F64 WORKER + WEBGPU
            </span>
            <h2 ref={missionHeadingRef} tabIndex={-1} className="mission-heading">
              {LENS_COPY[lens].title}
            </h2>
            <p className="prose-body">{LENS_COPY[lens].focus}</p>
          </div>

          {mission === "hohmann" ? (
            <>
              <div className="pf-card">
                <h3 className="pf-title">Productive Failure Gate — Predict Before Seeing</h3>
                <p className="prose-body">
                  Before reading the telemetry, estimate the minimum two-impulse heliocentric
                  Earth→Mars transfer Δv and flight time:
                </p>
                <div className="input-row">
                  <label className="field-label">
                    Total Δv guess (km/s)
                    <input
                      type="number"
                      step="0.1"
                      className="num-input"
                      value={predDv}
                      onChange={(e) => setPredDv(e.target.value)}
                    />
                  </label>
                  <label className="field-label">
                    Transfer days guess
                    <input
                      type="number"
                      step="1"
                      className="num-input"
                      value={predDays}
                      onChange={(e) => setPredDays(e.target.value)}
                    />
                  </label>
                </div>
                <button type="button" className="primary-btn" onClick={commitHohmannPrediction}>
                  {pfCommitted
                    ? "Prediction Committed — Ground Truth Unlocked"
                    : "Commit Prediction & Unlock Solver"}
                </button>
              </div>

              {pfCommitted && hohmannData ? (
                <div className="metrics-strip">
                  <div className="metric-cell">
                    <span className="metric-k">Total Hohmann Δv</span>
                    <span className="metric-v">
                      {hohmannData.transfer.totalDvKmS.toFixed(3)} km/s
                    </span>
                  </div>
                  <div className="metric-cell">
                    <span className="metric-k">Transfer Time</span>
                    <span className="metric-v">
                      {hohmannData.transfer.transferTimeDays.toFixed(1)} days
                    </span>
                  </div>
                  <div className="metric-cell">
                    <span className="metric-k">Departure / Arrival</span>
                    <span className="metric-v">
                      {hohmannData.transfer.dv1KmS.toFixed(2)} +{" "}
                      {hohmannData.transfer.dv2KmS.toFixed(2)}
                    </span>
                  </div>
                  <div className="metric-cell">
                    <span className="metric-k">Propellant Mass</span>
                    <span className="metric-v">
                      {(hohmannData.propellantFraction * 100).toFixed(1)}%
                    </span>
                  </div>
                </div>
              ) : null}

              <div className="slider-group">
                <label className="slider-row">
                  <span className="slider-head">
                    <span>Target Semi-Major Axis (AU)</span>
                    <span className="slider-val">{targetAu.toFixed(2)} AU</span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min="1.10"
                    max="2.50"
                    step="0.01"
                    value={targetAu}
                    onChange={(e) => setTargetAu(Number(e.target.value))}
                  />
                </label>

                <label className="slider-row">
                  <span className="slider-head">
                    <span>Engine Specific Impulse (Isp)</span>
                    <span className="slider-val">{ispS.toFixed(0)} s</span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min="220"
                    max="900"
                    step="10"
                    value={ispS}
                    onChange={(e) => setIspS(Number(e.target.value))}
                  />
                </label>

                <label className="field-label">
                  <span>
                    <input
                      type="checkbox"
                      checked={showGravityWell}
                      onChange={(e) => setShowGravityWell(e.target.checked)}
                    />{" "}
                    Show 3D -GM/r Gravity-Well Funnel
                  </span>
                </label>
              </div>

              {hohmannData ? (
                <TsiolkovskyChart deltaVKmS={hohmannData.transfer.totalDvKmS} ispS={ispS} />
              ) : null}
            </>
          ) : (
            <>
              {ekfData ? (
                <div className="metrics-strip">
                  <div className="metric-cell">
                    <span className="metric-k">Raw Radar RMSE</span>
                    <span className="metric-v">{ekfData.ekf.rawPositionRmseKm.toFixed(2)} km</span>
                  </div>
                  <div className="metric-cell">
                    <span className="metric-k">EKF Position RMSE</span>
                    <span className="metric-v">{ekfData.ekf.positionRmseKm.toFixed(2)} km</span>
                  </div>
                  <div className="metric-cell">
                    <span className="metric-k">Velocity RMSE</span>
                    <span className="metric-v">
                      {(ekfData.ekf.velocityRmseKmS * 1000).toFixed(2)} m/s
                    </span>
                  </div>
                  <div className="metric-cell">
                    <span className="metric-k">Mean NEES (4 DOF)</span>
                    <span className="metric-v">{ekfData.ekf.meanNees.toFixed(2)}</span>
                  </div>
                </div>
              ) : null}

              <div className="slider-group">
                <label className="slider-row">
                  <span className="slider-head">
                    <span>Orbital Eccentricity (e)</span>
                    <span className="slider-val">{eccentricity.toFixed(2)}</span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min="0.05"
                    max="0.55"
                    step="0.01"
                    value={eccentricity}
                    onChange={(e) => setEccentricity(Number(e.target.value))}
                  />
                </label>

                <label className="slider-row">
                  <span className="slider-head">
                    <span>Radar Range Noise (sigma_r)</span>
                    <span className="slider-val">{rangeSigmaKm.toFixed(0)} km</span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min="5"
                    max="100"
                    step="5"
                    value={rangeSigmaKm}
                    onChange={(e) => setRangeSigmaKm(Number(e.target.value))}
                  />
                </label>

                <label className="slider-row">
                  <span className="slider-head">
                    <span>Bearing Noise (sigma_theta)</span>
                    <span className="slider-val">{bearingSigmaMrad.toFixed(1)} mrad</span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min="0.5"
                    max="8.0"
                    step="0.5"
                    value={bearingSigmaMrad}
                    onChange={(e) => setBearingSigmaMrad(Number(e.target.value))}
                  />
                </label>
              </div>

              {ekfData ? (
                <EkfNeesChart nees={ekfData.ekf.nees} meanNees={ekfData.ekf.meanNees} />
              ) : null}
            </>
          )}

          <div className="input-row">
            <button type="button" className="primary-btn" onClick={() => void copySocraticPacket()}>
              Copy Socratic Context Packet
            </button>
            <button
              type="button"
              id="btn-export-progress"
              className="primary-btn"
              onClick={() => void exportProgressSnapshot()}
            >
              {exportedBanner ? "Exported Progress JSON" : "Export Progress JSON"}
            </button>
          </div>
          {copiedBanner ? (
            <span className="status-pill" role="status">
              Copied packet to clipboard — paste into socratic-tutor.
            </span>
          ) : null}
        </section>

        <aside className="hud-corner" aria-label="Cross-lab bridge and sources">
          <span className="meta-line">CROSS-LAB FIRST-PRINCIPLES BRIDGE</span>
          <p className="prose-body">
            Comparing Kalman estimation? See linear Bayesian tyre-wear filtering (<code>M1-v2</code>
            ) in the sibling F1 lab:
          </p>
          <a
            className="bridge-link"
            href={LAB1_CROSS_LAB_LINKS[0].url}
            target="_blank"
            rel="noreferrer"
          >
            f1-strategy-lab · Linear Kalman Filter (M1-v2)
          </a>
          <span className="meta-line">Drag 3D viewport to orbit · Scroll to zoom</span>
        </aside>
      </main>
    </div>
  );
}

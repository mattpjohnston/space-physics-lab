import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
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

const progressStore = createLocalProgressStore();

type UiMode = "guided" | "cockpit";
type ScaffoldTier = "guided" | "engineer" | "adversarial";

const LENS_COPY: Record<EntryLens, { title: string; focus: string }> = {
  physics: {
    title: "Conservation & Numerical Integration",
    focus:
      "Track specific orbital energy v²/2 − μ/r and angular momentum r × v. Equal-time ticks bunch near apoapsis and whip past periapsis.",
  },
  space: {
    title: "Interplanetary Delta-V & Rocket Equation",
    focus:
      "Minimum-energy Hohmann ellipses trade transfer duration for Δv. Lowering Isp triggers exponential growth in propellant mass fraction.",
  },
  ml_estimation: {
    title: "Joseph-Form EKF & Calibration (NEES)",
    focus:
      "Ground radar measures only scalar range and bearing, yet gravity-gradient Jacobians couple position error into velocity to collapse tracking RMSE.",
  },
};

const RETRIEVAL_CHECKS = {
  hohmann: {
    id: "check-hohmann-propellant",
    prompt: "Check understanding: Why does cutting Isp in half hit mission payload so sharply?",
    options: [
      {
        id: "exp",
        label: "Propellant fraction scales exponentially as 1 − exp(−Δv / Isp·g₀).",
        correct: true,
      },
      {
        id: "linear",
        label: "Gravity-well depth doubles inside 1 AU.",
        correct: false,
      },
    ],
    explanation:
      "Tsiolkovsky's exponential rocket equation compounds every extra m/s of delta-v when accelerating unburned fuel.",
  },
  ekf: {
    id: "check-ekf-observability",
    prompt: "Check understanding: Radar never observes velocity directly. How does EKF recover it?",
    options: [
      {
        id: "jacobian",
        label:
          "Two-body dynamics and F = I + Δt·J couple positional residuals into velocity state.",
        correct: true,
      },
      {
        id: "smooth",
        label: "Simple moving average over noisy polar measurements.",
        correct: false,
      },
    ],
    explanation:
      "Off-diagonal terms Δt·I in the state transition matrix map sequential range/bearing corrections directly into vx and vy.",
  },
} as const;

function sliderStyle(val: number, min: number, max: number): CSSProperties {
  const pct = Math.min(100, Math.max(0, ((val - min) / (max - min)) * 100));
  return { "--slider-progress": `${pct.toFixed(1)}%` } as CSSProperties;
}

export function OrbitsLab() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const sonifierRef = useRef<OrbitalSonifier | null>(null);
  const requestIdRef = useRef(0);
  const missionHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const stageTitleId = useId();
  const [mission, setMission] = useState<StageMission>("hohmann");
  const [lens, setLens] = useState<EntryLens>("space");
  const [mode, setMode] = useState<UiMode>("guided");
  const [scaffold, setScaffold] = useState<ScaffoldTier>("guided");
  const [soundOn, setSoundOn] = useState(false);
  const [isDark, setIsDark] = useState(true);
  const [showGravityWell, setShowGravityWell] = useState(true);
  const [webGpuReady, setWebGpuReady] = useState<"loading" | "ready" | "fallback">("loading");

  // Productive Failure gate
  const [predDv, setPredDv] = useState("6.5");
  const [predDays, setPredDays] = useState("240");
  const [pfCommitted, setPfCommitted] = useState(false);
  const [checkChoices, setCheckChoices] = useState<Record<string, string>>({});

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

  useEffect(() => {
    void progressStore.load().then((snap) => {
      const savedEntry = snap.decisions["earth-mars-hohmann-budget"];
      if (savedEntry?.chosenOption) {
        try {
          const parsed = JSON.parse(savedEntry.chosenOption) as { dv?: string; days?: string };
          if (typeof parsed.dv === "string") setPredDv(parsed.dv);
          if (typeof parsed.days === "string") setPredDays(parsed.days);
        } catch {
          // Ignore invalid saved JSON
        }
        setPfCommitted(true);
      }
      const nextChecks: Record<string, string> = {};
      for (const k of ["check-hohmann-propellant", "check-ekf-observability"]) {
        const val = snap.decisions[k]?.chosenOption;
        if (val) nextChecks[k] = val;
      }
      setCheckChoices(nextChecks);

      const savedLens = snap.preferences.activeLens;
      if (savedLens === "physics" || savedLens === "space" || savedLens === "ml_estimation") {
        setLens(savedLens);
      }
    });
  }, []);

  // Sync light/dark theme defaulting to Observatory Dark unless user selects Paper Light
  useEffect(() => {
    const syncResolvedTheme = () => {
      const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
      let stored: string | null = null;
      try {
        stored = localStorage.getItem("color-scheme");
      } catch {
        stored = null;
      }
      const content = stored === "light" || stored === "dark" ? stored : "dark";
      if (meta) {
        meta.content = content;
      }
      document.documentElement.style.colorScheme = "";
      setIsDark(content !== "light");
    };

    syncResolvedTheme();
    window.addEventListener("storage", syncResolvedTheme);
    return () => {
      window.removeEventListener("storage", syncResolvedTheme);
    };
  }, []);

  const toggleTheme = () => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    const nextDark = !isDark;
    const targetLiteral = nextDark ? "dark" : "light";
    try {
      localStorage.setItem("color-scheme", targetLiteral);
    } catch {
      // Ignore storage quota blocks
    }
    if (meta) meta.content = targetLiteral;
    setIsDark(nextDark);
  };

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
        filterRScale: scaffold === "adversarial" ? 0.06 : 1.0,
      };
      worker.postMessage(req);
    }
  }, [mission, targetAu, ispS, rangeSigmaKm, bearingSigmaMrad, eccentricity, scaffold]);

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

  const answerCheck = (checkId: string, optionId: string) => {
    setCheckChoices((prev) => ({ ...prev, [checkId]: optionId }));
    void progressStore.recordDecision(checkId, optionId);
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
          ? { target_au: targetAu, isp_s: ispS, scaffold_tier: scaffold }
          : {
              eccentricity,
              range_sigma_km: rangeSigmaKm,
              bearing_sigma_mrad: bearingSigmaMrad,
              filter_r_scale: scaffold === "adversarial" ? 0.06 : 1.0,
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
          level: pfCommitted ? (checkChoices["check-hohmann-propellant"] === "exp" ? 4 : 3) : 1,
          lens: "space",
        },
        {
          subskillId: "1B.3",
          label: "EKF NEES consistency & polar measurement fusion",
          level: checkChoices["check-ekf-observability"] === "jacobian" ? 4 : ekfData ? 3 : 1,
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

  const activeCheck = RETRIEVAL_CHECKS[mission];
  const chosenCheckOpt = checkChoices[activeCheck.id];
  const neesAlert = (ekfData?.ekf.meanNees ?? 4.0) > 10.0;
  const masteryCount =
    (pfCommitted ? 1 : 0) +
    (checkChoices["check-hohmann-propellant"] === "exp" ? 1 : 0) +
    (checkChoices["check-ekf-observability"] === "jacobian" ? 1 : 0);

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
          <span className="brand-badge">Lab 01</span>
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

          <button type="button" className="rail-btn" onClick={() => drawerRef.current?.showModal()}>
            Mastery ({masteryCount}/3)
          </button>

          <button
            type="button"
            className="rail-btn"
            data-active={soundOn}
            onClick={toggleSound}
            aria-pressed={soundOn}
          >
            {soundOn ? "Audio: On" : "Audio: Off"}
          </button>

          <button type="button" className="rail-btn" onClick={toggleTheme}>
            {isDark ? "Paper Light" : "Observatory Dark"}
          </button>
        </nav>
      </header>

      <main className="workspace-grid" data-mode={mode}>
        <section className="narrative-rail" aria-label="Interactive mission panel">
          <div className="panel-header">
            <div className="panel-top-meta">
              <span>Float64 Worker + WebGPU</span>
              <span>{mission === "hohmann" ? "Mission 1A" : "Mission 1B"}</span>
            </div>
            <h2 ref={missionHeadingRef} tabIndex={-1} className="mission-heading">
              {LENS_COPY[lens].title}
            </h2>
            <p className="prose-body guided-only">{LENS_COPY[lens].focus}</p>
          </div>

          {/* 3-Tier Adaptive Scaffolding Switch */}
          <div className="scaffold-bar" role="group" aria-label="Scaffolding tier">
            <button
              type="button"
              className="scaffold-btn"
              aria-pressed={scaffold === "guided"}
              onClick={() => setScaffold("guided")}
            >
              Guided
            </button>
            <button
              type="button"
              className="scaffold-btn"
              aria-pressed={scaffold === "engineer"}
              onClick={() => setScaffold("engineer")}
            >
              Engineer Math
            </button>
            <button
              type="button"
              className="scaffold-btn"
              data-danger="true"
              aria-pressed={scaffold === "adversarial"}
              onClick={() => setScaffold("adversarial")}
            >
              Sabotage
            </button>
          </div>

          {scaffold === "engineer" ? (
            <div className="callout-card guided-only">
              <strong>First-principles equations</strong>
              <pre className="formula-block">
                {mission === "hohmann"
                  ? "v² = μ(2/r − 1/a)\nm_p / m₀ = 1 − exp(−Δv / (Isp · g₀))"
                  : "P_upd = (I−KH)P(I−KH)ᵀ + KRKᵀ\nNEES  = (x−x̂)ᵀ P⁻¹ (x−x̂)  [E=4.0]"}
              </pre>
            </div>
          ) : scaffold === "adversarial" ? (
            <div className="callout-card" data-variant="adversarial">
              {mission === "ekf" ? (
                <span>
                  <strong>Sabotage active (R×0.06):</strong> The EKF claims radar is 4× sharper than
                  physics allows. Watch Mean NEES spike above 10 and the 3σ ellipse turn vermilion.
                </span>
              ) : (
                <span>
                  <strong>Mission Challenge:</strong> Reach 2.20 AU keeping propellant fraction
                  under 70% — test why chemical Isp (&le;450 s) hits an exponential wall.
                </span>
              )}
            </div>
          ) : null}

          {mission === "hohmann" ? (
            <>
              <div className="pf-card guided-only">
                <h3 className="pf-title">Predict Before Unlocking Solver</h3>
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
                    <span
                      className="metric-v"
                      data-alert={
                        scaffold === "adversarial" && hohmannData.propellantFraction >= 0.7
                      }
                    >
                      {(hohmannData.propellantFraction * 100).toFixed(1)}%
                    </span>
                  </div>
                </div>
              ) : null}

              <div className="slider-group">
                <label className="slider-row">
                  <span className="slider-head">
                    <span>Target Semi-Major Axis</span>
                    <span className="slider-val">{targetAu.toFixed(2)} AU</span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min="1.10"
                    max="2.50"
                    step="0.01"
                    value={targetAu}
                    style={sliderStyle(targetAu, 1.1, 2.5)}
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
                    style={sliderStyle(ispS, 220, 900)}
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
                    3D −GM/r Gravity-Well Funnel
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
                    <span className="metric-v" data-alert={neesAlert}>
                      {ekfData.ekf.meanNees.toFixed(2)}
                    </span>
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
                    style={sliderStyle(eccentricity, 0.05, 0.55)}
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
                    style={sliderStyle(rangeSigmaKm, 5, 100)}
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
                    style={sliderStyle(bearingSigmaMrad, 0.5, 8.0)}
                    onChange={(e) => setBearingSigmaMrad(Number(e.target.value))}
                  />
                </label>
              </div>

              {ekfData ? (
                <EkfNeesChart nees={ekfData.ekf.nees} meanNees={ekfData.ekf.meanNees} />
              ) : null}
            </>
          )}

          {/* Inline Retrieval Checkpoint (Mnemonic Medium) */}
          <div className="checkpoint-card guided-only">
            <span className="prose-body">{activeCheck.prompt}</span>
            <div className="checkpoint-options">
              {activeCheck.options.map((opt) => {
                const state =
                  chosenCheckOpt === opt.id ? (opt.correct ? "correct" : "wrong") : undefined;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className="choice-btn"
                    data-state={state}
                    onClick={() => answerCheck(activeCheck.id, opt.id)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {chosenCheckOpt ? <span className="prose-body">{activeCheck.explanation}</span> : null}
          </div>

          <button type="button" className="primary-btn" onClick={() => void copySocraticPacket()}>
            Copy Socratic Context Packet
          </button>
          {copiedBanner ? (
            <span className="status-pill" role="status">
              Copied packet to clipboard — paste into socratic-tutor.
            </span>
          ) : null}
        </section>

        <aside className="hud-corner" aria-label="Cross-lab bridge and sources">
          <p className="prose-body">
            Comparing Kalman estimation? See linear Bayesian tyre-wear filtering (<code>M1-v2</code>
            ) in F1 Strategy Lab:
          </p>
          <a
            className="bridge-link"
            href={LAB1_CROSS_LAB_LINKS[0].url}
            target="_blank"
            rel="noreferrer"
          >
            f1-strategy-lab · Linear Kalman Filter
          </a>
          <span className="metric-k">Drag 3D viewport to orbit · Scroll to zoom</span>
        </aside>
      </main>

      {/* Top-layer Native <dialog> Mastery & Self-Calibration Drawer */}
      <dialog
        ref={drawerRef}
        className="mastery-drawer"
        aria-label="Mastery and self-calibration log"
        onClick={(ev) => {
          if (ev.target === drawerRef.current) drawerRef.current?.close();
        }}
      >
        <div className="drawer-head">
          <h2 className="drawer-title">Mastery &amp; Calibration</h2>
          <button type="button" className="rail-btn" onClick={() => drawerRef.current?.close()}>
            Close
          </button>
        </div>

        <div className="mastery-list">
          <div className="mastery-item">
            <div className="slider-head">
              <span>1A.4 · Hohmann Transfer &amp; Tsiolkovsky</span>
              <span className="slider-val">
                Level{" "}
                {pfCommitted ? (checkChoices["check-hohmann-propellant"] === "exp" ? 4 : 3) : 1}/5
              </span>
            </div>
            <div className="mastery-bar-track">
              <div
                className="mastery-bar-fill"
                style={{
                  width: `${((pfCommitted ? (checkChoices["check-hohmann-propellant"] === "exp" ? 4 : 3) : 1) / 5) * 100}%`,
                }}
              />
            </div>
          </div>

          <div className="mastery-item">
            <div className="slider-head">
              <span>1B.3 · Joseph-Form EKF &amp; NEES Consistency</span>
              <span className="slider-val">
                Level {checkChoices["check-ekf-observability"] === "jacobian" ? 4 : ekfData ? 2 : 1}
                /5
              </span>
            </div>
            <div className="mastery-bar-track">
              <div
                className="mastery-bar-fill"
                style={{
                  width: `${((checkChoices["check-ekf-observability"] === "jacobian" ? 4 : ekfData ? 2 : 1) / 5) * 100}%`,
                }}
              />
            </div>
          </div>

          <div className="mastery-item">
            <div className="slider-head">
              <span>Earth→Mars Prediction Calibration</span>
              <span className="slider-val">{pfCommitted ? "Logged" : "Locked"}</span>
            </div>
            {pfCommitted ? (
              <p className="prose-body">
                Δv residual: |{predDv} − 5.594| ={" "}
                <strong>{Math.abs((Number(predDv) || 0) - 5.594).toFixed(2)} km/s</strong> · Time
                residual: |{predDays} − 258.9| ={" "}
                <strong>{Math.abs((Number(predDays) || 0) - 258.9).toFixed(1)} days</strong>
              </p>
            ) : (
              <p className="prose-body">
                Commit your Mission 1A prediction to unlock calibration error.
              </p>
            )}
          </div>
        </div>

        <button type="button" className="primary-btn" onClick={() => void copySocraticPacket()}>
          {copiedBanner ? "Copied Socratic Context Packet" : "Copy Socratic Context Packet"}
        </button>
      </dialog>
    </div>
  );
}

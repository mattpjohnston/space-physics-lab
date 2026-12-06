import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { OrbitsStageController, StageCameraPreset } from "../graphics/OrbitsStageController";
import { useOrbitWorker } from "../hooks/useOrbitWorker";
import { createLocalProgressStore } from "../lib/progressStore";
import { LAB1_CROSS_LAB_LINKS, LAB1_SOURCES, exportSocraticMarkdown } from "../lib/socratic";
import { useLabTheme } from "../lib/theme";
import { EARTH, MARS } from "../physics/orbits";
import { SpaceTopBar } from "./SpaceTopBar";
import { EkfNeesChart, TsiolkovskyChart } from "./TelemetryCharts";

const progressStore = createLocalProgressStore();

const BEAT_CAMERA: readonly {
  readonly id: string;
  readonly mission: "hohmann" | "ekf";
  readonly camera: StageCameraPreset;
}[] = [
  {
    id: "beat-predict",
    mission: "hohmann",
    camera: { azimuth: 0.68, polar: 1.04, radius: 4.45, panOffset: -0.45 },
  },
  {
    id: "beat-funnel",
    mission: "hohmann",
    camera: { azimuth: 0.92, polar: 0.78, radius: 3.1, panOffset: -0.44 },
  },
  {
    id: "beat-rocket",
    mission: "hohmann",
    camera: { azimuth: 0.45, polar: 0.62, radius: 4.15, panOffset: -0.46 },
  },
  {
    id: "beat-ekf",
    mission: "ekf",
    camera: { azimuth: 0.72, polar: 1.06, radius: 3.35, panOffset: -0.44 },
  },
  {
    id: "beat-sabotage",
    mission: "ekf",
    camera: { azimuth: 1.12, polar: 0.96, radius: 3.15, panOffset: -0.44 },
  },
];

function sliderStyle(val: number, min: number, max: number): CSSProperties {
  const pct = Math.min(100, Math.max(0, ((val - min) / (max - min)) * 100));
  return { "--slider-progress": `${pct.toFixed(1)}%` } as CSSProperties;
}

interface GlossaryChipProps {
  readonly term: string;
  readonly summary: string;
}

function GlossaryChip(props: GlossaryChipProps) {
  const popId = useId();
  return (
    <>
      <button type="button" className="glossary-trigger" popoverTarget={popId}>
        {props.term}
      </button>
      <div id={popId} popover="auto" className="glossary-popover">
        <strong>{props.term}:</strong> {props.summary}
      </div>
    </>
  );
}

export function OrbitalEssayLab() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const stageTitleId = useId();

  const { isDark, toggleTheme } = useLabTheme();
  const { hohmannData, ekfData, workerError, requestHohmann, requestEkf } = useOrbitWorker();
  const [webGpuReady, setWebGpuReady] = useState<"loading" | "ready" | "fallback">("loading");
  const [activeBeat, setActiveBeat] = useState(0);
  const [missionOverride, setMissionOverride] = useState<"auto" | "hohmann" | "ekf">("auto");
  const [depthMode, setDepthMode] = useState<"plain" | "engineer">("plain");

  // Learner persistence state (neutral ballpark initial guess until user commits)
  const [predDv, setPredDv] = useState("4.0");
  const [predDays, setPredDays] = useState("180");
  const [pfCommitted, setPfCommitted] = useState(false);
  const [checkChoices, setCheckChoices] = useState<Record<string, string>>({});

  // Interactive physics knobs
  const [showGravityWell, setShowGravityWell] = useState(true);
  const [targetAu, setTargetAu] = useState(
    (MARS.semiMajorAxisKm ?? 227939200) / (EARTH.semiMajorAxisKm ?? 149597870.7),
  );
  const [ispS, setIspS] = useState(350);
  const [eccentricity, setEccentricity] = useState(0.25);
  const [rangeSigmaKm, setRangeSigmaKm] = useState(25);
  const bearingSigmaMrad = 2.0;
  const [sabotageEkf, setSabotageEkf] = useState(false);
  const [copiedBanner, setCopiedBanner] = useState(false);

  const currentMission =
    missionOverride === "auto" ? (BEAT_CAMERA[activeBeat]?.mission ?? "hohmann") : missionOverride;

  useEffect(() => {
    void progressStore.load().then((snap) => {
      if (snap.preferences["depthMode"] === "engineer") {
        setDepthMode("engineer");
      }
      const savedEntry = snap.decisions["earth-mars-hohmann-budget"];
      if (savedEntry?.chosenOption) {
        try {
          const parsed = JSON.parse(savedEntry.chosenOption) as { dv?: string; days?: string };
          if (typeof parsed.dv === "string") setPredDv(parsed.dv);
          if (typeof parsed.days === "string") setPredDays(parsed.days);
        } catch {
          // Ignore invalid JSON
        }
        setPfCommitted(true);
      }
      const nextChecks: Record<string, string> = {};
      for (const k of ["check-hohmann-propellant", "check-ekf-observability"]) {
        const val = snap.decisions[k]?.chosenOption;
        if (val) nextChecks[k] = val;
      }
      setCheckChoices(nextChecks);
    });
  }, []);

  useEffect(() => {
    const sections = Array.from(document.querySelectorAll<HTMLElement>("[data-beat-index]"));
    if (sections.length === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.getAttribute("data-beat-index"));
            if (Number.isInteger(idx)) {
              setMissionOverride("auto");
              setActiveBeat(idx);
            }
          }
        }
      },
      { rootMargin: "-32% 0px -32% 0px", threshold: 0.15 },
    );

    for (const el of sections) io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    const host = stageHostRef.current;
    if (!host) return;

    void import("../graphics/OrbitsStageController")
      .then(({ OrbitsStageController }) => OrbitsStageController.mount(host))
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
    };
  }, []);

  useEffect(() => {
    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
    requestHohmann({
      r1Km,
      r2Km: r1Km * targetAu,
      ispS,
      steps: 180,
    });
  }, [targetAu, ispS, requestHohmann]);

  useEffect(() => {
    requestEkf({
      rangeSigmaKm,
      bearingSigmaRad: bearingSigmaMrad * 1e-3,
      eccentricity,
      seed: 42,
      filterRScale: sabotageEkf ? 0.06 : 1.0,
    });
  }, [eccentricity, rangeSigmaKm, bearingSigmaMrad, sabotageEkf, requestEkf]);

  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || webGpuReady !== "ready") return;
    const preset = BEAT_CAMERA[activeBeat];
    if (preset) ctrl.setCameraPreset(preset.camera);

    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
    if (currentMission === "hohmann" && hohmannData) {
      ctrl.updateScene({
        mission: "hohmann",
        isDark,
        showGravityWell,
        r1Km: hohmannData.transfer.r1Km,
        r2Km: hohmannData.transfer.r2Km,
        transferStates: hohmannData.transferStates,
      });
    } else if (currentMission === "ekf" && ekfData) {
      ctrl.updateScene({
        mission: "ekf",
        isDark,
        showGravityWell: false,
        r1Km,
        r2Km: hohmannData?.transfer.r2Km ?? r1Km * targetAu,
        truthStates: ekfData.ekf.truthStates,
        rawXY: ekfData.ekf.rawXY,
        stationXY: ekfData.ekf.stationXY,
        hasMeasurement: ekfData.ekf.hasMeasurement,
        estStates: ekfData.ekf.estStates,
        covEllipses: ekfData.ekf.covEllipses,
        meanNees: ekfData.ekf.meanNees,
      });
    }
  }, [
    activeBeat,
    currentMission,
    isDark,
    showGravityWell,
    targetAu,
    hohmannData,
    ekfData,
    webGpuReady,
  ]);

  const setAndSaveDepth = (next: "plain" | "engineer") => {
    setDepthMode(next);
    void progressStore.setPreference("depthMode", next);
  };

  const commitPrediction = () => {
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

  const activateBeat = (index: number, mode: "auto" | "hohmann" | "ekf") => {
    setMissionOverride(mode);
    setActiveBeat(index);
  };

  const copySocraticPacket = async () => {
    const markdown = exportSocraticMarkdown({
      labId: "lab-01-orbital-mechanics",
      missionId:
        currentMission === "hohmann" ? "earth-mars-hohmann-budget" : "noisy-polar-orbit-ekf",
      activeLens: currentMission === "hohmann" ? "space" : "ml_estimation",
      productiveFailureCommitted: pfCommitted,
      learnerPrediction: {
        predicted_total_dv_km_s: Number(predDv) || 0,
        predicted_transfer_days: Number(predDays) || 0,
      },
      simulationState: {
        target_au: targetAu,
        isp_s: ispS,
        eccentricity,
        filter_r_scale: sabotageEkf ? 0.06 : 1.0,
      },
      groundTruth:
        currentMission === "hohmann" && hohmannData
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
                visibility_pct: Number((ekfData.ekf.visibilityFraction * 100).toFixed(1)),
              }
            : {},
      subskills: [
        {
          subskillId: "1A.4",
          label: "Hohmann transfer orbits and delta-v budgets",
          level: pfCommitted ? 3 : 1,
          lens: "space",
        },
        {
          subskillId: "1B.3",
          label: "EKF NEES consistency and polar radar fusion",
          level: sabotageEkf ? 4 : 2,
          lens: "ml_estimation",
        },
      ],
      sources: LAB1_SOURCES,
      crossLabLinks: LAB1_CROSS_LAB_LINKS,
      promptQuestion:
        "Why does heliocentric Earth-to-Mars delta-v (~5.59 km/s) demand >80% chemical propellant mass, and how does the EKF predict position and velocity through Earth horizon blackouts?",
    });

    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedBanner(true);
      window.setTimeout(() => setCopiedBanner(false), 2600);
    } catch {
      setCopiedBanner(false);
    }
  };

  const masteryCount =
    (pfCommitted ? 1 : 0) +
    (checkChoices["check-hohmann-propellant"] === "exp" ? 1 : 0) +
    (checkChoices["check-ekf-observability"] === "jacobian" ? 1 : 0);

  const baselineHohmannDv = hohmannData?.transfer.totalDvKmS ?? 5.594;
  const baselineHohmannDays = hohmannData?.transfer.transferTimeDays ?? 258.9;

  return (
    <div className="lab-shell">
      <div className="stage-backdrop" aria-labelledby={stageTitleId}>
        <div ref={stageHostRef} className="stage-canvas-host" />
        {webGpuReady !== "ready" ? (
          <div className="stage-fallback">
            {webGpuReady === "loading"
              ? "Initializing Three.js WebGPU observatory..."
              : "WebGPU unavailable. Analytical telemetry remains active."}
          </div>
        ) : null}
      </div>

      <SpaceTopBar
        activeRoute="lab1"
        isDark={isDark}
        onToggleTheme={toggleTheme}
        extraControls={
          <>
            <div className="depth-switch" role="group" aria-label="Explanation depth">
              <button
                type="button"
                className="depth-btn"
                aria-pressed={depthMode === "plain"}
                onClick={() => setAndSaveDepth("plain")}
              >
                Plain English
              </button>
              <button
                type="button"
                className="depth-btn"
                aria-pressed={depthMode === "engineer"}
                onClick={() => setAndSaveDepth("engineer")}
              >
                Engineer
              </button>
            </div>
            <button
              type="button"
              className="rail-btn"
              onClick={() => drawerRef.current?.showModal()}
            >
              Mastery ({masteryCount}/3)
            </button>
          </>
        }
      />

      <main className="essay-scrim">
        <div className="essay-column">
          {workerError ? <div className="error-banner">{workerError}</div> : null}

          {/* Beat 0: Productive Failure Gate */}
          <section
            data-beat-index="0"
            data-active={activeBeat === 0}
            className="essay-beat"
            tabIndex={-1}
            onMouseEnter={() => activateBeat(0, "auto")}
            onFocus={() => activateBeat(0, "auto")}
          >
            <span className="beat-step">Step 01 | Predict before seeing</span>
            <h1 id={stageTitleId} className="beat-h2">
              How hard is it to fly to Mars?
            </h1>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "A spacecraft leaving Earth already moves fast around the Sun. Before revealing the physics solver, type your honest guess for the extra speed push (delta-v) and travel days required for a fuel-saving transfer orbit to Mars."
                : "Commit an a priori estimate for the total two-impulse Hohmann speed increment and half-ellipse transfer duration between Earth circular orbit (1.00 AU) and Mars (1.52 AU)."}
            </p>
            <div className="glossary-row">
              <GlossaryChip
                term="Delta-v"
                summary="Total change in velocity required from rocket engine burns to reshape an orbit, measured in km/s."
              />
              <GlossaryChip
                term="Hohmann transfer"
                summary="A two-burn ellipse tangent to both starting and destination circular orbits that minimizes total fuel energy."
              />
            </div>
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
            <div>
              <button type="button" className="primary-cta" onClick={commitPrediction}>
                {pfCommitted
                  ? "Prediction committed (ground truth unlocked)"
                  : "Commit prediction and unlock solver"}
              </button>
            </div>

            {pfCommitted && hohmannData ? (
              <div className="inline-metrics">
                <div>
                  <span className="stat-k">Total Hohmann Δv</span>
                  <span className="stat-v">{hohmannData.transfer.totalDvKmS.toFixed(3)} km/s</span>
                </div>
                <div>
                  <span className="stat-k">Transfer Time</span>
                  <span className="stat-v">
                    {hohmannData.transfer.transferTimeDays.toFixed(1)} days
                  </span>
                </div>
                <div>
                  <span className="stat-k">Departure / Arrival</span>
                  <span className="stat-v">
                    {hohmannData.transfer.dv1KmS.toFixed(2)} +{" "}
                    {hohmannData.transfer.dv2KmS.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="stat-k">Propellant Mass</span>
                  <span className="stat-v">
                    {(hohmannData.propellantFraction * 100).toFixed(1)}%
                  </span>
                </div>
              </div>
            ) : null}
          </section>

          {/* Beat 1: Conservation & -GM/r Gravity Well */}
          <section
            data-beat-index="1"
            data-active={activeBeat === 1}
            className="essay-beat"
            tabIndex={-1}
            onMouseEnter={() => activateBeat(1, "auto")}
            onFocus={() => activateBeat(1, "auto")}
          >
            <span className="beat-step">Step 02 | Energy conservation and gravity wells</span>
            <h2 className="beat-h2">Climb out of the solar potential funnel</h2>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "Notice how ticks along the transfer arc bunch near Mars and spread out near Earth. Gravity pulls hardest close to the Sun, trading speed for altitude while total mechanical energy stays fixed."
                : "Every sub-stepped Velocity Verlet sample marks equal elapsed time. Kinetic energy increases deep in the -mu/r funnel near perihelion while total specific mechanical energy stays invariant to 1e-10."}
            </p>
            <div className="glossary-row">
              <GlossaryChip
                term="Symplectic Verlet"
                summary="A time-reversible numerical integrator that preserves orbital energy bounds over thousands of steps instead of spiralling outward or inward."
              />
            </div>
            {depthMode === "engineer" ? (
              <pre className="formula-strip">
                epsilon = v^2 / 2 - mu / r = -mu / (2a) [invariant along Keplerian ellipse]
              </pre>
            ) : null}
            <label className="field-label">
              <span>
                <input
                  type="checkbox"
                  checked={showGravityWell}
                  onChange={(e) => setShowGravityWell(e.target.checked)}
                />{" "}
                Render -GM/r equipotential isolines in 3D
              </span>
            </label>
          </section>

          {/* Beat 2: Tsiolkovsky Wall */}
          <section
            data-beat-index="2"
            data-active={activeBeat === 2}
            className="essay-beat"
            tabIndex={-1}
            onMouseEnter={() => activateBeat(2, "auto")}
            onFocus={() => activateBeat(2, "auto")}
          >
            <span className="beat-step">Step 03 | Exponential propellant tax</span>
            <h2 className="beat-h2">Why rockets are mostly empty fuel tanks</h2>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "Drag target distance past 2.0 AU or drop engine efficiency (Isp) below 300 s. Fuel share climbs above 85% because extra fuel carried for arrival itself has to be lifted at departure."
                : "The Tsiolkovsky rocket equation relates mass fraction exponentially to dv / (Isp * g0). Doubling delta-v squares the initial-to-dry mass ratio rather than doubling fuel mass linearly."}
            </p>
            <div className="glossary-row">
              <GlossaryChip
                term="Specific impulse (Isp)"
                summary="Rocket exhaust efficiency measured in seconds. Higher Isp extracts more velocity push from every kilogram of propellant."
              />
            </div>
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
            {hohmannData ? (
              <TsiolkovskyChart deltaVKmS={hohmannData.transfer.totalDvKmS} ispS={ispS} />
            ) : null}

            <div className="checkpoint-block">
              <span className="essay-prose">
                Checkpoint: Why does cutting Isp in half shrink payload so sharply?
              </span>
              <button
                type="button"
                className="choice-btn"
                data-state={
                  checkChoices["check-hohmann-propellant"] === "exp" ? "correct" : undefined
                }
                onClick={() => answerCheck("check-hohmann-propellant", "exp")}
              >
                Propellant fraction scales exponentially as 1 - exp(-dv / (Isp * g0)).
              </button>
              <button
                type="button"
                className="choice-btn"
                data-state={
                  checkChoices["check-hohmann-propellant"] === "linear" ? "wrong" : undefined
                }
                onClick={() => answerCheck("check-hohmann-propellant", "linear")}
              >
                Solar gravity-well depth doubles inside 1 AU.
              </button>
            </div>
          </section>

          {/* Beat 3: Polar Radar + Joseph-Form EKF */}
          <section
            data-beat-index="3"
            data-active={activeBeat === 3}
            className="essay-beat"
            tabIndex={-1}
            onMouseEnter={() => activateBeat(3, "ekf")}
            onFocus={() => activateBeat(3, "ekf")}
          >
            <span className="beat-step">Step 04 | Topocentric radar and state estimation</span>
            <h2 className="beat-h2">Tracking across horizon blackouts</h2>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "A surface radar rotating with Earth only sees the spacecraft when it rises above the horizon (~56% of each orbit). An Extended Kalman Filter blends noisy radar pings with orbital gravity equations so estimates stay accurate even in blackout gaps."
                : "The surface station rotates on the equator and gates observations below a 5-degree horizon mask (~44% blackout). A Joseph-form EKF propagating joint 4x4 RK4 variational state-transition matrices recovers velocity and keeps mean NEES near 4.0."}
            </p>
            <div className="glossary-row">
              <GlossaryChip
                term="Horizon blackout"
                summary="Intervals where Earth itself sits between a ground radar dish and the orbiting spacecraft, forcing predict-only coasting."
              />
              <GlossaryChip
                term="Extended Kalman Filter"
                summary="A recursive estimator that updates state mean and uncertainty covariance by linearizing nonlinear dynamics along the predicted orbit."
              />
            </div>
            {depthMode === "engineer" ? (
              <pre className="formula-strip">
                dPhi/dt = J(x) Phi, P = (I - K H) P (I - K H)^T + K R K^T [Joseph covariance]
              </pre>
            ) : null}
            {ekfData ? (
              <div className="inline-metrics">
                <div>
                  <span className="stat-k">Raw Radar RMSE</span>
                  <span className="stat-v">{ekfData.ekf.rawPositionRmseKm.toFixed(2)} km</span>
                </div>
                <div>
                  <span className="stat-k">EKF Position RMSE</span>
                  <span className="stat-v">{ekfData.ekf.positionRmseKm.toFixed(2)} km</span>
                </div>
                <div>
                  <span className="stat-k">Velocity RMSE</span>
                  <span className="stat-v">
                    {(ekfData.ekf.velocityRmseKmS * 1000).toFixed(2)} m/s
                  </span>
                </div>
                <div>
                  <span className="stat-k">Mean NEES (4 DOF)</span>
                  <span className="stat-v" data-alert={ekfData.ekf.meanNees > 10}>
                    {ekfData.ekf.meanNees.toFixed(2)}
                  </span>
                </div>
                <div>
                  <span className="stat-k">Radar visibility</span>
                  <span className="stat-v">
                    {(ekfData.ekf.visibilityFraction * 100).toFixed(1)}%
                  </span>
                </div>
              </div>
            ) : null}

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
                onChange={(e) => {
                  setMissionOverride("ekf");
                  setActiveBeat(3);
                  setEccentricity(Number(e.target.value));
                }}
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
                onChange={(e) => {
                  setMissionOverride("ekf");
                  setActiveBeat(3);
                  setRangeSigmaKm(Number(e.target.value));
                }}
              />
            </label>
            {ekfData ? (
              <EkfNeesChart nees={ekfData.ekf.nees} meanNees={ekfData.ekf.meanNees} />
            ) : null}
          </section>

          {/* Beat 4: Adversarial Sabotage + Bridges */}
          <section
            data-beat-index="4"
            data-active={activeBeat === 4}
            className="essay-beat"
            tabIndex={-1}
            onMouseEnter={() => activateBeat(4, "ekf")}
            onFocus={() => activateBeat(4, "ekf")}
          >
            <span className="beat-step">Step 05 | Honest calibration and sabotage</span>
            <h2 className="beat-h2">What happens when a filter gets overconfident?</h2>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "Tell the filter that its radar measurements are 4 times more precise than reality (16x smaller variance R). Watch the 3-sigma ring shrink proportionally while real tracking errors jump out of bounds and NEES climbs past 40."
                : "Scale the assumed measurement covariance R by 0.06 while keeping physical radar noise fixed. True estimation error leaves the overconfident 3-sigma ellipse, driving mean NEES above 40 (well above the 4.0 chi-square target)."}
            </p>
            <div className="glossary-row">
              <GlossaryChip
                term="NEES"
                summary="Normalized Estimation Error Squared measures whether true error fits inside predicted covariance. A well-calibrated 4D state filter averages near 4.0."
              />
            </div>
            <div className="cta-row">
              <button
                type="button"
                className="primary-cta"
                onClick={() => {
                  setMissionOverride("ekf");
                  setActiveBeat(4);
                  setSabotageEkf((v) => !v);
                }}
              >
                {sabotageEkf
                  ? "Restore honest radar model (R x 1.0)"
                  : "Sabotage EKF (overconfident R x 0.06)"}
              </button>
            </div>

            <div className="checkpoint-block">
              <span className="essay-prose">
                Checkpoint: Radar observes only scalar range and bearing. How does the EKF infer
                velocity (vx, vy)?
              </span>
              <button
                type="button"
                className="choice-btn"
                data-state={
                  checkChoices["check-ekf-observability"] === "jacobian" ? "correct" : undefined
                }
                onClick={() => answerCheck("check-ekf-observability", "jacobian")}
              >
                Variational state-transition Jacobian Phi couples position residuals into velocity.
              </button>
              <button
                type="button"
                className="choice-btn"
                data-state={checkChoices["check-ekf-observability"] === "avg" ? "wrong" : undefined}
                onClick={() => answerCheck("check-ekf-observability", "avg")}
              >
                Simple moving average across consecutive polar returns.
              </button>
            </div>

            <div className="cta-row">
              <Link to="/sandbox" className="ghost-cta">
                Open Sandbox
              </Link>
              <button type="button" className="rail-btn" onClick={() => void copySocraticPacket()}>
                {copiedBanner ? "Copied Socratic Packet" : "Copy Socratic Context Packet"}
              </button>
            </div>
            <p className="essay-prose">
              Cross-lab comparison:{" "}
              <a
                href={LAB1_CROSS_LAB_LINKS[0].url}
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent-cyan)" }}
              >
                Linear Kalman tyre filtering in f1-strategy-lab
              </a>
            </p>
          </section>
        </div>
      </main>

      <dialog
        ref={drawerRef}
        className="mastery-drawer"
        aria-label="Mastery and self-calibration log"
        onClick={(ev) => {
          if (ev.target === drawerRef.current) drawerRef.current?.close();
        }}
      >
        <div className="drawer-head">
          <h2 className="drawer-title">Mastery and Calibration</h2>
          <button type="button" className="rail-btn" onClick={() => drawerRef.current?.close()}>
            Close
          </button>
        </div>

        <div className="mastery-list">
          <div className="mastery-item">
            <div className="slider-head">
              <span>1A.4 Hohmann and Rocket Equation</span>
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
              <span>1B.3 Joseph EKF and NEES</span>
              <span className="slider-val">
                Level {checkChoices["check-ekf-observability"] === "jacobian" ? 4 : 2}/5
              </span>
            </div>
            <div className="mastery-bar-track">
              <div
                className="mastery-bar-fill"
                style={{
                  width: `${((checkChoices["check-ekf-observability"] === "jacobian" ? 4 : 2) / 5) * 100}%`,
                }}
              />
            </div>
          </div>

          <div className="mastery-item">
            <div className="slider-head">
              <span>Earth-to-Mars calibration residual</span>
              <span className="slider-val">{pfCommitted ? "Logged" : "Locked"}</span>
            </div>
            <p className="essay-prose">
              {pfCommitted
                ? `Delta-v residual: |${predDv} - ${baselineHohmannDv.toFixed(3)}| = ${Math.abs((Number(predDv) || 0) - baselineHohmannDv).toFixed(2)} km/s | Flight residual: |${predDays} - ${baselineHohmannDays.toFixed(1)}| = ${Math.abs((Number(predDays) || 0) - baselineHohmannDays).toFixed(1)} days`
                : "Commit your Step 01 prediction to measure calibration error."}
            </p>
          </div>
        </div>
      </dialog>
    </div>
  );
}

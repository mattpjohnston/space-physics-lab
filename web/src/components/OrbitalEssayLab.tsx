import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { OrbitsStageController, StageCameraPreset } from "../graphics/OrbitsStageController";
import { createLocalProgressStore } from "../lib/progressStore";
import { LAB1_CROSS_LAB_LINKS, LAB1_SOURCES, exportSocraticMarkdown } from "../lib/socratic";
import { useLabTheme } from "../lib/theme";
import { EARTH, MARS } from "../physics/orbits";
import type {
  EkfWorkerPayload,
  HohmannWorkerPayload,
  OrbitWorkerRequest,
  OrbitWorkerResponse,
} from "../workers/orbits.worker";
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

export function OrbitalEssayLab() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const requestIdRef = useRef(0);
  const stageTitleId = useId();

  const { isDark, toggleTheme } = useLabTheme();
  const [webGpuReady, setWebGpuReady] = useState<"loading" | "ready" | "fallback">("loading");
  const [activeBeat, setActiveBeat] = useState(0);
  const [missionOverride, setMissionOverride] = useState<"auto" | "hohmann" | "ekf">("auto");

  // Learner persistence state
  const [predDv, setPredDv] = useState("6.5");
  const [predDays, setPredDays] = useState("240");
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

  const [hohmannData, setHohmannData] = useState<HohmannWorkerPayload | null>(null);
  const [ekfData, setEkfData] = useState<EkfWorkerPayload | null>(null);
  const [copiedBanner, setCopiedBanner] = useState(false);

  const currentMission =
    missionOverride === "auto" ? (BEAT_CAMERA[activeBeat]?.mission ?? "hohmann") : missionOverride;

  useEffect(() => {
    void progressStore.load().then((snap) => {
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

  // Scroll IntersectionObserver synchronizing camera choreography to active editorial beat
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
    const worker = new Worker(new URL("../workers/orbits.worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<OrbitWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === "hohmann") setHohmannData(msg);
      else if (msg.kind === "ekf") setEkfData(msg);
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Keep both Hohmann & EKF Float64 results warm so scrolling never waits
  useEffect(() => {
    const worker = workerRef.current;
    if (!worker) return;
    requestIdRef.current += 1;
    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
    const req: OrbitWorkerRequest = {
      kind: "hohmann",
      requestId: requestIdRef.current,
      r1Km,
      r2Km: r1Km * targetAu,
      ispS,
      steps: 180,
    };
    worker.postMessage(req);
  }, [targetAu, ispS]);

  useEffect(() => {
    const worker = workerRef.current;
    if (!worker) return;
    requestIdRef.current += 1;
    const req: OrbitWorkerRequest = {
      kind: "ekf",
      requestId: requestIdRef.current,
      rangeSigmaKm,
      bearingSigmaRad: bearingSigmaMrad * 1e-3,
      eccentricity,
      seed: 42,
      filterRScale: sabotageEkf ? 0.06 : 1.0,
    };
    worker.postMessage(req);
  }, [eccentricity, rangeSigmaKm, bearingSigmaMrad, sabotageEkf]);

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
        r1Km,
        r2Km: r1Km * targetAu,
        transferStates: hohmannData.transferStates,
      });
    } else if (currentMission === "ekf" && ekfData) {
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
          label: "EKF NEES consistency & polar radar fusion",
          level: sabotageEkf ? 4 : 2,
          lens: "ml_estimation",
        },
      ],
      sources: LAB1_SOURCES,
      crossLabLinks: LAB1_CROSS_LAB_LINKS,
      promptQuestion:
        "Why does heliocentric Earth->Mars delta-v (~5.59 km/s) demand >80% chemical propellant mass, and how does EKF infer velocity from scalar range & bearing?",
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

  return (
    <div className="lab-shell">
      <div className="stage-backdrop" aria-labelledby={stageTitleId}>
        <div ref={stageHostRef} className="stage-canvas-host" />
        {webGpuReady !== "ready" ? (
          <div className="stage-fallback">
            {webGpuReady === "loading"
              ? "Initializing Three.js WebGPU observatory..."
              : "WebGPU unavailable — analytical telemetry remains active."}
          </div>
        ) : null}
      </div>

      <SpaceTopBar
        activeRoute="lab1"
        isDark={isDark}
        onToggleTheme={toggleTheme}
        extraControls={
          <button type="button" className="rail-btn" onClick={() => drawerRef.current?.showModal()}>
            Mastery ({masteryCount}/3)
          </button>
        }
      />

      <main className="essay-scrim">
        <div className="essay-column">
          {/* Beat 0: Productive Failure Gate */}
          <section
            data-beat-index="0"
            data-active={activeBeat === 0}
            className="essay-beat"
            onMouseEnter={() => {
              setMissionOverride("auto");
              setActiveBeat(0);
            }}
          >
            <span className="beat-step">01 · Predict Before Seeing</span>
            <h1 id={stageTitleId} className="beat-h2">
              How hard is it to fly to Mars?
            </h1>
            <p className="essay-prose">
              Before unlocking the trajectory solver, commit to an honest mental estimate for a
              minimum-energy two-impulse Hohmann transfer from Earth (1.00 AU) to Mars (1.52 AU).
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
            <div>
              <button type="button" className="primary-cta" onClick={commitPrediction}>
                {pfCommitted
                  ? "Prediction Committed — Ground Truth Unlocked"
                  : "Commit Prediction & Unlock Solver"}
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
            onMouseEnter={() => {
              setMissionOverride("auto");
              setActiveBeat(1);
            }}
          >
            <span className="beat-step">02 · Conservation &amp; Gravity Wells</span>
            <h2 className="beat-h2">Climb out of the solar potential funnel</h2>
            <p className="essay-prose">
              Every tick along the golden ellipse on the right represents equal elapsed time. Notice
              how the spacecraft rockets past perihelion deep in the orange well and coasts slowly
              near Martian aphelion: total specific mechanical energy remains invariant.
            </p>
            <pre className="formula-strip">ε = v² / 2 − μ / r = −μ / (2a) [constant]</pre>
            <label className="field-label">
              <span>
                <input
                  type="checkbox"
                  checked={showGravityWell}
                  onChange={(e) => setShowGravityWell(e.target.checked)}
                />{" "}
                Render −GM/r equipotential isolines in 3D
              </span>
            </label>
          </section>

          {/* Beat 2: Tsiolkovsky Wall */}
          <section
            data-beat-index="2"
            data-active={activeBeat === 2}
            className="essay-beat"
            onMouseEnter={() => {
              setMissionOverride("auto");
              setActiveBeat(2);
            }}
          >
            <span className="beat-step">03 · Exponential Propellant Tax</span>
            <h2 className="beat-h2">Why rockets are mostly empty fuel tanks</h2>
            <p className="essay-prose">
              Push target orbit past 2.0 AU or drop engine specific impulse below 300 s and watch
              the propellant mass fraction climb past 85%: every kilogram of structure requires
              additional propellant just to accelerate earlier propellant.
            </p>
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
                Propellant fraction scales exponentially as 1 − exp(−Δv / Isp·g₀).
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
            onMouseEnter={() => {
              setMissionOverride("ekf");
              setActiveBeat(3);
            }}
          >
            <span className="beat-step">04 · Polar Radar &amp; State Estimation</span>
            <h2 className="beat-h2">Recovering full velocity from noisy pings</h2>
            <p className="essay-prose">
              Your tracking station sees only polar range and azimuth flashes (gold beam). Yet an
              Extended Kalman Filter running Newton&apos;s gravity-gradient Jacobian recovers both
              position and hidden orbital velocity inside a calibrated 3σ uncertainty disc.
            </p>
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
                <span>Radar Range Noise (σr)</span>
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
            onMouseEnter={() => {
              setMissionOverride("ekf");
              setActiveBeat(4);
            }}
          >
            <span className="beat-step">05 · Honest Calibration &amp; Sabotage</span>
            <h2 className="beat-h2">What happens when a filter gets overconfident?</h2>
            <p className="essay-prose">
              Lie to the filter by shrinking its assumed sensor noise variance R by 16× while
              leaving physical radar noise unchanged. Watch the 3σ uncertainty disc shrink,
              calibration fail (NEES &gt;&gt; 4), and uncertainty turn crimson around Earth.
            </p>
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
                  ? "Restore Honest Radar Model (R × 1.0)"
                  : "Sabotage EKF (Overconfident R × 0.06)"}
              </button>
            </div>

            <div className="checkpoint-block">
              <span className="essay-prose">
                Checkpoint: Radar observes only scalar range &amp; bearing. How does EKF learn vx,
                vy?
              </span>
              <button
                type="button"
                className="choice-btn"
                data-state={
                  checkChoices["check-ekf-observability"] === "jacobian" ? "correct" : undefined
                }
                onClick={() => answerCheck("check-ekf-observability", "jacobian")}
              >
                State transition Jacobian F = I + Δt·J couples position error into velocity.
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
                Open Open-Canvas Flight Deck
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
          <h2 className="drawer-title">Mastery &amp; Calibration</h2>
          <button type="button" className="rail-btn" onClick={() => drawerRef.current?.close()}>
            Close
          </button>
        </div>

        <div className="mastery-list">
          <div className="mastery-item">
            <div className="slider-head">
              <span>1A.4 · Hohmann &amp; Rocket Eq.</span>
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
              <span>1B.3 · Joseph EKF &amp; NEES</span>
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
              <span>Earth→Mars Calibration Residual</span>
              <span className="slider-val">{pfCommitted ? "Logged" : "Locked"}</span>
            </div>
            <p className="essay-prose">
              {pfCommitted
                ? `Δv residual: |${predDv} − 5.594| = ${Math.abs((Number(predDv) || 0) - 5.594).toFixed(2)} km/s · Flight residual: |${predDays} − 258.9| = ${Math.abs((Number(predDays) || 0) - 258.9).toFixed(1)} days`
                : "Commit your Beat 01 prediction to measure calibration error."}
            </p>
          </div>
        </div>
      </dialog>
    </div>
  );
}

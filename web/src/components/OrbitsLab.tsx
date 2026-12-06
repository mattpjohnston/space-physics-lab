import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { OrbitsStageController, StageMission } from "../graphics/OrbitsStageController";
import { useOrbitWorker } from "../hooks/useOrbitWorker";
import { createLocalProgressStore } from "../lib/progressStore";
import { LAB1_CROSS_LAB_LINKS, LAB1_SOURCES, exportSocraticMarkdown } from "../lib/socratic";
import { OrbitalSonifier } from "../lib/sonification";
import { useLabTheme } from "../lib/theme";
import { EARTH, MARS } from "../physics/orbits";
import { SpaceTopBar } from "./SpaceTopBar";
import { EkfNeesChart, TsiolkovskyChart } from "./TelemetryCharts";

const progressStore = createLocalProgressStore();

interface InquiryPreset {
  readonly id: string;
  readonly label: string;
  readonly question: string;
  readonly apply: () => void;
}

function sliderStyle(val: number, min: number, max: number): CSSProperties {
  const pct = Math.min(100, Math.max(0, ((val - min) / (max - min)) * 100));
  return { "--slider-progress": `${pct.toFixed(1)}%` } as CSSProperties;
}

export function OrbitsLab() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const sonifierRef = useRef<OrbitalSonifier | null>(null);
  const stageTitleId = useId();

  const { isDark, toggleTheme } = useLabTheme();
  const { hohmannData, ekfData, workerError, requestHohmann, requestEkf } = useOrbitWorker();
  const [mission, setMission] = useState<StageMission>("hohmann");
  const [sabotageEkf, setSabotageEkf] = useState(false);
  const [showChart, setShowChart] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [showGravityWell, setShowGravityWell] = useState(true);
  const [webGpuReady, setWebGpuReady] = useState<"loading" | "ready" | "fallback">("loading");
  const [activePromptId, setActivePromptId] = useState<string>("mars-asteroid");

  // Mission 1A sliders
  const [targetAu, setTargetAu] = useState(
    (MARS.semiMajorAxisKm ?? 227939200) / (EARTH.semiMajorAxisKm ?? 149597870.7),
  );
  const [ispS, setIspS] = useState(350);

  // Mission 1B EKF sliders
  const [rangeSigmaKm, setRangeSigmaKm] = useState(25);
  const [bearingSigmaMrad, setBearingSigmaMrad] = useState(2.0);
  const [eccentricity, setEccentricity] = useState(0.25);
  const [copiedBanner, setCopiedBanner] = useState(false);

  const inquiryPresets: readonly InquiryPreset[] = [
    {
      id: "mars-asteroid",
      label: "Compare Mars vs Asteroid Belt",
      question:
        "Push target radius toward 2.40 AU. Notice how propellant fraction exceeds 80% even before leaving the inner solar system.",
      apply: () => {
        setMission("hohmann");
        setTargetAu(2.4);
        setIspS(350);
        setShowGravityWell(true);
        setShowChart(true);
      },
    },
    {
      id: "blackout-tracking",
      label: "Survive horizon blackout",
      question:
        "Set eccentricity to 0.35 and watch the yellow radar beam turn off behind Earth while predicted state covariance grows smoothly.",
      apply: () => {
        setMission("ekf");
        setEccentricity(0.35);
        setRangeSigmaKm(25);
        setBearingSigmaMrad(2.0);
        setSabotageEkf(false);
        setShowChart(true);
      },
    },
    {
      id: "sabotage-nees",
      label: "Expose overconfident noise",
      question:
        "Enable Sabotage R (0.06x). Compare shrunk 3-sigma ring size against spiking NEES above 40 on the consistency chart.",
      apply: () => {
        setMission("ekf");
        setEccentricity(0.25);
        setRangeSigmaKm(25);
        setBearingSigmaMrad(2.0);
        setSabotageEkf(true);
        setShowChart(true);
      },
    },
  ];

  useEffect(() => {
    void progressStore.setPreference("lastRoute", "/sandbox");
  }, []);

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
        ctrl.setCameraPreset({ azimuth: 0.65, polar: 1.0, radius: 3.9, panOffset: 0.0 });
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
    if (mission === "hohmann") {
      const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
      requestHohmann({
        r1Km,
        r2Km: r1Km * targetAu,
        ispS,
        steps: 180,
      });
    } else {
      requestEkf({
        rangeSigmaKm,
        bearingSigmaRad: bearingSigmaMrad * 1e-3,
        eccentricity,
        seed: 42,
        filterRScale: sabotageEkf ? 0.06 : 1.0,
      });
    }
  }, [
    mission,
    targetAu,
    ispS,
    rangeSigmaKm,
    bearingSigmaMrad,
    eccentricity,
    sabotageEkf,
    requestHohmann,
    requestEkf,
  ]);

  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || webGpuReady !== "ready") return;
    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;

    if (mission === "hohmann" && hohmannData) {
      ctrl.setCameraPreset({ radius: 3.9, panOffset: 0.0 });
      ctrl.updateScene({
        mission: "hohmann",
        isDark,
        showGravityWell,
        r1Km: hohmannData.transfer.r1Km,
        r2Km: hohmannData.transfer.r2Km,
        transferStates: hohmannData.transferStates,
      });
    } else if (mission === "ekf" && ekfData) {
      ctrl.setCameraPreset({ radius: 3.3, panOffset: 0.0 });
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
  }, [mission, isDark, showGravityWell, targetAu, hohmannData, ekfData, webGpuReady]);

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    sonifierRef.current?.setEnabled(next);
  };

  const copySocraticPacket = async () => {
    const markdown = exportSocraticMarkdown({
      labId: "lab-01-orbital-mechanics",
      missionId: mission === "hohmann" ? "earth-mars-hohmann-budget" : "noisy-polar-orbit-ekf",
      activeLens: mission === "hohmann" ? "space" : "ml_estimation",
      productiveFailureCommitted: true,
      learnerPrediction: {},
      simulationState: {
        target_au: targetAu,
        isp_s: ispS,
        eccentricity,
        filter_r_scale: sabotageEkf ? 0.06 : 1.0,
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
      subskills: [],
      sources: LAB1_SOURCES,
      crossLabLinks: LAB1_CROSS_LAB_LINKS,
      promptQuestion:
        mission === "hohmann"
          ? "Analyze this transfer trajectory delta-v budget and Isp sensitivity."
          : "Analyze EKF tracking RMSE vs NEES consistency under current sensor noise.",
    });

    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedBanner(true);
      window.setTimeout(() => setCopiedBanner(false), 2600);
    } catch {
      setCopiedBanner(false);
    }
  };

  const activePreset = inquiryPresets.find((p) => p.id === activePromptId) ?? inquiryPresets[0];

  return (
    <div className="lab-shell">
      <div className="stage-backdrop" aria-labelledby={stageTitleId}>
        <div ref={stageHostRef} className="stage-canvas-host" />
        {webGpuReady !== "ready" ? (
          <div className="stage-fallback">
            {webGpuReady === "loading"
              ? "Initializing Three.js WebGPU flight deck..."
              : "WebGPU unavailable. Analytical telemetry remains active."}
          </div>
        ) : null}
      </div>

      <SpaceTopBar
        activeRoute="sandbox"
        isDark={isDark}
        onToggleTheme={toggleTheme}
        extraControls={
          <>
            <button
              type="button"
              className="rail-btn"
              data-active={soundOn}
              onClick={toggleSound}
              aria-pressed={soundOn}
            >
              {soundOn ? "Audio: On" : "Audio: Off"}
            </button>
            <button
              type="button"
              className="rail-btn"
              data-active={showChart}
              onClick={() => setShowChart((v) => !v)}
            >
              {showChart ? "Hide Curve" : "Show Curve"}
            </button>
          </>
        }
      />

      <main className="sandbox-hud">
        <h1 id={stageTitleId} className="sr-only">
          Orbital mechanics and Kalman filter sandbox
        </h1>

        <section className="inquiry-bar" aria-label="Guided inquiry experiments">
          <div>
            <span className="track-name">Guided inquiry prompts: </span>
            <span className="track-desc">{activePreset.question}</span>
          </div>
          <div className="inquiry-row">
            {inquiryPresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="lens-pill"
                aria-pressed={activePromptId === preset.id}
                onClick={() => {
                  setActivePromptId(preset.id);
                  preset.apply();
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {workerError ? <div className="error-banner">{workerError}</div> : null}
        </section>

        {showChart ? (
          <div
            style={{
              pointerEvents: "auto",
              width: "min(420px, 100%)",
              margin: "0 auto 10px",
            }}
          >
            {mission === "hohmann" && hohmannData ? (
              <TsiolkovskyChart deltaVKmS={hohmannData.transfer.totalDvKmS} ispS={ispS} />
            ) : ekfData ? (
              <EkfNeesChart nees={ekfData.ekf.nees} meanNees={ekfData.ekf.meanNees} />
            ) : null}
          </div>
        ) : null}

        {/* Floating bottom dock leaving the 3D scene clear above */}
        <section className="sandbox-dock" aria-label="Flight deck controls">
          <div className="lens-row" role="group" aria-label="Mission switch">
            <button
              type="button"
              className="lens-pill"
              aria-pressed={mission === "hohmann"}
              onClick={() => setMission("hohmann")}
            >
              1A Hohmann
            </button>
            <button
              type="button"
              className="lens-pill"
              aria-pressed={mission === "ekf"}
              onClick={() => setMission("ekf")}
            >
              1B Polar EKF
            </button>
          </div>

          <div className="dock-controls">
            {mission === "hohmann" ? (
              <>
                <label className="slider-row">
                  <span className="slider-head">
                    <span>Target AU</span>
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
                    <span>Engine Isp</span>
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
                    Isoline -GM/r well
                  </span>
                </label>
              </>
            ) : (
              <>
                <label className="slider-row">
                  <span className="slider-head">
                    <span>Eccentricity</span>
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
                    <span>Range sigma_r</span>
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
                    <span>Bearing sigma_theta</span>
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
              </>
            )}
          </div>

          <div className="dock-kpis">
            {mission === "hohmann" && hohmannData ? (
              <>
                <div>
                  <span className="stat-k">Total Δv</span>
                  <span className="stat-v">{hohmannData.transfer.totalDvKmS.toFixed(2)} km/s</span>
                </div>
                <div>
                  <span className="stat-k">Fuel</span>
                  <span className="stat-v">
                    {(hohmannData.propellantFraction * 100).toFixed(1)}%
                  </span>
                </div>
              </>
            ) : ekfData ? (
              <>
                <div>
                  <span className="stat-k">EKF RMSE</span>
                  <span className="stat-v">{ekfData.ekf.positionRmseKm.toFixed(1)} km</span>
                </div>
                <div>
                  <span className="stat-k">NEES</span>
                  <span className="stat-v" data-alert={ekfData.ekf.meanNees > 10}>
                    {ekfData.ekf.meanNees.toFixed(1)}
                  </span>
                </div>
                <button
                  type="button"
                  className="rail-btn"
                  data-active={sabotageEkf}
                  onClick={() => setSabotageEkf((v) => !v)}
                >
                  {sabotageEkf ? "Sabotage: On" : "Sabotage R"}
                </button>
              </>
            ) : null}

            <button type="button" className="rail-btn" onClick={() => void copySocraticPacket()}>
              {copiedBanner ? "Copied" : "Socratic Packet"}
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}

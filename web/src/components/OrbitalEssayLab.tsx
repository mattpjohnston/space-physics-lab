import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { OrbitsStageController, StageCameraPreset } from "../graphics/OrbitsStageController";
import { useOrbitWorker } from "../hooks/useOrbitWorker";
import { createLocalProgressStore } from "../lib/progressStore";
import { useLabTheme } from "../lib/theme";
import { EARTH, MARS, orbitalPeriod, visVivaSpeed } from "../physics/orbits";
import { SpaceTopBar } from "./SpaceTopBar";
import { TsiolkovskyChart } from "./TelemetryCharts";

const progressStore = createLocalProgressStore();

const BEAT_CAMERA: readonly {
  readonly id: string;
  readonly mission: "cannonball" | "hohmann";
  readonly camera: StageCameraPreset;
}[] = [
  {
    id: "beat-cannonball",
    mission: "cannonball",
    camera: { azimuth: 0.62, polar: 1.05, radius: 3.15, panOffset: -0.45 },
  },
  {
    id: "beat-funnel",
    mission: "hohmann",
    camera: { azimuth: 0.92, polar: 0.78, radius: 3.1, panOffset: -0.44 },
  },
  {
    id: "beat-kepler",
    mission: "cannonball",
    camera: { azimuth: 0.45, polar: 0.85, radius: 3.85, panOffset: -0.45 },
  },
  {
    id: "beat-hohmann",
    mission: "hohmann",
    camera: { azimuth: 0.68, polar: 1.04, radius: 4.4, panOffset: -0.45 },
  },
  {
    id: "beat-rocket",
    mission: "hohmann",
    camera: { azimuth: 0.48, polar: 0.65, radius: 4.15, panOffset: -0.46 },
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

const CANNONBALL_ALT_KM = 250;

export function OrbitalEssayLab() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const stageTitleId = useId();

  const { isDark, toggleTheme } = useLabTheme();
  const { hohmannData, cannonballData, workerError, requestHohmann, requestCannonball } =
    useOrbitWorker();
  const [stageReady, setStageReady] = useState<"loading" | "ready" | "fallback">("loading");
  const [activeBeat, setActiveBeat] = useState(0);
  const [depthMode, setDepthMode] = useState<"plain" | "engineer">("plain");

  // Predict-before-seeing state (neutral ballpark initial estimates)
  const [predCannonSpeed, setPredCannonSpeed] = useState("4.0");
  const [cannonCommitted, setCannonCommitted] = useState(false);

  const [predDv, setPredDv] = useState("4.0");
  const [predDays, setPredDays] = useState("180");
  const [marsCommitted, setMarsCommitted] = useState(false);

  const [checkChoices, setCheckChoices] = useState<Record<string, string>>({});

  // Interactive physics parameters
  const [launchSpeedKmS, setLaunchSpeedKmS] = useState(7.76);
  const [keplerSpeedKmS, setKeplerSpeedKmS] = useState(9.2);
  const [showGravityWell, setShowGravityWell] = useState(true);
  const [targetAu, setTargetAu] = useState(
    (MARS.semiMajorAxisKm ?? 227939200) / (EARTH.semiMajorAxisKm ?? 149597870.7),
  );
  const [ispS, setIspS] = useState(350);

  const effectiveMission: "cannonball" | "hohmann" =
    BEAT_CAMERA[activeBeat]?.mission ?? "cannonball";
  const activeSpeedKmS = activeBeat === 2 ? keplerSpeedKmS : launchSpeedKmS;

  useEffect(() => {
    void progressStore.load().then((data) => {
      if (data.preferences.depthMode === "engineer") {
        setDepthMode("engineer");
      }
      const cannonOpt = data.decisions["unit1-cannonball-speed"]?.chosenOption;
      if (cannonOpt) {
        setPredCannonSpeed(cannonOpt);
        setCannonCommitted(true);
      }
      const marsOpt = data.decisions["unit1-mars-hohmann"]?.chosenOption;
      if (marsOpt) {
        try {
          const parsed = JSON.parse(marsOpt) as {
            dv?: string;
            days?: string;
          };
          if (parsed.dv) setPredDv(parsed.dv);
          if (parsed.days) setPredDays(parsed.days);
          setMarsCommitted(true);
        } catch {
          // ignore malformed historical storage
        }
      }
    });
    void progressStore.setPreference("lastRoute", "/labs/orbital-mechanics");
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
        ctrl.setCameraPreset(BEAT_CAMERA[0].camera);
        controllerRef.current = ctrl;
        setStageReady("ready");
      })
      .catch(() => {
        if (active) setStageReady("fallback");
      });

    return () => {
      active = false;
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
    requestCannonball({
      altitudeKm: CANNONBALL_ALT_KM,
      launchSpeedKmS: activeSpeedKmS,
      steps: 260,
    });
    requestHohmann({
      r1Km,
      r2Km: r1Km * targetAu,
      ispS,
      steps: 180,
    });
  }, [activeSpeedKmS, targetAu, ispS, requestCannonball, requestHohmann]);

  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-beat-index]"));
    if (els.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestIdx = Number(entry.target.getAttribute("data-beat-index"));
          }
        }
        if (bestIdx >= 0) setActiveBeat(bestIdx);
      },
      { threshold: [0.35, 0.6], rootMargin: "-15% 0px -30% 0px" },
    );

    for (const el of els) observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || stageReady !== "ready") return;
    ctrl.setCameraPreset((BEAT_CAMERA[activeBeat] ?? BEAT_CAMERA[0]).camera);

    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
    if (effectiveMission === "cannonball" && cannonballData) {
      ctrl.updateScene({
        mission: "cannonball",
        isDark,
        showGravityWell: false,
        r1Km: EARTH.radiusKm,
        r2Km: EARTH.radiusKm,
        cannonballStates: cannonballData.trajectory.states,
        cannonballOutcome: cannonballData.trajectory.outcome,
        cannonballSpeedKmS: activeSpeedKmS,
      });
    } else if (effectiveMission === "hohmann" && hohmannData) {
      ctrl.updateScene({
        mission: "hohmann",
        isDark,
        showGravityWell: activeBeat === 1 ? showGravityWell : activeBeat >= 3 && showGravityWell,
        r1Km: hohmannData.transfer.r1Km,
        r2Km: hohmannData.transfer.r2Km,
        transferStates: hohmannData.transferStates,
      });
    } else {
      ctrl.updateScene({
        mission: effectiveMission,
        isDark,
        showGravityWell,
        r1Km,
        r2Km: r1Km * targetAu,
      });
    }
  }, [
    activeBeat,
    effectiveMission,
    isDark,
    showGravityWell,
    targetAu,
    activeSpeedKmS,
    cannonballData,
    hohmannData,
    stageReady,
  ]);

  const activateBeat = (idx: number) => {
    setActiveBeat(idx);
  };

  const setAndSaveDepth = (next: "plain" | "engineer") => {
    setDepthMode(next);
    void progressStore.setPreference("depthMode", next);
  };

  const commitCannonPrediction = () => {
    setCannonCommitted(true);
    void progressStore.recordDecision("unit1-cannonball-speed", predCannonSpeed);
  };

  const commitMarsPrediction = () => {
    setMarsCommitted(true);
    void progressStore.recordDecision(
      "unit1-mars-hohmann",
      JSON.stringify({ dv: predDv, days: predDays }),
    );
  };

  const answerCheck = (id: string, choice: string) => {
    setCheckChoices((prev) => ({ ...prev, [id]: choice }));
    void progressStore.recordDecision(id, choice);
  };

  const rCannonKm = EARTH.radiusKm + CANNONBALL_ALT_KM;
  const circularSpeedKmS =
    cannonballData?.trajectory.circularSpeedKmS ?? Math.sqrt(EARTH.muKm3S2 / rCannonKm);
  const escapeSpeedKmS = cannonballData?.trajectory.escapeSpeedKmS ?? circularSpeedKmS * Math.SQRT2;
  const specificEnergy =
    cannonballData?.trajectory.specificEnergyKm2S2 ??
    0.5 * activeSpeedKmS * activeSpeedKmS - EARTH.muKm3S2 / rCannonKm;
  const keplerEcc = cannonballData?.trajectory.eccentricity ?? 0.3;
  const keplerSemiMajorKm =
    specificEnergy < 0 ? -EARTH.muKm3S2 / (2 * specificEnergy) : rCannonKm * 3.0;
  const keplerPeriodMin =
    specificEnergy < 0 ? orbitalPeriod(keplerSemiMajorKm, EARTH.muKm3S2) / 60 : Infinity;
  const speedAtApoapsis =
    cannonballData && specificEnergy < 0
      ? visVivaSpeed(
          EARTH.radiusKm + Math.max(CANNONBALL_ALT_KM, cannonballData.trajectory.apoapsisAltKm),
          keplerSemiMajorKm,
          EARTH.muKm3S2,
        )
      : 0;

  const baselineHohmannDv = hohmannData?.transfer.totalDvKmS ?? 5.594;
  const baselineHohmannDays = hohmannData?.transfer.transferTimeDays ?? 258.9;
  const masteryCount =
    (cannonCommitted ? 1 : 0) +
    (marsCommitted ? 1 : 0) +
    (checkChoices["unit1-check-propellant"] === "exp" ? 1 : 0);

  return (
    <div className="lab-shell">
      <div className="stage-backdrop" aria-labelledby={stageTitleId}>
        <div ref={stageHostRef} className="stage-canvas-host" />
        {stageReady !== "ready" ? (
          <div className="stage-fallback">
            {stageReady === "loading" ? "Loading 3D observatory..." : "2D telemetry view active."}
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

          {/* Chapter 1: Newton's Cannonball */}
          <section
            data-beat-index="0"
            data-active={activeBeat === 0}
            className="essay-beat"
            tabIndex={-1}
            onClick={() => activateBeat(0)}
            onFocus={() => activateBeat(0)}
          >
            <span className="beat-step">Chapter 01 | Predict before seeing</span>
            <h1 id={stageTitleId} className="beat-h1">
              Why do satellites stay up without engines burning?
            </h1>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "Picture firing a spacecraft horizontally off a 250 km high mountain above Earth. Too slow and gravity pulls it straight down into the ocean. Fast enough and Earth's round surface curves away underneath just as quickly as the spacecraft falls."
                : "Orbiting is continuous free fall. At radius r = R_earth + 250 km = 6,628 km, Earth's inverse-square acceleration g = mu / r^2 equals centripetal acceleration v^2 / r precisely when v = sqrt(mu / r)."}
            </p>
            <div className="glossary-row">
              <GlossaryChip
                term="Circular orbit speed"
                summary="The exact horizontal speed where downward gravitational acceleration matches how fast the planet curves away (~7.76 km/s at 250 km altitude)."
              />
              <GlossaryChip
                term="Escape speed"
                summary="sqrt(2) times circular speed (~10.97 km/s at 250 km). Above this threshold, total mechanical energy becomes positive and gravity can never pull the spacecraft back."
              />
            </div>

            <div className="pf-card">
              <span className="track-name">Your hypothesis first</span>
              <p className="essay-prose">
                At 250 km altitude (roughly half of ISS height), roughly how fast horizontally in
                km/s must you fire the probe to fall completely around Earth instead of crashing?
              </p>
              <label className="pf-field">
                <span>Launch speed estimate (km/s)</span>
                <input
                  type="number"
                  step="0.2"
                  className="pf-input"
                  value={predCannonSpeed}
                  onChange={(e) => setPredCannonSpeed(e.target.value)}
                />
              </label>
              <button type="button" className="primary-cta" onClick={commitCannonPrediction}>
                {cannonCommitted
                  ? "Prediction logged (fire test shot)"
                  : "Commit prediction & unlock gun"}
              </button>
            </div>

            {cannonCommitted ? (
              <>
                <label className="slider-row">
                  <span className="slider-head">
                    <span>Cannonball launch speed at 250 km</span>
                    <span className="slider-val">{launchSpeedKmS.toFixed(2)} km/s</span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min="4.0"
                    max="11.5"
                    step="0.05"
                    value={launchSpeedKmS}
                    style={sliderStyle(launchSpeedKmS, 4.0, 11.5)}
                    onChange={(e) => {
                      activateBeat(0);
                      setLaunchSpeedKmS(Number(e.target.value));
                    }}
                  />
                </label>

                <div className="inline-metrics">
                  <div className="metric-pill">
                    <span className="stat-k">Trajectory outcome</span>
                    <span className="stat-v">
                      {cannonballData?.trajectory.outcome === "suborbital"
                        ? "Suborbital crash"
                        : cannonballData?.trajectory.outcome === "escape"
                          ? "Escape hyperbola"
                          : "Bound orbit"}
                    </span>
                  </div>
                  <div className="metric-pill">
                    <span className="stat-k">Circular / Escape</span>
                    <span className="stat-v">
                      {circularSpeedKmS.toFixed(2)} / {escapeSpeedKmS.toFixed(2)} km/s
                    </span>
                  </div>
                </div>
                <p className="essay-prose">
                  Your guess ({predCannonSpeed} km/s) meets the real horizon threshold at{" "}
                  <strong>{circularSpeedKmS.toFixed(2)} km/s</strong>, or more than{" "}
                  <strong>27,900 km/h</strong>. Every astronaut aboard a space station is falling
                  free around Earth at nearly eight kilometers every second.
                </p>
              </>
            ) : (
              <p className="essay-prose">
                Lock in your speed estimate above to unlock the live horizontal launch cannon over
                Earth.
              </p>
            )}
          </section>

          {/* Chapter 2: Gravity Funnel & Energy Conservation */}
          <section
            data-beat-index="1"
            data-active={activeBeat === 1}
            className="essay-beat"
            tabIndex={-1}
            onClick={() => activateBeat(1)}
            onFocus={() => activateBeat(1)}
          >
            <span className="beat-step">Chapter 02 | Gravity as a funnel</span>
            <h2 className="beat-h2">Why gravity pulls harder close in</h2>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "Picture space as a smooth rubber funnel sloping down toward the Sun. Falling inward converts height into raw speed; climbing back out trades speed for altitude. That accounting stays balanced at every point along the orbit."
                : "Total specific mechanical energy eps = v^2 / 2 - mu / r stays strictly invariant in an inverse-square central potential. Bound trajectories have eps < 0 (trapped inside the funnel); escape happens exactly at eps >= 0."}
            </p>
            <div className="cta-row">
              <button
                type="button"
                className="rail-btn"
                data-active={showGravityWell}
                onClick={() => {
                  activateBeat(1);
                  setShowGravityWell((v) => !v);
                }}
              >
                {showGravityWell ? "Gravity funnel: Visible" : "Gravity funnel: Hidden"}
              </button>
            </div>
            <div className="inline-metrics">
              <div className="metric-pill">
                <span className="stat-k">Current specific energy</span>
                <span className="stat-v">{specificEnergy.toFixed(2)} km²/s²</span>
              </div>
              <div className="metric-pill">
                <span className="stat-k">Energy regime</span>
                <span className="stat-v">
                  {specificEnergy < 0 ? "Bound (eps < 0)" : "Unbound (eps >= 0)"}
                </span>
              </div>
            </div>
          </section>

          {/* Chapter 3: Ellipses & Kepler's Laws */}
          <section
            data-beat-index="2"
            data-active={activeBeat === 2}
            className="essay-beat"
            tabIndex={-1}
            onClick={() => activateBeat(2)}
            onFocus={() => activateBeat(2)}
          >
            <span className="beat-step">Chapter 03 | Ellipses and Kepler&apos;s laws</span>
            <h2 className="beat-h2">Fire slightly faster and watch the circle stretch</h2>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "What happens if you launch faster than circular speed (7.76 km/s) without reaching escape velocity? The probe overshoots on the far side, climbs into a high elliptical loop, slows way down at its peak, and whips back through its low launch point faster than before."
                : "Launching above v_circ stretches semi-major axis a = -mu / (2*eps) while holding periapsis fixed. Angular momentum h = r * v stays constant, forcing v_peri > v_apo (Kepler II), while orbital period scales strictly as T = 2*pi*sqrt(a^3/mu) (Kepler III)."}
            </p>

            <label className="slider-row">
              <span className="slider-head">
                <span>Orbital speed at perigee (250 km)</span>
                <span className="slider-val">{keplerSpeedKmS.toFixed(2)} km/s</span>
              </span>
              <input
                type="range"
                className="range-input"
                min="7.75"
                max="10.50"
                step="0.05"
                value={keplerSpeedKmS}
                style={sliderStyle(keplerSpeedKmS, 7.75, 10.5)}
                onChange={(e) => {
                  activateBeat(2);
                  setKeplerSpeedKmS(Number(e.target.value));
                }}
              />
            </label>

            <div className="inline-metrics">
              <div className="metric-pill">
                <span className="stat-k">Eccentricity e</span>
                <span className="stat-v">{keplerEcc.toFixed(3)}</span>
              </div>
              <div className="metric-pill">
                <span className="stat-k">Apoapsis altitude</span>
                <span className="stat-v">
                  {cannonballData
                    ? `${Math.round(cannonballData.trajectory.apoapsisAltKm).toLocaleString()} km`
                    : "-"}
                </span>
              </div>
              <div className="metric-pill">
                <span className="stat-k">Speed at high point</span>
                <span className="stat-v">{speedAtApoapsis.toFixed(2)} km/s</span>
              </div>
              <div className="metric-pill">
                <span className="stat-k">Orbital period</span>
                <span className="stat-v">
                  {Number.isFinite(keplerPeriodMin)
                    ? `${keplerPeriodMin.toFixed(0)} min`
                    : "Unbound"}
                </span>
              </div>
            </div>
          </section>

          {/* Chapter 4: Earth-to-Mars Hohmann Transfer */}
          <section
            data-beat-index="3"
            data-active={activeBeat === 3}
            className="essay-beat"
            tabIndex={-1}
            onClick={() => activateBeat(3)}
            onFocus={() => activateBeat(3)}
          >
            <span className="beat-step">Chapter 04 | Flying between worlds</span>
            <h2 className="beat-h2">Why spacecraft take curved ellipses to Mars</h2>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "Because planetary fuel costs scale exponentially, missions do not aim straight at Mars. Instead, they fire once along Earth's motion to turn Earth's orbit into a stretched transfer ellipse whose outer edge kisses Mars months later."
                : "A minimum-energy Hohmann ellipse sets r_p = 1.000 AU and r_a = 1.524 AU around the Sun, requiring delta-v1 at Earth departure plus delta-v2 at Mars arrival over exactly half an orbital period."}
            </p>

            <div className="pf-card">
              <span className="track-name">Estimate the Earth-to-Mars transfer</span>
              <div className="input-row">
                <label className="pf-field">
                  <span>Predicted total Δv (km/s)</span>
                  <input
                    type="number"
                    step="0.1"
                    className="pf-input"
                    value={predDv}
                    onChange={(e) => setPredDv(e.target.value)}
                  />
                </label>
                <label className="pf-field">
                  <span>Predicted flight days</span>
                  <input
                    type="number"
                    step="1"
                    className="pf-input"
                    value={predDays}
                    onChange={(e) => setPredDays(e.target.value)}
                  />
                </label>
              </div>
              <button type="button" className="primary-cta" onClick={commitMarsPrediction}>
                {marsCommitted ? "Transfer prediction saved" : "Commit prediction & compute orbit"}
              </button>
            </div>

            {marsCommitted && hohmannData ? (
              <div className="inline-metrics">
                <div className="metric-pill">
                  <span className="stat-k">Computed Hohmann Δv</span>
                  <span className="stat-v">{hohmannData.transfer.totalDvKmS.toFixed(3)} km/s</span>
                </div>
                <div className="metric-pill">
                  <span className="stat-k">Flight duration</span>
                  <span className="stat-v">
                    {hohmannData.transfer.transferTimeDays.toFixed(1)} days
                  </span>
                </div>
              </div>
            ) : null}
          </section>

          {/* Chapter 5: Tsiolkovsky Propellant Cost */}
          <section
            data-beat-index="4"
            data-active={activeBeat === 4}
            className="essay-beat"
            tabIndex={-1}
            onClick={() => activateBeat(4)}
            onFocus={() => activateBeat(4)}
          >
            <span className="beat-step">Chapter 05 | Why rockets are mostly fuel</span>
            <h2 className="beat-h2">The exponential price of exhaust speed</h2>
            <p className="essay-prose">
              {depthMode === "plain"
                ? "Because every liter of propellant you pack for arrival has to be lifted by earlier propellant, doubling a trip's speed budget demands far more than twice the fuel. Most of any rocket standing on the pad is propellant tankage."
                : "Inverting Tsiolkovsky's rocket equation gives m_prop / m_0 = 1 - exp(-delta_v / (I_sp * g_0)). Propellant fraction climbs exponentially toward 100% once delta_v outpaces engine exhaust velocity."}
            </p>
            <div className="glossary-row">
              <GlossaryChip
                term="Specific impulse (Isp)"
                summary="Fuel efficiency measured in seconds: higher Isp means faster exhaust gas, extracting more velocity push per kilogram burned."
              />
            </div>

            <label className="slider-row">
              <span className="slider-head">
                <span>Target orbit radius (1.52 AU = Mars)</span>
                <span className="slider-val">{targetAu.toFixed(2)} AU</span>
              </span>
              <input
                type="range"
                className="range-input"
                min="1.10"
                max="3.20"
                step="0.02"
                value={targetAu}
                style={sliderStyle(targetAu, 1.1, 3.2)}
                onChange={(e) => {
                  activateBeat(4);
                  setTargetAu(Number(e.target.value));
                }}
              />
            </label>
            <label className="slider-row">
              <span className="slider-head">
                <span>Engine specific impulse Isp</span>
                <span className="slider-val">{ispS.toFixed(0)} s</span>
              </span>
              <input
                type="range"
                className="range-input"
                min="260"
                max="450"
                step="5"
                value={ispS}
                style={sliderStyle(ispS, 260, 450)}
                onChange={(e) => {
                  activateBeat(4);
                  setIspS(Number(e.target.value));
                }}
              />
            </label>

            {hohmannData ? (
              <>
                <div className="inline-metrics">
                  <div className="metric-pill">
                    <span className="stat-k">Total transfer Δv</span>
                    <span className="stat-v">
                      {hohmannData.transfer.totalDvKmS.toFixed(2)} km/s
                    </span>
                  </div>
                  <div className="metric-pill">
                    <span className="stat-k">Propellant mass</span>
                    <span className="stat-v">
                      {(hohmannData.propellantFraction * 100).toFixed(1)}%
                    </span>
                  </div>
                </div>
                <TsiolkovskyChart deltaVKmS={hohmannData.transfer.totalDvKmS} ispS={ispS} />
              </>
            ) : null}

            <div className="checkpoint-block">
              <span className="essay-prose">
                Checkpoint: Why must you carry dramatically more propellant when velocity budget Δv
                exceeds exhaust speed v_e?
              </span>
              <button
                type="button"
                className="choice-btn"
                data-state={
                  checkChoices["unit1-check-propellant"] === "exp" ? "correct" : undefined
                }
                onClick={() => answerCheck("unit1-check-propellant", "exp")}
              >
                Initial fuel must also accelerate fuel saved for later burns, multiplying mass
                exponentially.
              </button>
              <button
                type="button"
                className="choice-btn"
                data-state={checkChoices["unit1-check-propellant"] === "drag" ? "wrong" : undefined}
                onClick={() => answerCheck("unit1-check-propellant", "drag")}
              >
                Interplanetary vacuum drag grows quadratically with cruise distance.
              </button>
            </div>

            <div className="cta-row">
              <Link to="/sandbox" className="primary-cta">
                Continue to Unit 5 Preview: Radar Tracking Sandbox
              </Link>
            </div>
          </section>
        </div>
      </main>

      <dialog
        ref={drawerRef}
        className="mastery-drawer"
        aria-label="Unit 1 Mastery and self-calibration log"
        onClick={(ev) => {
          if (ev.target === drawerRef.current) drawerRef.current?.close();
        }}
      >
        <div className="drawer-head">
          <h2 className="drawer-title">Unit 1 Mastery Log</h2>
          <button type="button" className="rail-btn" onClick={() => drawerRef.current?.close()}>
            Close
          </button>
        </div>

        <div className="mastery-list">
          <div className="mastery-item">
            <div className="slider-head">
              <span>1.1 Circular Orbit Speed Guess</span>
              <span className="slider-val">
                {cannonCommitted
                  ? `${predCannonSpeed} vs ${circularSpeedKmS.toFixed(2)} km/s`
                  : "Locked"}
              </span>
            </div>
            <div className="mastery-bar-track">
              <div
                className="mastery-bar-fill"
                style={{ width: `${cannonCommitted ? 100 : 15}%` }}
              />
            </div>
          </div>

          <div className="mastery-item">
            <div className="slider-head">
              <span>1.4 Earth-Mars Hohmann Calibration</span>
              <span className="slider-val">
                {marsCommitted
                  ? `Δv off ${Math.abs((Number(predDv) || 0) - baselineHohmannDv).toFixed(2)} km/s`
                  : "Locked"}
              </span>
            </div>
            <p className="essay-prose">
              {marsCommitted
                ? `Days residual: |${predDays} - ${baselineHohmannDays.toFixed(1)}| = ${Math.abs((Number(predDays) || 0) - baselineHohmannDays).toFixed(1)} days`
                : "Commit your Chapter 04 prediction to measure estimation accuracy."}
            </p>
          </div>

          <div className="mastery-item">
            <div className="slider-head">
              <span>1.5 Tsiolkovsky Concept Check</span>
              <span className="slider-val">
                {checkChoices["unit1-check-propellant"] === "exp" ? "Mastered" : "Pending"}
              </span>
            </div>
            <div className="mastery-bar-track">
              <div
                className="mastery-bar-fill"
                style={{
                  width: `${checkChoices["unit1-check-propellant"] === "exp" ? 100 : 20}%`,
                }}
              />
            </div>
          </div>
        </div>
      </dialog>
    </div>
  );
}

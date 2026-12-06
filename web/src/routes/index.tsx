import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import type { OrbitsStageController } from "../graphics/OrbitsStageController";
import { createLocalProgressStore } from "../lib/progressStore";
import type { EntryLens } from "../lib/socratic";
import { useLabTheme } from "../lib/theme";
import {
  EARTH,
  MARS,
  SUN,
  hohmannTransfer,
  propagateVerletPacked,
  visVivaSpeed,
} from "../physics/orbits";
import { SpaceTopBar } from "../components/SpaceTopBar";

export const Route = createFileRoute("/")({
  component: ObservatoryEntrance,
});

const progressStore = createLocalProgressStore();

interface TrackInfo {
  readonly id: EntryLens;
  readonly label: string;
  readonly summary: string;
  readonly startCta: string;
  readonly detail: string;
}

const LEARNING_TRACKS: readonly TrackInfo[] = [
  {
    id: "space",
    label: "Space & Astrodynamics",
    summary: "Orbital transfers, mission delta-v budgets, and solar gravity wells.",
    startCta: "Start Lab 1 via Space mission",
    detail:
      "Fly an Earth to Mars Hohmann transfer, explore why interplanetary trips wait for launch windows, and compute propellant mass fractions on NASA/JPL constants.",
  },
  {
    id: "physics",
    label: "Classical Physics",
    summary: "Conservation of energy, inverse-square gravity, and symplectic integration.",
    startCta: "Start Lab 1 via Physics lens",
    detail:
      "Compare Velocity Verlet against Runge-Kutta integration over multi-orbit loops and watch angular momentum and specific orbital energy hold invariant.",
  },
  {
    id: "ml_estimation",
    label: "Scientific ML & Estimation",
    summary: "Extended Kalman Filtering, covariance consistency (NEES), and uncertainty.",
    startCta: "Start Lab 1 via Estimation lens",
    detail:
      "Recover hidden velocity from noisy surface radar pings across horizon blackouts, then sabotage the noise covariance matrix to watch filter consistency fail.",
  },
  {
    id: "python_simulation",
    label: "Python & Numerical Code",
    summary: "Pure Python reference physics verified against Float64 browser workers.",
    startCta: "Open Lab 1 & Sandbox",
    detail:
      "Every browser simulation mirrors a typed Python baseline tested with pytest parity fixtures, variational state-transition matrices, and unit-checked physics helpers.",
  },
];

const CURRICULUM_ITEMS = [
  {
    lab: "Lab 1",
    title: "Orbital Mechanics and Kalman Estimation",
    status: "live" as const,
    statusLabel: "Live now",
    disciplines: "Physics, Space, Scientific ML, Python",
    description:
      "Hohmann transfers, Tsiolkovsky propellant budgets, and Joseph-form Extended Kalman Filtering on rotating-Earth radar measurements.",
    to: "/labs/orbital-mechanics" as const,
  },
  {
    lab: "Lab 2",
    title: "Exoplanet Atmospheres (JWST Spectroscopy)",
    status: "planned" as const,
    statusLabel: "Planned",
    disciplines: "Radiative Transfer, Data Science, Python",
    description:
      "Forward transmission spectrum modeling against NASA MAST transit data with Bayesian posterior retrievals.",
    to: null,
  },
  {
    lab: "Labs 3 to 8",
    title: "Lunar Geology, Solar Storms, Attitude Control, Relativity",
    status: "planned" as const,
    statusLabel: "Planned",
    disciplines: "Geophysics, Plasma Physics, Vision ML, ONNX",
    description:
      "Six upcoming interactive modules backed by NASA PDS, ESA PSA, JSOC, and GWOSC mission archives.",
    to: null,
  },
] as const;

export function isValidEntryLens(val: string | undefined): val is EntryLens {
  return (
    val === "space" || val === "physics" || val === "ml_estimation" || val === "python_simulation"
  );
}

function ObservatoryEntrance() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const transferStatesRef = useRef<Float64Array | null>(null);
  const radiiRef = useRef<{ r1Km: number; r2Km: number }>({
    r1Km: EARTH.semiMajorAxisKm ?? 149597870.7,
    r2Km: MARS.semiMajorAxisKm ?? 227939200.0,
  });
  const isDarkRef = useRef(true);

  const titleId = useId();
  const { isDark, toggleTheme } = useLabTheme();
  const [lens, setLens] = useState<EntryLens>("space");
  const [webGpuReady, setWebGpuReady] = useState<"loading" | "ready" | "fallback">("loading");

  isDarkRef.current = isDark;

  useEffect(() => {
    void progressStore.load().then((snap) => {
      const savedLens = snap.preferences["activeLens"];
      if (isValidEntryLens(savedLens)) setLens(savedLens);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const host = stageHostRef.current;
    if (!host) return;

    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
    const r2Km = MARS.semiMajorAxisKm ?? 227939200.0;
    radiiRef.current = { r1Km, r2Km };
    const transfer = hohmannTransfer(r1Km, r2Km, SUN.muKm3S2);
    const aTrans = 0.5 * (r1Km + r2Km);
    const vPeri = visVivaSpeed(r1Km, aTrans, SUN.muKm3S2);
    transferStatesRef.current = propagateVerletPacked(
      { xKm: r1Km, yKm: 0, vxKmS: 0, vyKmS: vPeri },
      SUN.muKm3S2,
      transfer.transferTimeS / 160,
      160,
    );

    void import("../graphics/OrbitsStageController")
      .then(({ OrbitsStageController }) => OrbitsStageController.mount(host))
      .then((ctrl) => {
        if (!active) {
          ctrl.dispose();
          return;
        }
        ctrl.setCameraPreset({ azimuth: 0.72, polar: 1.06, radius: 4.15, panOffset: -0.45 });
        ctrl.updateScene({
          mission: "hohmann",
          isDark: isDarkRef.current,
          showGravityWell: true,
          r1Km,
          r2Km,
          transferStates: transferStatesRef.current ?? undefined,
          showHudLabels: false,
        });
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
    const ctrl = controllerRef.current;
    const transferStates = transferStatesRef.current;
    if (!ctrl || !transferStates || webGpuReady !== "ready") return;
    ctrl.updateScene({
      mission: "hohmann",
      isDark,
      showGravityWell: true,
      r1Km: radiiRef.current.r1Km,
      r2Km: radiiRef.current.r2Km,
      transferStates,
      showHudLabels: false,
    });
  }, [isDark, webGpuReady]);

  const selectTrack = (next: EntryLens) => {
    setLens(next);
    void progressStore.setPreference("activeLens", next);
  };

  const activeTrack = LEARNING_TRACKS.find((t) => t.id === lens) ?? LEARNING_TRACKS[0];

  return (
    <div className="lab-shell">
      <div className="stage-backdrop" aria-labelledby={titleId}>
        <div ref={stageHostRef} className="stage-canvas-host" />
        {webGpuReady !== "ready" ? (
          <div className="stage-fallback">
            {webGpuReady === "loading" ? "Initializing Three.js WebGPU observatory..." : ""}
          </div>
        ) : null}
      </div>

      <SpaceTopBar activeRoute="home" isDark={isDark} onToggleTheme={toggleTheme} />

      <main className="entrance-stage">
        <div className="entrance-container">
          <div className="entrance-copy">
            <span className="eyebrow-note">
              Interactive learning studio for Space, Physics, Scientific ML, and Python
            </span>
            <h1 id={titleId} className="monumental-h1">
              Orbital mechanics and estimation, tested on real mission numbers
            </h1>
            <p className="lead-copy">
              Principia Observatory teaches classical physics, spaceflight engineering, and state
              estimation without passive video lectures. Pick the angle that matches what you want
              to learn, test a numerical prediction first, and manipulate the live physics in 3D.
            </p>

            <div className="track-grid" role="group" aria-label="Choose your learning track">
              {LEARNING_TRACKS.map((track) => (
                <button
                  key={track.id}
                  type="button"
                  className="track-card"
                  aria-pressed={lens === track.id}
                  onClick={() => selectTrack(track.id)}
                >
                  <span className="track-name">{track.label}</span>
                  <span className="track-desc">{track.summary}</span>
                </button>
              ))}
            </div>

            <div className="guide-panel">
              <p className="lead-copy">{activeTrack.detail}</p>
              <div className="cta-row">
                <Link to="/labs/orbital-mechanics" className="primary-cta">
                  {activeTrack.startCta}
                </Link>
                <Link to="/sandbox" className="ghost-cta">
                  Open interactive Sandbox
                </Link>
              </div>
            </div>
          </div>

          <section className="guide-panel" aria-label="How each module works">
            <h2 className="section-heading">How learning works here</h2>
            <div className="flow-strip">
              <div className="flow-step">
                <span className="flow-num">Step 1</span>
                <span className="track-name">Predict before seeing</span>
                <span className="track-desc">
                  Commit your own delta-v or travel-time estimate before the solver reveals NASA/JPL
                  values.
                </span>
              </div>
              <div className="flow-step">
                <span className="flow-num">Step 2</span>
                <span className="track-name">Toggle depth when ready</span>
                <span className="track-desc">
                  Switch between Plain English intuition and full Engineer state vectors and
                  Jacobians at any beat.
                </span>
              </div>
              <div className="flow-step">
                <span className="flow-num">Step 3</span>
                <span className="track-name">Break assumptions deliberately</span>
                <span className="track-desc">
                  Sabotage Kalman noise models and watch Normalized Estimation Error Squared diverge
                  from 4.0 in real time.
                </span>
              </div>
            </div>
          </section>

          <section className="guide-panel" aria-label="Curriculum and sibling labs">
            <h2 className="section-heading">Curriculum and companion lab</h2>
            <div className="curriculum-grid">
              {CURRICULUM_ITEMS.map((item) => (
                <article key={item.lab} className="curriculum-card">
                  <span className="curriculum-badge" data-status={item.status}>
                    {item.lab} | {item.statusLabel}
                  </span>
                  <span className="track-name">{item.title}</span>
                  <span className="track-desc">{item.description}</span>
                  <span className="eyebrow-note">{item.disciplines}</span>
                  {item.to ? (
                    <div className="cta-row">
                      <Link to={item.to} className="ghost-cta">
                        Enter {item.lab}
                      </Link>
                    </div>
                  ) : null}
                </article>
              ))}
              <article className="curriculum-card">
                <span className="curriculum-badge" data-status="live">
                  Sibling repo | Live
                </span>
                <span className="track-name">Apex Wall (F1 Strategy Lab)</span>
                <span className="track-desc">
                  Applies the same Kalman and causal evaluation methods to Data Science, Machine
                  Learning, F1 race strategy, and Databricks MLOps promotion gates.
                </span>
                <span className="eyebrow-note">Data Science, ML, Rust/WASM, MLOps</span>
                <div className="cta-row">
                  <a
                    href="https://github.com/mattpjohnston/f1-strategy-lab"
                    target="_blank"
                    rel="noreferrer"
                    className="ghost-cta"
                  >
                    View f1-strategy-lab repo
                  </a>
                </div>
              </article>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

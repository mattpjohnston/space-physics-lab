import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { SpaceTopBar } from "../components/SpaceTopBar";
import type { OrbitsStageController } from "../graphics/OrbitsStageController";
import { createLocalProgressStore } from "../lib/progressStore";
import type { EntryLens } from "../lib/socratic";
import { useLabTheme } from "../lib/theme";
import { EARTH, simulateLaunchTrajectory } from "../physics/orbits";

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
    label: "Spaceflight & Astrodynamics",
    summary: "Launch speeds, orbital transfers, mission velocity budgets, and gravity wells.",
    startCta: "Start Unit 1: Motion, Gravity & Orbits",
    detail:
      "Start from Newton's mountain cannonball above Earth, discover why circular orbits work, shape ellipses, and compute interplanetary Hohmann transfers on NASA/JPL planetary constants.",
  },
  {
    id: "physics",
    label: "Classical Physics",
    summary: "Inverse-square gravity, conservation of energy and angular momentum, Kepler's laws.",
    startCta: "Explore Unit 1 via Classical Mechanics",
    detail:
      "Watch total specific orbital energy separate bound ellipses from escape hyperbolas while angular momentum speeds spacecraft up at closest approach.",
  },
  {
    id: "ml_estimation",
    label: "Scientific AI & State Estimation",
    summary: "Kalman filtering across horizon blackouts, physics-informed ML, and inference.",
    startCta: "Start Unit 1, then test Unit 5 Radar EKF",
    detail:
      "Master classical orbits in Unit 1, then step into the open Sandbox to recover spacecraft trajectories from noisy surface radar measurements across blind spots.",
  },
  {
    id: "python_simulation",
    label: "Computational Physics",
    summary: "Symplectic integration, multi-body sensitivity, and numerical stability.",
    startCta: "Enter Unit 1 Interactive Simulator",
    detail:
      "Inspect how time integration, initial conditions, and nonlinear dynamics behave when conservation laws hold and when approximations break.",
  },
];

interface CurriculumUnit {
  readonly part: string;
  readonly unit: string;
  readonly title: string;
  readonly status: "live" | "preview" | "planned";
  readonly statusLabel: string;
  readonly question: string;
  readonly to: "/labs/orbital-mechanics" | "/sandbox" | null;
}

const CURRICULUM_UNITS: readonly CurriculumUnit[] = [
  {
    part: "Part 1 Classical Mechanics & Orbits",
    unit: "Unit 1",
    title: "Motion, Gravity & Orbits",
    status: "live",
    statusLabel: "Live now",
    question:
      "Newton's cannonball, gravity funnels, Kepler's ellipses, Earth-Mars Hohmann transfers, and Tsiolkovsky propellant cost.",
    to: "/labs/orbital-mechanics",
  },
  {
    part: "Part 1 Classical Mechanics & Orbits",
    unit: "Unit 2",
    title: "N-Body Chaos, Resonances & Lagrange Points",
    status: "planned",
    statusLabel: "Planned",
    question:
      "Why three gravitating bodies resist closed formulas, symplectic integration, and orbital resonances.",
    to: null,
  },
  {
    part: "Part 1 Classical Mechanics & Orbits",
    unit: "Unit 3",
    title: "Rigid Body Attitude & Rotational Control",
    status: "planned",
    statusLabel: "Planned",
    question: "Quaternions vs gimbal lock, inertia tensors, and reaction-wheel pointing.",
    to: null,
  },
  {
    part: "Part 1 Classical Mechanics & Orbits",
    unit: "Unit 4",
    title: "Relativity & Extreme Gravity",
    status: "planned",
    statusLabel: "Planned",
    question: "GPS clock corrections, orbital precession, lensing, and gravitational waveforms.",
    to: null,
  },
  {
    part: "Part 2 Estimation & Scientific ML",
    unit: "Unit 5",
    title: "State Estimation & Radar Tracking",
    status: "preview",
    statusLabel: "Preview in Sandbox",
    question:
      "Recovering orbital velocity from noisy polar radar pings through rotating-Earth horizon blackouts.",
    to: "/sandbox",
  },
  {
    part: "Part 2 Estimation & Scientific ML",
    unit: "Unit 6",
    title: "Physics-Informed Neural Networks",
    status: "planned",
    statusLabel: "Planned",
    question: "Embedding differential equations and invariants directly into neural training.",
    to: null,
  },
  {
    part: "Part 2 Estimation & Scientific ML",
    unit: "Unit 7",
    title: "Surrogate Modeling & Differentiable Physics",
    status: "planned",
    statusLabel: "Planned",
    question: "Fast forward surrogates audited strictly against conservation laws.",
    to: null,
  },
  {
    part: "Part 3 Light, Spectra & Imaging",
    unit: "Unit 8",
    title: "Optics, Telescopes & Interferometry",
    status: "planned",
    statusLabel: "Planned",
    question: "Diffraction limits and Fourier aperture synthesis across telescope baselines.",
    to: null,
  },
  {
    part: "Part 3 Light, Spectra & Imaging",
    unit: "Unit 9",
    title: "Spectroscopy & Atmospheric Retrieval",
    status: "planned",
    statusLabel: "Planned",
    question: "Reading exoplanet atmospheric composition from transmission absorption spectra.",
    to: null,
  },
  {
    part: "Part 4 Planetary Science & Exploration",
    unit: "Unit 10",
    title: "Planetary Surfaces & Crater Morphometry",
    status: "planned",
    statusLabel: "Planned",
    question: "Surface slope hazards, crater size-frequency dating, and safe landing ellipses.",
    to: null,
  },
  {
    part: "Part 4 Planetary Science & Exploration",
    unit: "Unit 11",
    title: "Orbital Determination & Simulation Inference",
    status: "planned",
    statusLabel: "Planned",
    question:
      "Inferring physical parameters when forward physics simulations replace closed likelihoods.",
    to: null,
  },
  {
    part: "Part 4 Planetary Science & Exploration",
    unit: "Unit 12",
    title: "Autonomous Mission Planning & Navigation",
    status: "planned",
    statusLabel: "Planned",
    question:
      "Terrain-relative optical navigation and fault-tolerant onboard trajectory selection.",
    to: null,
  },
];

export function isValidEntryLens(val: string | undefined): val is EntryLens {
  return (
    val === "space" || val === "physics" || val === "ml_estimation" || val === "python_simulation"
  );
}

function ObservatoryEntrance() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const heroTrajectoryRef = useRef<Float64Array | null>(null);
  const titleId = useId();

  const { isDark, toggleTheme } = useLabTheme();
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  const [lens, setLens] = useState<EntryLens>("space");
  const [stageReady, setStageReady] = useState<"loading" | "ready" | "fallback">("loading");

  useEffect(() => {
    void progressStore.load().then((data) => {
      const saved = data.preferences.activeLens;
      if (isValidEntryLens(saved)) setLens(saved);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const host = stageHostRef.current;
    if (!host) return;

    const traj = simulateLaunchTrajectory(520, 7.62, 260);
    heroTrajectoryRef.current = traj.states;

    void import("../graphics/OrbitsStageController")
      .then(({ OrbitsStageController }) => OrbitsStageController.mount(host))
      .then((ctrl) => {
        if (!active) {
          ctrl.dispose();
          return;
        }
        ctrl.setCameraPreset({ azimuth: 0.58, polar: 1.08, radius: 3.15, panOffset: -0.45 });
        ctrl.updateScene({
          mission: "cannonball",
          isDark: isDarkRef.current,
          showGravityWell: false,
          r1Km: EARTH.radiusKm,
          r2Km: EARTH.radiusKm,
          cannonballStates: traj.states,
          cannonballOutcome: traj.outcome,
          cannonballSpeedKmS: 7.62,
          showHudLabels: false,
        });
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
    const ctrl = controllerRef.current;
    const trajStates = heroTrajectoryRef.current;
    if (!ctrl || !trajStates || stageReady !== "ready") return;
    ctrl.updateScene({
      mission: "cannonball",
      isDark,
      showGravityWell: false,
      r1Km: EARTH.radiusKm,
      r2Km: EARTH.radiusKm,
      cannonballStates: trajStates,
      cannonballOutcome: "orbit",
      cannonballSpeedKmS: 7.62,
      showHudLabels: false,
    });
  }, [isDark, stageReady]);

  const selectTrack = (next: EntryLens) => {
    setLens(next);
    void progressStore.setPreference("activeLens", next);
  };

  const activeTrack = LEARNING_TRACKS.find((t) => t.id === lens) ?? LEARNING_TRACKS[0];

  return (
    <div className="lab-shell">
      <div className="stage-backdrop" aria-labelledby={titleId}>
        <div ref={stageHostRef} className="stage-canvas-host" />
        {stageReady !== "ready" ? (
          <div className="stage-fallback">
            {stageReady === "loading" ? "Loading 3D observatory..." : ""}
          </div>
        ) : null}
      </div>

      <SpaceTopBar activeRoute="home" isDark={isDark} onToggleTheme={toggleTheme} />

      <main className="entrance-stage">
        <div className="entrance-container">
          <div className="entrance-copy">
            <span className="eyebrow-note">
              Interactive curriculum for Physics, Space Science &amp; Scientific AI
            </span>
            <h1 id={titleId} className="monumental-h1">
              Learn physics, space systems, and scientific AI from first principles
            </h1>
            <p className="lead-copy">
              Principia Observatory replaces passive lectures with hands-on experiments grounded in
              NASA/JPL planetary constants. Pick the lens that fits your curiosity, commit a
              prediction before seeing the solution, and steer live trajectories over Earth and
              Mars.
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
                  Open Radar &amp; Transfer Sandbox
                </Link>
              </div>
            </div>
          </div>

          <section className="guide-panel" aria-label="How each unit works">
            <h2 className="section-heading">How learning works here</h2>
            <div className="flow-strip">
              <div className="flow-step">
                <span className="flow-num">Step 1</span>
                <span className="track-name">Predict before seeing</span>
                <span className="track-desc">
                  Lock in your orbital speed or transfer fuel estimate before the physics reveals
                  what actually happens.
                </span>
              </div>
              <div className="flow-step">
                <span className="flow-num">Step 2</span>
                <span className="track-name">Adjust explanation depth</span>
                <span className="track-desc">
                  Move seamlessly between Plain English intuition and full Engineer math whenever
                  you want the equations.
                </span>
              </div>
              <div className="flow-step">
                <span className="flow-num">Step 3</span>
                <span className="track-name">Push physical assumptions</span>
                <span className="track-desc">
                  Cross critical thresholds from suborbital impact to escape velocity, or test noisy
                  radar blind spots in Sandbox.
                </span>
              </div>
            </div>
          </section>

          <section className="guide-panel" aria-label="12-Unit Curriculum Roadmap">
            <h2 className="section-heading">Complete 12-Unit Curriculum</h2>
            <p className="track-desc" style={{ marginBottom: "12px" }}>
              Jump straight into Unit 1 to build rock-solid intuition on gravity and orbits, preview
              Unit 5 radar tracking in Sandbox, or inspect the full roadmap across planetary science
              and scientific machine learning.
            </p>
            <div className="curriculum-grid">
              {CURRICULUM_UNITS.map((item) => (
                <article key={item.unit} className="curriculum-card">
                  <span
                    className="curriculum-badge"
                    data-status={
                      item.status === "live" || item.status === "preview" ? "live" : "planned"
                    }
                  >
                    {item.unit} | {item.statusLabel}
                  </span>
                  <span className="eyebrow-note">{item.part}</span>
                  <span className="track-name">{item.title}</span>
                  <span className="track-desc">{item.question}</span>
                  {item.to ? (
                    <div className="cta-row">
                      <Link to={item.to} className="ghost-cta">
                        {item.status === "live" ? `Open ${item.unit}` : "Preview in Sandbox"}
                      </Link>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

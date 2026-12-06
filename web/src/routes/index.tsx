import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import type { OrbitsStageController } from "../graphics/OrbitsStageController";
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

const LENS_TAGLINES: Record<EntryLens, string> = {
  space:
    "Fly interplanetary transfers inside a glowing gravitational potential well and track live propellant budgets on NASA/JPL constants.",
  physics:
    "Watch Kepler's conservation laws hold to 10⁻¹⁰ precision across symplectic integrators before opening any textbook derivation.",
  ml_estimation:
    "Recover hidden 4D orbital state vectors from noisy polar radar pings using an honest Joseph-form Extended Kalman Filter.",
};

function ObservatoryEntrance() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitsStageController | null>(null);
  const titleId = useId();
  const { isDark, toggleTheme } = useLabTheme();
  const [lens, setLens] = useState<EntryLens>("space");
  const [webGpuReady, setWebGpuReady] = useState<"loading" | "ready" | "fallback">("loading");

  useEffect(() => {
    let active = true;
    const host = stageHostRef.current;
    if (!host) return;

    const r1Km = EARTH.semiMajorAxisKm ?? 149597870.7;
    const r2Km = MARS.semiMajorAxisKm ?? 227939200.0;
    const transfer = hohmannTransfer(r1Km, r2Km, SUN.muKm3S2);
    const aTrans = 0.5 * (r1Km + r2Km);
    const vPeri = visVivaSpeed(r1Km, aTrans, SUN.muKm3S2);
    const transferStates = propagateVerletPacked(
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
          isDark,
          showGravityWell: true,
          r1Km,
          r2Km,
          transferStates,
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
  }, [isDark]);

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
        <div className="entrance-copy">
          <h1 id={titleId} className="monumental-h1">
            Orbital Mechanics, from First Principles
          </h1>
          <p className="lead-copy">{LENS_TAGLINES[lens]}</p>

          <div className="lens-row" role="group" aria-label="Choose your lens">
            <button
              type="button"
              className="lens-pill"
              aria-pressed={lens === "space"}
              onClick={() => setLens("space")}
            >
              Space
            </button>
            <button
              type="button"
              className="lens-pill"
              aria-pressed={lens === "physics"}
              onClick={() => setLens("physics")}
            >
              Physics
            </button>
            <button
              type="button"
              className="lens-pill"
              aria-pressed={lens === "ml_estimation"}
              onClick={() => setLens("ml_estimation")}
            >
              ML &amp; Estimation
            </button>
          </div>

          <div className="cta-row">
            <Link to="/labs/orbital-mechanics" className="primary-cta">
              Begin Lab 01
            </Link>
            <Link to="/sandbox" className="ghost-cta">
              Open Flight Deck
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}

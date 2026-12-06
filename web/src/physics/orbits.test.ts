import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createLocalProgressStore, type StorageLike } from "../lib/progressStore";
import {
  LAB1_CROSS_LAB_LINKS,
  LAB1_SOURCES,
  exportSocraticMarkdown,
  type SocraticContextPacket,
} from "../lib/socratic";
import {
  EARTH,
  G0_KM_S2,
  MARS,
  SUN,
  eccentricityMagnitude,
  hohmannTransfer,
  orbitalPeriod,
  propellantMassFraction,
  propagateRk4Packed,
  propagateVerletPacked,
  runEkfFromObservations,
  runOrbitEkfPacked,
  simulateLaunchTrajectory,
  solveKeplerEquation,
  specificAngularMomentum,
  specificOrbitalEnergy,
  tsiolkovskyDeltaV,
  visVivaSpeed,
  type State2D,
} from "./orbits";

interface ParityFixture {
  readonly hohmann: {
    readonly r1Km: number;
    readonly r2Km: number;
    readonly dv1KmS: number;
    readonly dv2KmS: number;
    readonly totalDvKmS: number;
    readonly transferTimeDays: number;
  };
  readonly kepler: ReadonlyArray<{ readonly M: number; readonly e: number; readonly E: number }>;
  readonly ekf: {
    readonly dtS: number;
    readonly muKm3S2: number;
    readonly rangeSigmaKm: number;
    readonly bearingSigmaRad: number;
    readonly processAccelSigmaKmS2: number;
    readonly initialEst: [number, number, number, number];
    readonly initialCov: number[];
    readonly truth: Array<[number, number, number, number]>;
    readonly observations: Array<{
      readonly tS: number;
      readonly stationXKm: number;
      readonly stationYKm: number;
      readonly visible: boolean;
      readonly rangeKm: number | null;
      readonly bearingRad: number | null;
    }>;
    readonly estFinal: [number, number, number, number];
    readonly covFinal: number[];
    readonly meanNees: number;
    readonly positionRmseKm: number;
    readonly velocityRmseKmS: number;
  };
}

describe("Lab 1 Orbital Physics & EKF (Python Parity)", () => {
  it("conserves energy and angular momentum above Earth radius over 2 eccentric orbits", () => {
    const aKm = 15000.0;
    const ecc = 0.5;
    const rPerigee = aKm * (1.0 - ecc);
    expect(rPerigee).toBeGreaterThan(EARTH.radiusKm + 500);
    const vPerigee = visVivaSpeed(rPerigee, aKm, EARTH.muKm3S2);
    const initial: State2D = { xKm: rPerigee, yKm: 0, vxKmS: 0, vyKmS: vPerigee };

    const periodS = orbitalPeriod(aKm, EARTH.muKm3S2);
    const dtS = 5.0;
    const steps = Math.floor((2.0 * periodS) / dtS);

    const e0 = specificOrbitalEnergy(initial, EARTH.muKm3S2);
    const h0 = specificAngularMomentum(initial);
    expect(eccentricityMagnitude(initial, EARTH.muKm3S2)).toBeCloseTo(ecc, 12);

    for (const packed of [
      propagateVerletPacked(initial, EARTH.muKm3S2, dtS, steps),
      propagateRk4Packed(initial, EARTH.muKm3S2, dtS, steps),
    ]) {
      for (let i = 0; i <= steps; i += 20) {
        const b = i * 4;
        const st: State2D = {
          xKm: packed[b],
          yKm: packed[b + 1],
          vxKmS: packed[b + 2],
          vyKmS: packed[b + 3],
        };
        const ef = specificOrbitalEnergy(st, EARTH.muKm3S2);
        const hf = specificAngularMomentum(st);
        expect(Math.abs(ef - e0) / Math.abs(e0)).toBeLessThan(2e-5);
        expect(Math.abs(hf - h0) / Math.abs(h0)).toBeLessThan(1e-7);
      }
    }
  });

  it("matches NASA/Curtis Earth-Mars Hohmann transfer", () => {
    const r1 = EARTH.semiMajorAxisKm;
    const r2 = MARS.semiMajorAxisKm;
    expect(r1).toBeDefined();
    expect(r2).toBeDefined();

    const transfer = hohmannTransfer(r1!, r2!, SUN.muKm3S2);
    expect(transfer.dv1KmS).toBeCloseTo(2.945, 2);
    expect(transfer.dv2KmS).toBeCloseTo(2.649, 2);
    expect(transfer.totalDvKmS).toBeCloseTo(5.594, 2);
    expect(transfer.transferTimeDays).toBeCloseTo(258.9, 0);
  });

  it("solves Kepler equation across eccentricities including near-parabolic edge cases", () => {
    for (const ecc of [0.0, 0.2, 0.7, 0.9, 0.999999]) {
      for (const m of [-1.3, -1e-16, 0.0, 1e-10, 0.45, 2.7, 5.9, 8.1]) {
        const eAnom = solveKeplerEquation(m, ecc);
        expect(eAnom - ecc * Math.sin(eAnom)).toBeCloseTo(m, 11);
      }
    }
    const eParab = solveKeplerEquation(1e-10, 0.999999);
    expect(Math.abs(eParab - 0.999999 * Math.sin(eParab) - 1e-10)).toBeLessThan(1e-15);
    expect(() => solveKeplerEquation(1.0, Number.NaN)).toThrow(RangeError);
    expect(() => solveKeplerEquation(1.0, 0.5, 1e-12, 0)).toThrow(RangeError);
  });

  it("matches independent Tsiolkovsky textbook identity and rejects invalid domain inputs", () => {
    const isp = 350.0;
    expect(tsiolkovskyDeltaV(isp, Math.E * 100.0, 100.0)).toBeCloseTo(isp * G0_KM_S2, 11);

    const dv = 5.6;
    const frac = propellantMassFraction(dv, isp);
    const m0 = 1000.0;
    const mf = m0 * (1 - frac);
    expect(tsiolkovskyDeltaV(isp, m0, mf)).toBeCloseTo(dv, 12);
    expect(() => tsiolkovskyDeltaV(isp, 500, 600)).toThrow(RangeError);
    expect(() => solveKeplerEquation(1.0, 1.0)).toThrow(RangeError);
    expect(() =>
      propagateVerletPacked({ xKm: 0, yKm: 0, vxKmS: 0, vyKmS: 7 }, EARTH.muKm3S2, 10, 5),
    ).toThrow(RangeError);
    expect(() =>
      runOrbitEkfPacked({
        aKm: 10000,
        eccentricity: 0.5,
        rangeSigmaKm: 25,
        bearingSigmaRad: 0.002,
      }),
    ).toThrow(RangeError);
  });

  it("runs topocentric variational EKF with horizon blackouts and tight 30-seed ensemble NEES", () => {
    const res = runOrbitEkfPacked({
      rangeSigmaKm: 25.0,
      bearingSigmaRad: 0.002,
      seed: 42,
    });
    expect(res.positionRmseKm).toBeLessThan(res.rawPositionRmseKm * 0.75);
    expect(res.visibilityFraction).toBeGreaterThan(0.3);
    expect(res.visibilityFraction).toBeLessThan(0.85);

    let sumMeanNees = 0;
    const seeds = 30;
    for (let s = 0; s < seeds; s++) {
      const r = runOrbitEkfPacked({
        rangeSigmaKm: 25.0,
        bearingSigmaRad: 0.002,
        seed: s,
      });
      sumMeanNees += r.meanNees;
    }
    const ensembleMean = sumMeanNees / seeds;
    expect(ensembleMean).toBeGreaterThan(3.0);
    expect(ensembleMean).toBeLessThan(5.2);
  });

  it("matches Python golden parity fixture within 1e-8 across Hohmann, Kepler, and EKF", () => {
    const raw = readFileSync(
      new URL("../../../tests/parity_fixture.json", import.meta.url),
      "utf8",
    );
    const fix = JSON.parse(raw) as ParityFixture;

    const ht = hohmannTransfer(fix.hohmann.r1Km, fix.hohmann.r2Km, SUN.muKm3S2);
    expect(ht.dv1KmS).toBeCloseTo(fix.hohmann.dv1KmS, 12);
    expect(ht.dv2KmS).toBeCloseTo(fix.hohmann.dv2KmS, 12);
    expect(ht.transferTimeDays).toBeCloseTo(fix.hohmann.transferTimeDays, 12);

    for (const k of fix.kepler) {
      expect(solveKeplerEquation(k.M, k.e)).toBeCloseTo(k.E, 12);
    }

    const truthFlat = new Float64Array(fix.ekf.truth.length * 4);
    for (let i = 0; i < fix.ekf.truth.length; i++) {
      truthFlat.set(fix.ekf.truth[i], i * 4);
    }
    const tsEkf = runEkfFromObservations({
      initialState: {
        xKm: fix.ekf.initialEst[0],
        yKm: fix.ekf.initialEst[1],
        vxKmS: fix.ekf.initialEst[2],
        vyKmS: fix.ekf.initialEst[3],
      },
      initialCov: new Float64Array(fix.ekf.initialCov),
      observations: fix.ekf.observations,
      dtS: fix.ekf.dtS,
      muKm3S2: fix.ekf.muKm3S2,
      rangeSigmaKm: fix.ekf.rangeSigmaKm,
      bearingSigmaRad: fix.ekf.bearingSigmaRad,
      processAccelSigmaKmS2: fix.ekf.processAccelSigmaKmS2,
      truthStates: truthFlat,
    });
    const last = (tsEkf.steps - 1) * 4;
    expect(tsEkf.estStates[last]).toBeCloseTo(fix.ekf.estFinal[0], 8);
    expect(tsEkf.estStates[last + 1]).toBeCloseTo(fix.ekf.estFinal[1], 8);
    expect(tsEkf.estStates[last + 2]).toBeCloseTo(fix.ekf.estFinal[2], 8);
    expect(tsEkf.estStates[last + 3]).toBeCloseTo(fix.ekf.estFinal[3], 8);
    expect(tsEkf.positionRmseKm).toBeCloseTo(fix.ekf.positionRmseKm, 8);
    expect(tsEkf.meanNees).toBeCloseTo(fix.ekf.meanNees, 8);
  });

  it("redacts Socratic ground truth before Productive Failure commit and includes CrossLabLink", () => {
    const basePacket: SocraticContextPacket = {
      labId: "lab-01-orbital-mechanics",
      missionId: "noisy-polar-orbit-ekf",
      activeLens: "ml_estimation",
      productiveFailureCommitted: false,
      learnerPrediction: { predicted_total_dv_km_s: 5.5 },
      simulationState: { eccentricity: 0.25 },
      groundTruth: { total_dv_km_s: 5.594 },
      subskills: [
        {
          subskillId: "1B.3",
          label: "NEES calibration",
          level: 3,
          lens: "ml_estimation",
        },
      ],
      sources: LAB1_SOURCES,
      crossLabLinks: LAB1_CROSS_LAB_LINKS,
      promptQuestion: "Why does the EKF recover velocity from range and bearing alone?",
    };

    const lockedMd = exportSocraticMarkdown(basePacket);
    expect(lockedMd).toContain("LOCKED until learner commits a prediction");
    expect(lockedMd).not.toContain("5.594");
    expect(lockedMd).toContain("Cross-Lab Bridges");
    expect(lockedMd).toContain("f1-strategy-lab");

    const unlockedMd = exportSocraticMarkdown({
      ...basePacket,
      productiveFailureCommitted: true,
    });
    expect(unlockedMd).toContain("5.594");
  });

  it("persists predictions and active lens across reloads and ignores malformed JSON", async () => {
    const map = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
    };
    const key = "principia-progress-v1:space-physics-lab";
    const store = createLocalProgressStore(key, storage);
    await store.recordDecision(
      "earth-mars-hohmann-budget",
      JSON.stringify({ dv: "5.6", days: "259" }),
    );
    await store.setPreference("activeLens", "ml_estimation");

    const reloaded = await createLocalProgressStore(key, storage).load();
    expect(reloaded.decisions["earth-mars-hohmann-budget"]?.attempts).toBe(1);
    expect(reloaded.decisions["earth-mars-hohmann-budget"]?.chosenOption).toContain("5.6");
    expect(reloaded.preferences.activeLens).toBe("ml_estimation");

    const safe = await createLocalProgressStore(key, {
      getItem: () => "{corrupt",
      setItem: () => undefined,
    }).load();
    expect(safe.decisions).toEqual({});
  });

  it("collapses covariance calibration (NEES > 10) when filterRScale is overconfident (0.06)", () => {
    const nominal = runOrbitEkfPacked({
      rangeSigmaKm: 25,
      bearingSigmaRad: 0.002,
      eccentricity: 0.25,
      seed: 42,
      filterRScale: 1.0,
    });
    const sabotaged = runOrbitEkfPacked({
      rangeSigmaKm: 25,
      bearingSigmaRad: 0.002,
      eccentricity: 0.25,
      seed: 42,
      filterRScale: 0.06,
    });
    expect(nominal.meanNees).toBeLessThan(8.0);
    expect(sabotaged.meanNees).toBeGreaterThan(10.0);
  });

  it("classifies Newton's cannonball trajectories into suborbital, orbit, and escape regimes", () => {
    const suborbital = simulateLaunchTrajectory(220, 4.0);
    expect(suborbital.outcome).toBe("suborbital");
    expect(suborbital.specificEnergyKm2S2).toBeLessThan(0);

    const orbit = simulateLaunchTrajectory(220, 7.77);
    expect(orbit.outcome).toBe("orbit");
    expect(orbit.eccentricity).toBeLessThan(0.05);
    expect(orbit.periapsisAltKm).toBeGreaterThan(150);

    const escape = simulateLaunchTrajectory(220, 11.2);
    expect(escape.outcome).toBe("escape");
    expect(escape.eccentricity).toBeGreaterThanOrEqual(1.0);
    expect(escape.specificEnergyKm2S2).toBeGreaterThanOrEqual(0);
  });
});

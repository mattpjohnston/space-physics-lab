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
  MARS,
  SUN,
  eccentricityMagnitude,
  hohmannTransfer,
  orbitalPeriod,
  propellantMassFraction,
  propagateRk4Packed,
  propagateVerletPacked,
  runOrbitEkfPacked,
  solveKeplerEquation,
  specificAngularMomentum,
  specificOrbitalEnergy,
  tsiolkovskyDeltaV,
  visVivaSpeed,
  type State2D,
} from "./orbits";

describe("Lab 1 Orbital Physics & EKF (Python Parity)", () => {
  it("conserves energy and angular momentum over 2 eccentric orbits", () => {
    const aKm = 12000.0;
    const ecc = 0.5;
    const rPerigee = aKm * (1.0 - ecc);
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
      const b = steps * 4;
      const fin: State2D = {
        xKm: packed[b],
        yKm: packed[b + 1],
        vxKmS: packed[b + 2],
        vyKmS: packed[b + 3],
      };
      const ef = specificOrbitalEnergy(fin, EARTH.muKm3S2);
      const hf = specificAngularMomentum(fin);
      expect(Math.abs(ef - e0) / Math.abs(e0)).toBeLessThan(1e-5);
      expect(Math.abs(hf - h0) / Math.abs(h0)).toBeLessThan(1e-5);
    }
  });

  it("matches NASA/Curtis Earth->Mars Hohmann transfer", () => {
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

  it("solves Kepler equation across eccentricities", () => {
    for (const ecc of [0.0, 0.2, 0.7, 0.9]) {
      for (const m of [-1.3, 0.0, 0.45, 2.7, 5.9, 8.1]) {
        const eAnom = solveKeplerEquation(m, ecc);
        expect(eAnom - ecc * Math.sin(eAnom)).toBeCloseTo(m, 11);
      }
    }
  });

  it("round-trips Tsiolkovsky rocket equation and rejects invalid inputs", () => {
    const dv = 5.6;
    const isp = 350.0;
    const frac = propellantMassFraction(dv, isp);
    const m0 = 1000.0;
    const mf = m0 * (1 - frac);
    expect(tsiolkovskyDeltaV(isp, m0, mf)).toBeCloseTo(dv, 12);
    expect(() => tsiolkovskyDeltaV(isp, 500, 600)).toThrow(RangeError);
    expect(() => solveKeplerEquation(1.0, 1.0)).toThrow(RangeError);
  });

  it("runs Joseph-form EKF cutting RMSE >50% with calibrated ensemble NEES", () => {
    const res = runOrbitEkfPacked({
      rangeSigmaKm: 25.0,
      bearingSigmaRad: 0.002,
      seed: 42,
    });
    expect(res.positionRmseKm).toBeLessThan(res.rawPositionRmseKm * 0.5);

    let sumMeanNees = 0;
    const seeds = 10;
    for (let s = 0; s < seeds; s++) {
      const r = runOrbitEkfPacked({
        rangeSigmaKm: 25.0,
        bearingSigmaRad: 0.002,
        seed: s,
      });
      sumMeanNees += r.meanNees;
    }
    const ensembleMean = sumMeanNees / seeds;
    expect(ensembleMean).toBeGreaterThan(2.0);
    expect(ensembleMean).toBeLessThan(7.0);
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
});

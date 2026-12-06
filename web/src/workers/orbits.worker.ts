import {
  EARTH,
  MARS,
  SUN,
  hohmannTransfer,
  orbitalPeriod,
  propellantMassFraction,
  propagateVerletPacked,
  runOrbitEkfPacked,
  simulateLaunchTrajectory,
  visVivaSpeed,
  type EkfPackedResult,
  type HohmannTransfer,
  type LaunchTrajectoryResult,
} from "../physics/orbits";

export type OrbitWorkerRequest =
  | {
      readonly kind: "hohmann";
      readonly requestId: number;
      readonly r1Km: number;
      readonly r2Km: number;
      readonly ispS: number;
      readonly steps: number;
    }
  | {
      readonly kind: "cannonball";
      readonly requestId: number;
      readonly altitudeKm: number;
      readonly launchSpeedKmS: number;
      readonly steps: number;
    }
  | {
      readonly kind: "ekf";
      readonly requestId: number;
      readonly rangeSigmaKm: number;
      readonly bearingSigmaRad: number;
      readonly eccentricity: number;
      readonly seed: number;
      readonly filterRScale?: number;
    };

export interface HohmannWorkerPayload {
  readonly kind: "hohmann";
  readonly requestId: number;
  readonly transfer: HohmannTransfer;
  readonly propellantFraction: number;
  readonly transferStates: Float64Array<ArrayBuffer>;
  readonly earthPeriodDays: number;
  readonly marsPeriodDays: number;
}

export interface CannonballWorkerPayload {
  readonly kind: "cannonball";
  readonly requestId: number;
  readonly trajectory: LaunchTrajectoryResult;
}

export interface EkfWorkerPayload {
  readonly kind: "ekf";
  readonly requestId: number;
  readonly ekf: EkfPackedResult;
}

export type OrbitWorkerResponse =
  | HohmannWorkerPayload
  | CannonballWorkerPayload
  | EkfWorkerPayload
  | {
      readonly kind: "error";
      readonly requestId: number;
      readonly message: string;
    };

self.onmessage = (event: MessageEvent<OrbitWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.kind === "hohmann") {
      const transfer = hohmannTransfer(req.r1Km, req.r2Km, SUN.muKm3S2);
      const propellantFraction = propellantMassFraction(transfer.totalDvKmS, req.ispS);
      const aTrans = 0.5 * (req.r1Km + req.r2Km);
      const vPeri = visVivaSpeed(req.r1Km, aTrans, SUN.muKm3S2);
      const dtS = transfer.transferTimeS / req.steps;
      const transferStates = propagateVerletPacked(
        { xKm: req.r1Km, yKm: 0, vxKmS: 0, vyKmS: vPeri },
        SUN.muKm3S2,
        dtS,
        req.steps,
        10,
      );

      const earthPeriodDays =
        orbitalPeriod(EARTH.semiMajorAxisKm ?? req.r1Km, SUN.muKm3S2) / 86400.0;
      const marsPeriodDays = orbitalPeriod(MARS.semiMajorAxisKm ?? req.r2Km, SUN.muKm3S2) / 86400.0;

      const msg: HohmannWorkerPayload = {
        kind: "hohmann",
        requestId: req.requestId,
        transfer,
        propellantFraction,
        transferStates,
        earthPeriodDays,
        marsPeriodDays,
      };
      self.postMessage(msg, [transferStates.buffer]);
      return;
    }

    if (req.kind === "cannonball") {
      const trajectory = simulateLaunchTrajectory(req.altitudeKm, req.launchSpeedKmS, req.steps);
      const msg: CannonballWorkerPayload = {
        kind: "cannonball",
        requestId: req.requestId,
        trajectory,
      };
      self.postMessage(msg, [trajectory.states.buffer]);
      return;
    }

    const ekf = runOrbitEkfPacked({
      rangeSigmaKm: req.rangeSigmaKm,
      bearingSigmaRad: req.bearingSigmaRad,
      eccentricity: req.eccentricity,
      seed: req.seed,
      filterRScale: req.filterRScale,
    });
    const msg: EkfWorkerPayload = {
      kind: "ekf",
      requestId: req.requestId,
      ekf,
    };
    self.postMessage(msg, [
      ekf.truthStates.buffer,
      ekf.rawXY.buffer,
      ekf.stationXY.buffer,
      ekf.hasMeasurement.buffer,
      ekf.estStates.buffer,
      ekf.covEllipses.buffer,
      ekf.nees.buffer,
    ]);
  } catch (err) {
    self.postMessage({
      kind: "error",
      requestId: req.requestId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};

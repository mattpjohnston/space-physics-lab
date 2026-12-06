export const G0_KM_S2 = 9.80665e-3;
export const EARTH_OMEGA_RAD_S = 7.292115e-5;
export const STATION_INIT_ANGLE_RAD = Math.PI / 2.0;
export const MIN_ELEVATION_SIN = Math.sin((5.0 * Math.PI) / 180.0);
export const DEFAULT_INIT_POS_SIGMA_KM = 25.0;
export const DEFAULT_INIT_VEL_SIGMA_KM_S = 0.05;

export interface CelestialBody {
  readonly name: string;
  readonly muKm3S2: number;
  readonly radiusKm: number;
  readonly semiMajorAxisKm?: number;
}

export const SUN: CelestialBody = {
  name: "Sun",
  muKm3S2: 1.32712440018e11,
  radiusKm: 695700.0,
};

export const EARTH: CelestialBody = {
  name: "Earth",
  muKm3S2: 398600.4418,
  radiusKm: 6378.137,
  semiMajorAxisKm: 149597870.7,
};

export const MARS: CelestialBody = {
  name: "Mars",
  muKm3S2: 42828.375214,
  radiusKm: 3396.2,
  semiMajorAxisKm: 227939200.0,
};

export const MOON: CelestialBody = {
  name: "Moon",
  muKm3S2: 4902.800066,
  // Equatorial radius matching Earth and Mars convention.
  radiusKm: 1738.1,
  semiMajorAxisKm: 384400.0,
};

export interface State2D {
  readonly xKm: number;
  readonly yKm: number;
  readonly vxKmS: number;
  readonly vyKmS: number;
}

export interface HohmannTransfer {
  readonly r1Km: number;
  readonly r2Km: number;
  readonly dv1KmS: number;
  readonly dv2KmS: number;
  readonly totalDvKmS: number;
  readonly transferTimeS: number;
  readonly transferTimeDays: number;
}

export interface TopocentricObservation {
  readonly tS: number;
  readonly stationXKm: number;
  readonly stationYKm: number;
  readonly visible: boolean;
  readonly rangeKm: number | null;
  readonly bearingRad: number | null;
}

export interface EkfPackedResult {
  readonly steps: number;
  readonly truthStates: Float64Array<ArrayBuffer>;
  readonly rawXY: Float64Array<ArrayBuffer>;
  readonly stationXY: Float64Array<ArrayBuffer>;
  readonly hasMeasurement: Uint8Array<ArrayBuffer>;
  readonly estStates: Float64Array<ArrayBuffer>;
  /** Packed [semiMajor3SigmaKm, semiMinor3SigmaKm, angleRad] (3-sigma Mahalanobis radii, chi2_2 = 9). */
  readonly covEllipses: Float64Array<ArrayBuffer>;
  readonly nees: Float64Array<ArrayBuffer>;
  readonly positionRmseKm: number;
  readonly velocityRmseKmS: number;
  readonly rawPositionRmseKm: number;
  readonly meanNees: number;
  readonly visibilityFraction: number;
}

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be finite and > 0, got ${value}`);
  }
}

function assertNonNegativeInt(value: number, name: string): void {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
  }
}

function wrapAngle(angleRad: number): number {
  return Math.atan2(Math.sin(angleRad), Math.cos(angleRad));
}

function accelAndGravityGradient(
  xKm: number,
  yKm: number,
  muKm3S2: number,
): { ax: number; ay: number; g00: number; g01: number; g11: number } {
  const r2 = xKm * xKm + yKm * yKm;
  if (!Number.isFinite(r2) || r2 <= 0) {
    throw new RangeError("Orbital radius cannot be zero or non-finite.");
  }
  const r = Math.sqrt(r2);
  const invR3 = -muKm3S2 / (r2 * r);
  const scale = muKm3S2 / (r2 * r2 * r);
  return {
    ax: invR3 * xKm,
    ay: invR3 * yKm,
    g00: scale * (3 * xKm * xKm - r2),
    g01: scale * 3 * xKm * yKm,
    g11: scale * (3 * yKm * yKm - r2),
  };
}

export function stationPositionKm(
  tS: number,
  stationRadiusKm = EARTH.radiusKm,
  initialAngleRad = STATION_INIT_ANGLE_RAD,
  omegaRadS = EARTH_OMEGA_RAD_S,
): [number, number] {
  const theta = initialAngleRad + omegaRadS * tS;
  return [stationRadiusKm * Math.cos(theta), stationRadiusKm * Math.sin(theta)];
}

export function isAboveHorizon(
  satXKm: number,
  satYKm: number,
  staXKm: number,
  staYKm: number,
  sinMinElevation = MIN_ELEVATION_SIN,
): boolean {
  const dx = satXKm - staXKm;
  const dy = satYKm - staYKm;
  const rho = Math.hypot(dx, dy);
  const rSta = Math.hypot(staXKm, staYKm);
  if (rho <= 0 || rSta <= 0) return false;
  return (dx * staXKm + dy * staYKm) / (rSta * rho) > sinMinElevation;
}

export function specificOrbitalEnergy(state: State2D, muKm3S2: number): number {
  assertPositive(muKm3S2, "muKm3S2");
  const rKm = Math.hypot(state.xKm, state.yKm);
  assertPositive(rKm, "radiusKm");
  const v2 = state.vxKmS * state.vxKmS + state.vyKmS * state.vyKmS;
  return 0.5 * v2 - muKm3S2 / rKm;
}

export function specificAngularMomentum(state: State2D): number {
  return state.xKm * state.vyKmS - state.yKm * state.vxKmS;
}

export function eccentricityMagnitude(state: State2D, muKm3S2: number): number {
  assertPositive(muKm3S2, "muKm3S2");
  const rKm = Math.hypot(state.xKm, state.yKm);
  assertPositive(rKm, "radiusKm");
  const v2 = state.vxKmS * state.vxKmS + state.vyKmS * state.vyKmS;
  const rv = state.xKm * state.vxKmS + state.yKm * state.vyKmS;
  const factor = v2 - muKm3S2 / rKm;
  const ex = (factor * state.xKm - rv * state.vxKmS) / muKm3S2;
  const ey = (factor * state.yKm - rv * state.vyKmS) / muKm3S2;
  return Math.hypot(ex, ey);
}

export function visVivaSpeed(rKm: number, aKm: number, muKm3S2: number): number {
  assertPositive(rKm, "rKm");
  assertPositive(aKm, "aKm");
  assertPositive(muKm3S2, "muKm3S2");
  const term = muKm3S2 * (2.0 / rKm - 1.0 / aKm);
  if (term < 0) {
    throw new RangeError(`Unphysical vis-viva argument for r=${rKm}, a=${aKm}`);
  }
  return Math.sqrt(term);
}

export function orbitalPeriod(aKm: number, muKm3S2: number): number {
  assertPositive(aKm, "aKm");
  assertPositive(muKm3S2, "muKm3S2");
  return 2.0 * Math.PI * Math.sqrt((aKm * aKm * aKm) / muKm3S2);
}

export function solveKeplerEquation(
  meanAnomalyRad: number,
  eccentricity: number,
  tol = 1e-12,
  maxIter = 50,
): number {
  if (!Number.isFinite(meanAnomalyRad)) {
    throw new RangeError(`meanAnomalyRad must be finite, got ${meanAnomalyRad}`);
  }
  if (!Number.isFinite(eccentricity) || eccentricity < 0 || eccentricity >= 1) {
    throw new RangeError(`eccentricity must satisfy 0 <= e < 1, got ${eccentricity}`);
  }
  assertPositive(tol, "tol");
  if (!Number.isFinite(maxIter) || !Number.isInteger(maxIter) || maxIter <= 0) {
    throw new RangeError(`maxIter must be a positive integer, got ${maxIter}`);
  }

  const twoPi = 2.0 * Math.PI;
  const turns = Math.floor((meanAnomalyRad + Math.PI) / twoPi);
  const mWrapped = meanAnomalyRad - turns * twoPi;
  if (mWrapped === 0) {
    return turns * twoPi;
  }

  let eAnom = eccentricity < 0.8 ? mWrapped : Math.sign(mWrapped || 1) * Math.PI;
  for (let i = 0; i < maxIter; i++) {
    const sinE = Math.sin(eAnom);
    const cosE = Math.cos(eAnom);
    const fVal = eAnom - eccentricity * sinE - mWrapped;
    const fpVal = 1.0 - eccentricity * cosE;
    const fppVal = eccentricity * sinE;
    const denom = 2.0 * fpVal * fpVal - fVal * fppVal;
    const step = denom !== 0 ? (2.0 * fVal * fpVal) / denom : fVal / fpVal;
    eAnom -= step;
    if (Math.abs(step) <= tol * (1.0 + Math.abs(eAnom))) {
      return turns * twoPi + eAnom;
    }
  }
  throw new Error(`Kepler solver failed to converge for e=${eccentricity}`);
}

export function propagateVerletPacked(
  initial: State2D,
  muKm3S2: number,
  dtS: number,
  steps: number,
  subStepsPerSample = 1,
): Float64Array<ArrayBuffer> {
  assertPositive(muKm3S2, "muKm3S2");
  assertPositive(dtS, "dtS");
  assertNonNegativeInt(steps, "steps");
  if (
    !Number.isFinite(subStepsPerSample) ||
    !Number.isInteger(subStepsPerSample) ||
    subStepsPerSample <= 0
  ) {
    throw new RangeError(`subStepsPerSample must be a positive integer, got ${subStepsPerSample}`);
  }

  const subDt = dtS / subStepsPerSample;
  const out = new Float64Array((steps + 1) * 4);
  let x = initial.xKm;
  let y = initial.yKm;
  let vx = initial.vxKmS;
  let vy = initial.vyKmS;

  let { ax, ay } = accelAndGravityGradient(x, y, muKm3S2);

  out[0] = x;
  out[1] = y;
  out[2] = vx;
  out[3] = vy;

  for (let i = 1; i <= steps; i++) {
    for (let s = 0; s < subStepsPerSample; s++) {
      const xNext = x + vx * subDt + 0.5 * ax * subDt * subDt;
      const yNext = y + vy * subDt + 0.5 * ay * subDt * subDt;
      const nxt = accelAndGravityGradient(xNext, yNext, muKm3S2);
      const vxNext = vx + 0.5 * (ax + nxt.ax) * subDt;
      const vyNext = vy + 0.5 * (ay + nxt.ay) * subDt;

      x = xNext;
      y = yNext;
      vx = vxNext;
      vy = vyNext;
      ax = nxt.ax;
      ay = nxt.ay;
    }

    const base = i * 4;
    out[base] = x;
    out[base + 1] = y;
    out[base + 2] = vx;
    out[base + 3] = vy;
  }

  return out;
}

function rk4VariationalStep(
  x: number,
  y: number,
  vx: number,
  vy: number,
  muKm3S2: number,
  dtS: number,
  phiOut: Float64Array,
): [number, number, number, number] {
  const k1 = accelAndGravityGradient(x, y, muKm3S2);
  // k1P = J(s1) * I -> columns 0..3
  // Row 0: [0,0,1,0], Row 1: [0,0,0,1], Row 2: [g00,g01,0,0], Row 3: [g01,g11,0,0]
  const k1p0 = 0,
    k1p1 = 0,
    k1p2 = 1,
    k1p3 = 0;
  const k1p4 = 0,
    k1p5 = 0,
    k1p6 = 0,
    k1p7 = 1;
  const k1p8 = k1.g00,
    k1p9 = k1.g01,
    k1p10 = 0,
    k1p11 = 0;
  const k1p12 = k1.g01,
    k1p13 = k1.g11,
    k1p14 = 0,
    k1p15 = 0;

  const hDt = 0.5 * dtS;
  const x2 = x + hDt * vx;
  const y2 = y + hDt * vy;
  const vx2 = vx + hDt * k1.ax;
  const vy2 = vy + hDt * k1.ay;
  const k2 = accelAndGravityGradient(x2, y2, muKm3S2);

  // Phi2 = I + hDt * k1P
  const p2_0 = 1 + hDt * k1p0,
    p2_1 = hDt * k1p1,
    p2_2 = hDt * k1p2,
    p2_3 = hDt * k1p3;
  const p2_4 = hDt * k1p4,
    p2_5 = 1 + hDt * k1p5,
    p2_6 = hDt * k1p6,
    p2_7 = hDt * k1p7;
  const p2_8 = hDt * k1p8,
    p2_9 = hDt * k1p9,
    p2_10 = 1 + hDt * k1p10,
    p2_11 = hDt * k1p11;
  const p2_12 = hDt * k1p12,
    p2_13 = hDt * k1p13,
    p2_14 = hDt * k1p14,
    p2_15 = 1 + hDt * k1p15;

  const k2p0 = p2_8,
    k2p1 = p2_9,
    k2p2 = p2_10,
    k2p3 = p2_11;
  const k2p4 = p2_12,
    k2p5 = p2_13,
    k2p6 = p2_14,
    k2p7 = p2_15;
  const k2p8 = k2.g00 * p2_0 + k2.g01 * p2_4;
  const k2p9 = k2.g00 * p2_1 + k2.g01 * p2_5;
  const k2p10 = k2.g00 * p2_2 + k2.g01 * p2_6;
  const k2p11 = k2.g00 * p2_3 + k2.g01 * p2_7;
  const k2p12 = k2.g01 * p2_0 + k2.g11 * p2_4;
  const k2p13 = k2.g01 * p2_1 + k2.g11 * p2_5;
  const k2p14 = k2.g01 * p2_2 + k2.g11 * p2_6;
  const k2p15 = k2.g01 * p2_3 + k2.g11 * p2_7;

  const x3 = x + hDt * vx2;
  const y3 = y + hDt * vy2;
  const vx3 = vx + hDt * k2.ax;
  const vy3 = vy + hDt * k2.ay;
  const k3 = accelAndGravityGradient(x3, y3, muKm3S2);

  const p3_0 = 1 + hDt * k2p0,
    p3_1 = hDt * k2p1,
    p3_2 = hDt * k2p2,
    p3_3 = hDt * k2p3;
  const p3_4 = hDt * k2p4,
    p3_5 = 1 + hDt * k2p5,
    p3_6 = hDt * k2p6,
    p3_7 = hDt * k2p7;
  const p3_8 = hDt * k2p8,
    p3_9 = hDt * k2p9,
    p3_10 = 1 + hDt * k2p10,
    p3_11 = hDt * k2p11;
  const p3_12 = hDt * k2p12,
    p3_13 = hDt * k2p13,
    p3_14 = hDt * k2p14,
    p3_15 = 1 + hDt * k2p15;

  const k3p0 = p3_8,
    k3p1 = p3_9,
    k3p2 = p3_10,
    k3p3 = p3_11;
  const k3p4 = p3_12,
    k3p5 = p3_13,
    k3p6 = p3_14,
    k3p7 = p3_15;
  const k3p8 = k3.g00 * p3_0 + k3.g01 * p3_4;
  const k3p9 = k3.g00 * p3_1 + k3.g01 * p3_5;
  const k3p10 = k3.g00 * p3_2 + k3.g01 * p3_6;
  const k3p11 = k3.g00 * p3_3 + k3.g01 * p3_7;
  const k3p12 = k3.g01 * p3_0 + k3.g11 * p3_4;
  const k3p13 = k3.g01 * p3_1 + k3.g11 * p3_5;
  const k3p14 = k3.g01 * p3_2 + k3.g11 * p3_6;
  const k3p15 = k3.g01 * p3_3 + k3.g11 * p3_7;

  const x4 = x + dtS * vx3;
  const y4 = y + dtS * vy3;
  const vx4 = vx + dtS * k3.ax;
  const vy4 = vy + dtS * k3.ay;
  const k4 = accelAndGravityGradient(x4, y4, muKm3S2);

  const p4_0 = 1 + dtS * k3p0,
    p4_1 = dtS * k3p1,
    p4_2 = dtS * k3p2,
    p4_3 = dtS * k3p3;
  const p4_4 = dtS * k3p4,
    p4_5 = 1 + dtS * k3p5,
    p4_6 = dtS * k3p6,
    p4_7 = dtS * k3p7;
  const p4_8 = dtS * k3p8,
    p4_9 = dtS * k3p9,
    p4_10 = 1 + dtS * k3p10,
    p4_11 = dtS * k3p11;
  const p4_12 = dtS * k3p12,
    p4_13 = dtS * k3p13,
    p4_14 = dtS * k3p14,
    p4_15 = 1 + dtS * k3p15;

  const k4p0 = p4_8,
    k4p1 = p4_9,
    k4p2 = p4_10,
    k4p3 = p4_11;
  const k4p4 = p4_12,
    k4p5 = p4_13,
    k4p6 = p4_14,
    k4p7 = p4_15;
  const k4p8 = k4.g00 * p4_0 + k4.g01 * p4_4;
  const k4p9 = k4.g00 * p4_1 + k4.g01 * p4_5;
  const k4p10 = k4.g00 * p4_2 + k4.g01 * p4_6;
  const k4p11 = k4.g00 * p4_3 + k4.g01 * p4_7;
  const k4p12 = k4.g01 * p4_0 + k4.g11 * p4_4;
  const k4p13 = k4.g01 * p4_1 + k4.g11 * p4_5;
  const k4p14 = k4.g01 * p4_2 + k4.g11 * p4_6;
  const k4p15 = k4.g01 * p4_3 + k4.g11 * p4_7;

  const f = dtS / 6.0;
  phiOut[0] = 1 + f * (k1p0 + 2 * k2p0 + 2 * k3p0 + k4p0);
  phiOut[1] = f * (k1p1 + 2 * k2p1 + 2 * k3p1 + k4p1);
  phiOut[2] = f * (k1p2 + 2 * k2p2 + 2 * k3p2 + k4p2);
  phiOut[3] = f * (k1p3 + 2 * k2p3 + 2 * k3p3 + k4p3);
  phiOut[4] = f * (k1p4 + 2 * k2p4 + 2 * k3p4 + k4p4);
  phiOut[5] = 1 + f * (k1p5 + 2 * k2p5 + 2 * k3p5 + k4p5);
  phiOut[6] = f * (k1p6 + 2 * k2p6 + 2 * k3p6 + k4p6);
  phiOut[7] = f * (k1p7 + 2 * k2p7 + 2 * k3p7 + k4p7);
  phiOut[8] = f * (k1p8 + 2 * k2p8 + 2 * k3p8 + k4p8);
  phiOut[9] = f * (k1p9 + 2 * k2p9 + 2 * k3p9 + k4p9);
  phiOut[10] = 1 + f * (k1p10 + 2 * k2p10 + 2 * k3p10 + k4p10);
  phiOut[11] = f * (k1p11 + 2 * k2p11 + 2 * k3p11 + k4p11);
  phiOut[12] = f * (k1p12 + 2 * k2p12 + 2 * k3p12 + k4p12);
  phiOut[13] = f * (k1p13 + 2 * k2p13 + 2 * k3p13 + k4p13);
  phiOut[14] = f * (k1p14 + 2 * k2p14 + 2 * k3p14 + k4p14);
  phiOut[15] = 1 + f * (k1p15 + 2 * k2p15 + 2 * k3p15 + k4p15);

  return [
    x + f * (vx + 2 * vx2 + 2 * vx3 + vx4),
    y + f * (vy + 2 * vy2 + 2 * vy3 + vy4),
    vx + f * (k1.ax + 2 * k2.ax + 2 * k3.ax + k4.ax),
    vy + f * (k1.ay + 2 * k2.ay + 2 * k3.ay + k4.ay),
  ];
}

export function propagateRk4Packed(
  initial: State2D,
  muKm3S2: number,
  dtS: number,
  steps: number,
): Float64Array<ArrayBuffer> {
  assertPositive(muKm3S2, "muKm3S2");
  assertPositive(dtS, "dtS");
  assertNonNegativeInt(steps, "steps");

  const out = new Float64Array((steps + 1) * 4);
  const scratchPhi = new Float64Array(16);
  let x = initial.xKm;
  let y = initial.yKm;
  let vx = initial.vxKmS;
  let vy = initial.vyKmS;

  out[0] = x;
  out[1] = y;
  out[2] = vx;
  out[3] = vy;

  for (let i = 1; i <= steps; i++) {
    [x, y, vx, vy] = rk4VariationalStep(x, y, vx, vy, muKm3S2, dtS, scratchPhi);
    const base = i * 4;
    out[base] = x;
    out[base + 1] = y;
    out[base + 2] = vx;
    out[base + 3] = vy;
  }

  return out;
}

export function hohmannTransfer(r1Km: number, r2Km: number, muKm3S2: number): HohmannTransfer {
  assertPositive(r1Km, "r1Km");
  assertPositive(r2Km, "r2Km");
  assertPositive(muKm3S2, "muKm3S2");

  const aTrans = 0.5 * (r1Km + r2Km);
  const v1Circ = Math.sqrt(muKm3S2 / r1Km);
  const v2Circ = Math.sqrt(muKm3S2 / r2Km);
  const v1Trans = visVivaSpeed(r1Km, aTrans, muKm3S2);
  const v2Trans = visVivaSpeed(r2Km, aTrans, muKm3S2);

  const dv1 = Math.abs(v1Trans - v1Circ);
  const dv2 = Math.abs(v2Circ - v2Trans);
  const tTransS = 0.5 * orbitalPeriod(aTrans, muKm3S2);
  return {
    r1Km,
    r2Km,
    dv1KmS: dv1,
    dv2KmS: dv2,
    totalDvKmS: dv1 + dv2,
    transferTimeS: tTransS,
    transferTimeDays: tTransS / 86400.0,
  };
}

export function tsiolkovskyDeltaV(ispS: number, m0Kg: number, mfKg: number): number {
  assertPositive(ispS, "ispS");
  assertPositive(m0Kg, "m0Kg");
  assertPositive(mfKg, "mfKg");
  if (mfKg > m0Kg) {
    throw new RangeError(`mfKg (${mfKg}) cannot exceed m0Kg (${m0Kg})`);
  }
  return ispS * G0_KM_S2 * Math.log(m0Kg / mfKg);
}

export function propellantMassFraction(deltaVKmS: number, ispS: number): number {
  if (!Number.isFinite(deltaVKmS) || deltaVKmS < 0) {
    throw new RangeError(`deltaVKmS must be finite and >= 0, got ${deltaVKmS}`);
  }
  assertPositive(ispS, "ispS");
  return 1.0 - Math.exp(-deltaVKmS / (ispS * G0_KM_S2));
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createGaussianSampler(seed: number): () => number {
  const rand = createMulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const val = spare;
      spare = null;
      return val;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = rand();
    v = rand();
    const mag = Math.sqrt(-2.0 * Math.log(u));
    const z0 = mag * Math.cos(2.0 * Math.PI * v);
    spare = mag * Math.sin(2.0 * Math.PI * v);
    return z0;
  };
}

function mat4Mul(a: Float64Array, b: Float64Array, out: Float64Array): void {
  for (let r = 0; r < 4; r++) {
    const r4 = r * 4;
    for (let c = 0; c < 4; c++) {
      out[r4 + c] =
        a[r4] * b[c] + a[r4 + 1] * b[4 + c] + a[r4 + 2] * b[8 + c] + a[r4 + 3] * b[12 + c];
    }
  }
}

function solve4x4(mat: Float64Array, rhs: Float64Array): Float64Array {
  const a = new Float64Array(mat);
  const b = new Float64Array(rhs);

  for (let col = 0; col < 4; col++) {
    let pivotRow = col;
    let best = Math.abs(a[col * 4 + col]);
    for (let row = col + 1; row < 4; row++) {
      const candidate = Math.abs(a[row * 4 + col]);
      if (candidate > best) {
        best = candidate;
        pivotRow = row;
      }
    }
    if (!Number.isFinite(best) || best <= 1e-18) {
      throw new RangeError("Covariance matrix is singular during NEES solve.");
    }
    if (pivotRow !== col) {
      for (let k = col; k < 4; k++) {
        const tmp = a[col * 4 + k];
        a[col * 4 + k] = a[pivotRow * 4 + k];
        a[pivotRow * 4 + k] = tmp;
      }
      const tmpB = b[col];
      b[col] = b[pivotRow];
      b[pivotRow] = tmpB;
    }

    const diag = a[col * 4 + col];
    for (let row = col + 1; row < 4; row++) {
      const factor = a[row * 4 + col] / diag;
      for (let k = col; k < 4; k++) {
        a[row * 4 + k] -= factor * a[col * 4 + k];
      }
      b[row] -= factor * b[col];
    }
  }

  const x = new Float64Array(4);
  for (let row = 3; row >= 0; row--) {
    let sum = b[row];
    for (let col = row + 1; col < 4; col++) {
      sum -= a[row * 4 + col] * x[col];
    }
    const diag = a[row * 4 + row];
    if (!Number.isFinite(diag) || Math.abs(diag) <= 1e-18) {
      throw new RangeError("Covariance matrix back-substitution encountered zero pivot.");
    }
    x[row] = sum / diag;
  }
  return x;
}

function cov2x2Ellipse3Sigma(p00: number, p01: number, p11: number): [number, number, number] {
  const trace = p00 + p11;
  const diff = p00 - p11;
  const disc = Math.sqrt(Math.max(0, diff * diff + 4 * p01 * p01));
  const lambda1 = Math.max(1e-12, 0.5 * (trace + disc));
  const lambda2 = Math.max(1e-12, 0.5 * (trace - disc));
  const angle = 0.5 * Math.atan2(2 * p01, diff);
  return [3.0 * Math.sqrt(lambda1), 3.0 * Math.sqrt(lambda2), angle];
}

export function runEkfFromObservations(params: {
  readonly initialState: State2D;
  readonly initialCov: Float64Array;
  readonly observations: readonly TopocentricObservation[];
  readonly dtS: number;
  readonly muKm3S2: number;
  readonly rangeSigmaKm: number;
  readonly bearingSigmaRad: number;
  readonly processAccelSigmaKmS2?: number;
  readonly filterRScale?: number;
  readonly truthStates?: Float64Array<ArrayBuffer>;
}): EkfPackedResult {
  const { initialState, initialCov, observations, dtS, muKm3S2, rangeSigmaKm, bearingSigmaRad } =
    params;
  const qSigma = params.processAccelSigmaKmS2 ?? 1e-7;
  const rScale = params.filterRScale ?? 1.0;

  assertPositive(dtS, "dtS");
  assertPositive(muKm3S2, "muKm3S2");
  assertPositive(rangeSigmaKm, "rangeSigmaKm");
  assertPositive(bearingSigmaRad, "bearingSigmaRad");
  assertPositive(rScale, "filterRScale");
  if (!Number.isFinite(qSigma) || qSigma < 0) {
    throw new RangeError(`processAccelSigmaKmS2 must be finite and >= 0, got ${qSigma}`);
  }
  if (observations.length === 0) {
    throw new RangeError("observations must not be empty.");
  }
  if (initialCov.length !== 16) {
    throw new RangeError(`initialCov must have length 16, got ${initialCov.length}`);
  }

  const n = observations.length;
  const truthStates = params.truthStates ?? new Float64Array(n * 4);
  const rawXY = new Float64Array(n * 2);
  const stationXY = new Float64Array(n * 2);
  const hasMeasurement = new Uint8Array(n);
  const estStates = new Float64Array(n * 4);
  const covEllipses = new Float64Array(n * 3);
  const nees = new Float64Array(n);

  let P = new Float64Array(initialCov);
  let ex = initialState.xKm;
  let ey = initialState.yKm;
  let evx = initialState.vxKmS;
  let evy = initialState.vyKmS;

  const qPos = 0.25 * dtS ** 4 * qSigma * qSigma;
  const qCross = 0.5 * dtS ** 3 * qSigma * qSigma;
  const qVel = dtS ** 2 * qSigma * qSigma;
  const R00 = rangeSigmaKm * rangeSigmaKm * rScale;
  const R11 = bearingSigmaRad * bearingSigmaRad * rScale;

  const recordObservation = (idx: number, obs: TopocentricObservation) => {
    stationXY[idx * 2] = obs.stationXKm;
    stationXY[idx * 2 + 1] = obs.stationYKm;
    if (obs.visible && obs.rangeKm !== null && obs.bearingRad !== null) {
      hasMeasurement[idx] = 1;
      rawXY[idx * 2] = obs.stationXKm + obs.rangeKm * Math.cos(obs.bearingRad);
      rawXY[idx * 2 + 1] = obs.stationYKm + obs.rangeKm * Math.sin(obs.bearingRad);
    } else {
      hasMeasurement[idx] = 0;
      rawXY[idx * 2] = NaN;
      rawXY[idx * 2 + 1] = NaN;
    }
  };

  recordObservation(0, observations[0]);
  estStates[0] = ex;
  estStates[1] = ey;
  estStates[2] = evx;
  estStates[3] = evy;
  const [e0a, e0b, e0ang] = cov2x2Ellipse3Sigma(P[0], P[1], P[5]);
  covEllipses[0] = e0a;
  covEllipses[1] = e0b;
  covEllipses[2] = e0ang;

  const errVec = new Float64Array(4);
  if (params.truthStates) {
    errVec[0] = ex - truthStates[0];
    errVec[1] = ey - truthStates[1];
    errVec[2] = evx - truthStates[2];
    errVec[3] = evy - truthStates[3];
    const sol0 = solve4x4(P, errVec);
    nees[0] = errVec[0] * sol0[0] + errVec[1] * sol0[1] + errVec[2] * sol0[2] + errVec[3] * sol0[3];
  }

  const Phi = new Float64Array(16);
  const Phit = new Float64Array(16);
  const PhiP = new Float64Array(16);
  const Ppred = new Float64Array(16);
  const IKH = new Float64Array(16);
  const IKHt = new Float64Array(16);
  const tmpMat = new Float64Array(16);
  const Pupd = new Float64Array(16);

  for (let i = 1; i < n; i++) {
    const [px, py, pvx, pvy] = rk4VariationalStep(ex, ey, evx, evy, muKm3S2, dtS, Phi);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        Phit[c * 4 + r] = Phi[r * 4 + c];
      }
    }
    mat4Mul(Phi, P, PhiP);
    mat4Mul(PhiP, Phit, Ppred);
    Ppred[0] += qPos;
    Ppred[5] += qPos;
    Ppred[2] += qCross;
    Ppred[8] += qCross;
    Ppred[7] += qCross;
    Ppred[13] += qCross;
    Ppred[10] += qVel;
    Ppred[15] += qVel;
    for (let r = 0; r < 4; r++) {
      for (let c = r; c < 4; c++) {
        const avg = 0.5 * (Ppred[r * 4 + c] + Ppred[c * 4 + r]);
        Ppred[r * 4 + c] = avg;
        Ppred[c * 4 + r] = avg;
      }
    }

    const obs = observations[i];
    recordObservation(i, obs);

    if (obs.visible && obs.rangeKm !== null && obs.bearingRad !== null) {
      const dx = px - obs.stationXKm;
      const dy = py - obs.stationYKm;
      const pr2 = dx * dx + dy * dy;
      if (pr2 <= 0) {
        throw new RangeError("Predicted state coincided with ground radar station.");
      }
      const pr = Math.sqrt(pr2);
      const h00 = dx / pr;
      const h01 = dy / pr;
      const h10 = -dy / pr2;
      const h11 = dx / pr2;

      const PHt00 = Ppred[0] * h00 + Ppred[1] * h01;
      const PHt01 = Ppred[0] * h10 + Ppred[1] * h11;
      const PHt10 = Ppred[4] * h00 + Ppred[5] * h01;
      const PHt11 = Ppred[4] * h10 + Ppred[5] * h11;
      const PHt20 = Ppred[8] * h00 + Ppred[9] * h01;
      const PHt21 = Ppred[8] * h10 + Ppred[9] * h11;
      const PHt30 = Ppred[12] * h00 + Ppred[13] * h01;
      const PHt31 = Ppred[12] * h10 + Ppred[13] * h11;

      const s00 = h00 * PHt00 + h01 * PHt10 + R00;
      const s01 = h00 * PHt01 + h01 * PHt11;
      const s10 = h10 * PHt00 + h11 * PHt10;
      const s11 = h10 * PHt01 + h11 * PHt11 + R11;
      const det = s00 * s11 - s01 * s10;
      if (!Number.isFinite(det) || Math.abs(det) <= 1e-24) {
        throw new RangeError("Innovation covariance matrix S is singular.");
      }
      const invDet = 1.0 / det;
      const si00 = s11 * invDet;
      const si01 = -s01 * invDet;
      const si10 = -s10 * invDet;
      const si11 = s00 * invDet;

      const K00 = PHt00 * si00 + PHt01 * si10;
      const K01 = PHt00 * si01 + PHt01 * si11;
      const K10 = PHt10 * si00 + PHt11 * si10;
      const K11 = PHt10 * si01 + PHt11 * si11;
      const K20 = PHt20 * si00 + PHt21 * si10;
      const K21 = PHt20 * si01 + PHt21 * si11;
      const K30 = PHt30 * si00 + PHt31 * si10;
      const K31 = PHt30 * si01 + PHt31 * si11;

      const innovR = obs.rangeKm - pr;
      const innovT = wrapAngle(obs.bearingRad - Math.atan2(dy, dx));

      ex = px + K00 * innovR + K01 * innovT;
      ey = py + K10 * innovR + K11 * innovT;
      evx = pvx + K20 * innovR + K21 * innovT;
      evy = pvy + K30 * innovR + K31 * innovT;

      IKH[0] = 1 - (K00 * h00 + K01 * h10);
      IKH[1] = -(K00 * h01 + K01 * h11);
      IKH[2] = 0;
      IKH[3] = 0;
      IKH[4] = -(K10 * h00 + K11 * h10);
      IKH[5] = 1 - (K10 * h01 + K11 * h11);
      IKH[6] = 0;
      IKH[7] = 0;
      IKH[8] = -(K20 * h00 + K21 * h10);
      IKH[9] = -(K20 * h01 + K21 * h11);
      IKH[10] = 1;
      IKH[11] = 0;
      IKH[12] = -(K30 * h00 + K31 * h10);
      IKH[13] = -(K30 * h01 + K31 * h11);
      IKH[14] = 0;
      IKH[15] = 1;

      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          IKHt[c * 4 + r] = IKH[r * 4 + c];
        }
      }

      mat4Mul(IKH, Ppred, tmpMat);
      mat4Mul(tmpMat, IKHt, Pupd);

      const kRows = [
        [K00, K01],
        [K10, K11],
        [K20, K21],
        [K30, K31],
      ];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          Pupd[r * 4 + c] += kRows[r][0] * R00 * kRows[c][0] + kRows[r][1] * R11 * kRows[c][1];
        }
      }
      for (let r = 0; r < 4; r++) {
        for (let c = r; c < 4; c++) {
          const avg = 0.5 * (Pupd[r * 4 + c] + Pupd[c * 4 + r]);
          P[r * 4 + c] = avg;
          P[c * 4 + r] = avg;
        }
      }
    } else {
      ex = px;
      ey = py;
      evx = pvx;
      evy = pvy;
      P.set(Ppred);
    }

    const base4 = i * 4;
    estStates[base4] = ex;
    estStates[base4 + 1] = ey;
    estStates[base4 + 2] = evx;
    estStates[base4 + 3] = evy;

    const [ea, eb, eang] = cov2x2Ellipse3Sigma(P[0], P[1], P[5]);
    const base3 = i * 3;
    covEllipses[base3] = ea;
    covEllipses[base3 + 1] = eb;
    covEllipses[base3 + 2] = eang;

    if (params.truthStates) {
      errVec[0] = ex - truthStates[base4];
      errVec[1] = ey - truthStates[base4 + 1];
      errVec[2] = evx - truthStates[base4 + 2];
      errVec[3] = evy - truthStates[base4 + 3];
      const sol = solve4x4(P, errVec);
      nees[i] = errVec[0] * sol[0] + errVec[1] * sol[1] + errVec[2] * sol[2] + errVec[3] * sol[3];
    }
  }

  let posSq = 0;
  let velSq = 0;
  let rawSq = 0;
  let rawCount = 0;
  let neesSum = 0;
  let visibleCount = 0;

  for (let i = 0; i < n; i++) {
    const b4 = i * 4;
    const b2 = i * 2;
    if (hasMeasurement[i] === 1) {
      visibleCount++;
    }
    if (params.truthStates) {
      const dx = estStates[b4] - truthStates[b4];
      const dy = estStates[b4 + 1] - truthStates[b4 + 1];
      const dvx = estStates[b4 + 2] - truthStates[b4 + 2];
      const dvy = estStates[b4 + 3] - truthStates[b4 + 3];
      posSq += dx * dx + dy * dy;
      velSq += dvx * dvx + dvy * dvy;
      neesSum += nees[i];
      if (hasMeasurement[i] === 1) {
        const rdx = rawXY[b2] - truthStates[b4];
        const rdy = rawXY[b2 + 1] - truthStates[b4 + 1];
        rawSq += rdx * rdx + rdy * rdy;
        rawCount++;
      }
    }
  }

  return {
    steps: n,
    truthStates,
    rawXY,
    stationXY,
    hasMeasurement,
    estStates,
    covEllipses,
    nees,
    positionRmseKm: params.truthStates ? Math.sqrt(posSq / n) : 0,
    velocityRmseKmS: params.truthStates ? Math.sqrt(velSq / n) : 0,
    rawPositionRmseKm: rawCount > 0 ? Math.sqrt(rawSq / rawCount) : 0,
    meanNees: params.truthStates ? neesSum / n : 0,
    visibilityFraction: visibleCount / n,
  };
}

export function runOrbitEkfPacked(params: {
  readonly aKm?: number;
  readonly eccentricity?: number;
  readonly dtS?: number;
  readonly orbits?: number;
  readonly rangeSigmaKm: number;
  readonly bearingSigmaRad: number;
  readonly processAccelSigmaKmS2?: number;
  readonly seed?: number;
  readonly filterRScale?: number;
}): EkfPackedResult {
  const aKm = params.aKm ?? 16000.0;
  const ecc = params.eccentricity ?? 0.25;
  const dtS = params.dtS ?? 20.0;
  const orbits = params.orbits ?? 1;
  const rangeSigmaKm = params.rangeSigmaKm;
  const bearingSigmaRad = params.bearingSigmaRad;
  const qSigma = params.processAccelSigmaKmS2 ?? 1e-7;
  const seed = params.seed ?? 42;
  const rScale = params.filterRScale ?? 1.0;

  assertPositive(aKm, "aKm");
  if (!Number.isFinite(ecc) || ecc < 0 || ecc >= 1) {
    throw new RangeError(`eccentricity must satisfy 0 <= e < 1, got ${ecc}`);
  }
  assertPositive(dtS, "dtS");
  assertPositive(orbits, "orbits");
  assertPositive(rangeSigmaKm, "rangeSigmaKm");
  assertPositive(bearingSigmaRad, "bearingSigmaRad");
  if (!Number.isFinite(qSigma) || qSigma < 0) {
    throw new RangeError(`processAccelSigmaKmS2 must be finite and >= 0, got ${qSigma}`);
  }
  assertPositive(rScale, "filterRScale");

  const rPerigee = aKm * (1.0 - ecc);
  if (rPerigee <= EARTH.radiusKm + 150.0) {
    throw new RangeError(
      `Perigee radius (${rPerigee.toFixed(1)} km) must stay above Earth atmosphere (${(EARTH.radiusKm + 150).toFixed(1)} km).`,
    );
  }

  const vPerigee = visVivaSpeed(rPerigee, aKm, EARTH.muKm3S2);
  const initial: State2D = { xKm: rPerigee, yKm: 0.0, vxKmS: 0.0, vyKmS: vPerigee };
  const periodS = orbitalPeriod(aKm, EARTH.muKm3S2);
  const steps = Math.floor((orbits * periodS) / dtS);
  const n = steps + 1;

  const truthStates = propagateRk4Packed(initial, EARTH.muKm3S2, dtS, steps);

  const gauss = createGaussianSampler(seed);
  const observations: TopocentricObservation[] = [];
  for (let i = 0; i < n; i++) {
    const tS = i * dtS;
    const [xs, ys] = stationPositionKm(tS);
    const tx = truthStates[i * 4];
    const ty = truthStates[i * 4 + 1];
    const visible = isAboveHorizon(tx, ty, xs, ys);
    if (!visible) {
      observations.push({
        tS,
        stationXKm: xs,
        stationYKm: ys,
        visible: false,
        rangeKm: null,
        bearingRad: null,
      });
      continue;
    }
    const dx = tx - xs;
    const dy = ty - ys;
    const rTrue = Math.hypot(dx, dy);
    const thTrue = Math.atan2(dy, dx);
    observations.push({
      tS,
      stationXKm: xs,
      stationYKm: ys,
      visible: true,
      rangeKm: Math.max(1e-6, rTrue + gauss() * rangeSigmaKm),
      bearingRad: wrapAngle(thTrue + gauss() * bearingSigmaRad),
    });
  }

  const initGauss = createGaussianSampler(seed + 997);
  const initialState: State2D = {
    xKm: truthStates[0] + initGauss() * DEFAULT_INIT_POS_SIGMA_KM,
    yKm: truthStates[1] + initGauss() * DEFAULT_INIT_POS_SIGMA_KM,
    vxKmS: truthStates[2] + initGauss() * DEFAULT_INIT_VEL_SIGMA_KM_S,
    vyKmS: truthStates[3] + initGauss() * DEFAULT_INIT_VEL_SIGMA_KM_S,
  };
  const initialCov = new Float64Array(16);
  initialCov[0] = DEFAULT_INIT_POS_SIGMA_KM ** 2;
  initialCov[5] = DEFAULT_INIT_POS_SIGMA_KM ** 2;
  initialCov[10] = DEFAULT_INIT_VEL_SIGMA_KM_S ** 2;
  initialCov[15] = DEFAULT_INIT_VEL_SIGMA_KM_S ** 2;

  return runEkfFromObservations({
    initialState,
    initialCov,
    observations,
    dtS,
    muKm3S2: EARTH.muKm3S2,
    rangeSigmaKm,
    bearingSigmaRad,
    processAccelSigmaKmS2: qSigma,
    filterRScale: rScale,
    truthStates,
  });
}

export interface LaunchTrajectoryResult {
  readonly states: Float64Array<ArrayBuffer>;
  readonly outcome: "suborbital" | "orbit" | "escape";
  readonly eccentricity: number;
  readonly specificEnergyKm2S2: number;
  readonly circularSpeedKmS: number;
  readonly escapeSpeedKmS: number;
  readonly apoapsisAltKm: number;
  readonly periapsisAltKm: number;
}

export function simulateLaunchTrajectory(
  altitudeKm: number,
  launchSpeedKmS: number,
  maxSteps = 260,
): LaunchTrajectoryResult {
  assertPositive(altitudeKm, "altitudeKm");
  assertPositive(launchSpeedKmS, "launchSpeedKmS");

  const r0 = EARTH.radiusKm + altitudeKm;
  const mu = EARTH.muKm3S2;
  const vCirc = Math.sqrt(mu / r0);
  const vEsc = Math.SQRT2 * vCirc;
  const eps = 0.5 * launchSpeedKmS * launchSpeedKmS - mu / r0;
  const hSpec = r0 * launchSpeedKmS;
  const ecc = Math.sqrt(Math.max(0.0, 1.0 + (2.0 * eps * hSpec * hSpec) / (mu * mu)));

  const outcome: LaunchTrajectoryResult["outcome"] =
    eps >= 0.0
      ? "escape"
      : (
            r0 * launchSpeedKmS < vCirc * r0
              ? r0 * (ecc >= 1.0 ? 1.0 : (1.0 - ecc) / (1.0 + ecc)) <= EARTH.radiusKm
              : false
          )
        ? "suborbital"
        : "orbit";

  let apoAlt = Infinity;
  let periAlt = Math.max(-EARTH.radiusKm, r0 - EARTH.radiusKm);
  if (eps < 0) {
    const aKm = -mu / (2.0 * eps);
    const rp = aKm * (1.0 - ecc);
    const ra = aKm * (1.0 + ecc);
    periAlt = rp - EARTH.radiusKm;
    apoAlt = ra - EARTH.radiusKm;
  }

  // Pick integration span covering 1 orbit (or 5500s on suborbital / escape arcs)
  const periodS = eps < -1e-6 && ecc < 0.85 ? orbitalPeriod(-mu / (2.0 * eps), mu) : 5400.0;
  const simSpanS = Math.min(28000.0, Math.max(2400.0, periodS));
  const dtS = simSpanS / maxSteps;
  const raw = propagateVerletPacked(
    { xKm: r0, yKm: 0.0, vxKmS: 0.0, vyKmS: launchSpeedKmS },
    mu,
    dtS,
    maxSteps,
    4,
  );

  // Stop trajectory on Earth surface impact so suborbital probes visibly strike the ground
  let validCount = maxSteps + 1;
  let hitSurface = false;
  for (let i = 1; i <= maxSteps; i++) {
    const r = Math.hypot(raw[i * 4], raw[i * 4 + 1]);
    if (r <= EARTH.radiusKm) {
      validCount = i + 1;
      hitSurface = true;
      break;
    }
  }
  const truncated = raw.slice(0, validCount * 4);
  const resolvedOutcome: LaunchTrajectoryResult["outcome"] = hitSurface ? "suborbital" : outcome;

  return {
    states: truncated,
    outcome: resolvedOutcome,
    eccentricity: ecc,
    specificEnergyKm2S2: eps,
    circularSpeedKmS: vCirc,
    escapeSpeedKmS: vEsc,
    apoapsisAltKm: apoAlt,
    periapsisAltKm: periAlt,
  };
}

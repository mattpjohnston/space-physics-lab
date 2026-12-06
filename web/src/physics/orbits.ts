export const G0_KM_S2 = 9.80665e-3;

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
  radiusKm: 1737.4,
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

export interface EkfPackedResult {
  readonly steps: number;
  readonly truthStates: Float64Array<ArrayBuffer>;
  readonly rawXY: Float64Array<ArrayBuffer>;
  readonly estStates: Float64Array<ArrayBuffer>;
  /** Packed [semiMajor3SigmaKm, semiMinor3SigmaKm, angleRad] per step. */
  readonly covEllipses: Float64Array<ArrayBuffer>;
  readonly nees: Float64Array<ArrayBuffer>;
  readonly positionRmseKm: number;
  readonly velocityRmseKmS: number;
  readonly rawPositionRmseKm: number;
  readonly meanNees: number;
}

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be finite and > 0, got ${value}`);
  }
}

function wrapAngle(angleRad: number): number {
  return Math.atan2(Math.sin(angleRad), Math.cos(angleRad));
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
  if (eccentricity < 0 || eccentricity >= 1) {
    throw new RangeError(`eccentricity must satisfy 0 <= e < 1, got ${eccentricity}`);
  }
  assertPositive(tol, "tol");

  const twoPi = 2.0 * Math.PI;
  const turns = Math.floor(meanAnomalyRad / twoPi);
  const mWrapped = meanAnomalyRad - turns * twoPi;
  if (mWrapped === 0) {
    return turns * twoPi;
  }

  let eAnom = eccentricity < 0.8 ? mWrapped : Math.PI;
  for (let i = 0; i < maxIter; i++) {
    const fVal = eAnom - eccentricity * Math.sin(eAnom) - mWrapped;
    if (Math.abs(fVal) <= tol) {
      return turns * twoPi + eAnom;
    }
    const fpVal = 1.0 - eccentricity * Math.cos(eAnom);
    const step = fVal / fpVal;
    eAnom -= step;
    if (Math.abs(step) <= tol) {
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
): Float64Array<ArrayBuffer> {
  assertPositive(muKm3S2, "muKm3S2");
  assertPositive(dtS, "dtS");
  if (steps < 0) {
    throw new RangeError(`steps must be >= 0, got ${steps}`);
  }

  const out = new Float64Array((steps + 1) * 4);
  let x = initial.xKm;
  let y = initial.yKm;
  let vx = initial.vxKmS;
  let vy = initial.vyKmS;

  let r2 = x * x + y * y;
  let invR3 = -muKm3S2 / (r2 * Math.sqrt(r2));
  let ax = invR3 * x;
  let ay = invR3 * y;

  out[0] = x;
  out[1] = y;
  out[2] = vx;
  out[3] = vy;

  for (let i = 1; i <= steps; i++) {
    const xNext = x + vx * dtS + 0.5 * ax * dtS * dtS;
    const yNext = y + vy * dtS + 0.5 * ay * dtS * dtS;
    r2 = xNext * xNext + yNext * yNext;
    invR3 = -muKm3S2 / (r2 * Math.sqrt(r2));
    const axNext = invR3 * xNext;
    const ayNext = invR3 * yNext;
    const vxNext = vx + 0.5 * (ax + axNext) * dtS;
    const vyNext = vy + 0.5 * (ay + ayNext) * dtS;

    x = xNext;
    y = yNext;
    vx = vxNext;
    vy = vyNext;
    ax = axNext;
    ay = ayNext;

    const base = i * 4;
    out[base] = x;
    out[base + 1] = y;
    out[base + 2] = vx;
    out[base + 3] = vy;
  }

  return out;
}

function rk4StepValues(
  x: number,
  y: number,
  vx: number,
  vy: number,
  muKm3S2: number,
  dtS: number,
): [number, number, number, number] {
  const accel = (px: number, py: number): [number, number] => {
    const r2 = px * px + py * py;
    const invR3 = -muKm3S2 / (r2 * Math.sqrt(r2));
    return [invR3 * px, invR3 * py];
  };

  const [ax1, ay1] = accel(x, y);
  const k1x = vx;
  const k1y = vy;

  const x2 = x + 0.5 * dtS * k1x;
  const y2 = y + 0.5 * dtS * k1y;
  const vx2 = vx + 0.5 * dtS * ax1;
  const vy2 = vy + 0.5 * dtS * ay1;
  const [ax2, ay2] = accel(x2, y2);

  const x3 = x + 0.5 * dtS * vx2;
  const y3 = y + 0.5 * dtS * vy2;
  const vx3 = vx + 0.5 * dtS * ax2;
  const vy3 = vy + 0.5 * dtS * ay2;
  const [ax3, ay3] = accel(x3, y3);

  const x4 = x + dtS * vx3;
  const y4 = y + dtS * vy3;
  const vx4 = vx + dtS * ax3;
  const vy4 = vy + dtS * ay3;
  const [ax4, ay4] = accel(x4, y4);

  const factor = dtS / 6.0;
  return [
    x + factor * (k1x + 2 * vx2 + 2 * vx3 + vx4),
    y + factor * (k1y + 2 * vy2 + 2 * vy3 + vy4),
    vx + factor * (ax1 + 2 * ax2 + 2 * ax3 + ax4),
    vy + factor * (ay1 + 2 * ay2 + 2 * ay3 + ay4),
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
  if (steps < 0) {
    throw new RangeError(`steps must be >= 0, got ${steps}`);
  }

  const out = new Float64Array((steps + 1) * 4);
  let x = initial.xKm;
  let y = initial.yKm;
  let vx = initial.vxKmS;
  let vy = initial.vyKmS;

  out[0] = x;
  out[1] = y;
  out[2] = vx;
  out[3] = vy;

  for (let i = 1; i <= steps; i++) {
    [x, y, vx, vy] = rk4StepValues(x, y, vx, vy, muKm3S2, dtS);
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
  // Gaussian elimination with partial pivoting for 4x4 SPD covariance NEES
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
    x[row] = sum / a[row * 4 + row];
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

export function runOrbitEkfPacked(params: {
  readonly aKm?: number;
  readonly eccentricity?: number;
  readonly dtS?: number;
  readonly rangeSigmaKm: number;
  readonly bearingSigmaRad: number;
  readonly processAccelSigmaKmS2?: number;
  readonly seed?: number;
  /** Multiplier on filter sensor covariance R to model overconfident/underconfident EKF tuning. */
  readonly filterRScale?: number;
}): EkfPackedResult {
  const aKm = params.aKm ?? 10000.0;
  const ecc = params.eccentricity ?? 0.25;
  const dtS = params.dtS ?? 20.0;
  const rangeSigmaKm = params.rangeSigmaKm;
  const bearingSigmaRad = params.bearingSigmaRad;
  const qSigma = params.processAccelSigmaKmS2 ?? 1e-7;
  const seed = params.seed ?? 42;
  const rScale = params.filterRScale ?? 1.0;

  assertPositive(rangeSigmaKm, "rangeSigmaKm");
  assertPositive(bearingSigmaRad, "bearingSigmaRad");
  assertPositive(dtS, "dtS");
  assertPositive(rScale, "filterRScale");

  const rPerigee = aKm * (1.0 - ecc);
  const vPerigee = visVivaSpeed(rPerigee, aKm, EARTH.muKm3S2);
  const initial: State2D = { xKm: rPerigee, yKm: 0.0, vxKmS: 0.0, vyKmS: vPerigee };
  const periodS = orbitalPeriod(aKm, EARTH.muKm3S2);
  const steps = Math.floor(periodS / dtS);
  const n = steps + 1;

  const truthStates = propagateRk4Packed(initial, EARTH.muKm3S2, dtS, steps);
  const rawXY = new Float64Array(n * 2);
  const estStates = new Float64Array(n * 4);
  const covEllipses = new Float64Array(n * 3);
  const nees = new Float64Array(n);

  const gauss = createGaussianSampler(seed);
  const measRange = new Float64Array(n);
  const measBearing = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const tx = truthStates[i * 4];
    const ty = truthStates[i * 4 + 1];
    const rTrue = Math.hypot(tx, ty);
    const thTrue = Math.atan2(ty, tx);
    const nr = Math.max(1e-6, rTrue + gauss() * rangeSigmaKm);
    const nth = wrapAngle(thTrue + gauss() * bearingSigmaRad);
    measRange[i] = nr;
    measBearing[i] = nth;
    rawXY[i * 2] = nr * Math.cos(nth);
    rawXY[i * 2 + 1] = nr * Math.sin(nth);
  }

  let ex = rawXY[0];
  let ey = rawXY[1];
  let evx = truthStates[2] + 0.02;
  let evy = truthStates[3] - 0.02;

  const c0 = Math.cos(measBearing[0]);
  const s0 = Math.sin(measBearing[0]);
  const r2Sig = rangeSigmaKm * rangeSigmaKm;
  const c2Sig = (measRange[0] * bearingSigmaRad) ** 2;
  const velPriorVar = 0.05 * 0.05;

  let P = new Float64Array(16);
  P[0] = c0 * c0 * r2Sig + s0 * s0 * c2Sig;
  P[1] = c0 * s0 * (r2Sig - c2Sig);
  P[4] = P[1];
  P[5] = s0 * s0 * r2Sig + c0 * c0 * c2Sig;
  P[10] = velPriorVar;
  P[15] = velPriorVar;

  const qPos = 0.25 * dtS ** 4 * qSigma * qSigma;
  const qCross = 0.5 * dtS ** 3 * qSigma * qSigma;
  const qVel = dtS ** 2 * qSigma * qSigma;

  const R00 = r2Sig * rScale;
  const R11 = bearingSigmaRad * bearingSigmaRad * rScale;

  estStates[0] = ex;
  estStates[1] = ey;
  estStates[2] = evx;
  estStates[3] = evy;
  const [e0a, e0b, e0ang] = cov2x2Ellipse3Sigma(P[0], P[1], P[5]);
  covEllipses[0] = e0a;
  covEllipses[1] = e0b;
  covEllipses[2] = e0ang;

  const errVec = new Float64Array(4);
  errVec[0] = ex - truthStates[0];
  errVec[1] = ey - truthStates[1];
  errVec[2] = evx - truthStates[2];
  errVec[3] = evy - truthStates[3];
  const sol0 = solve4x4(P, errVec);
  nees[0] = errVec[0] * sol0[0] + errVec[1] * sol0[1] + errVec[2] * sol0[2] + errVec[3] * sol0[3];

  const F = new Float64Array(16);
  const Ft = new Float64Array(16);
  const FP = new Float64Array(16);
  const Ppred = new Float64Array(16);
  const IKH = new Float64Array(16);
  const IKHt = new Float64Array(16);
  const tmpMat = new Float64Array(16);
  const Pupd = new Float64Array(16);

  for (let i = 1; i < n; i++) {
    // State transition Jacobian F = I + dt*J + 0.5*dt^2*J^2
    const r2 = ex * ex + ey * ey;
    const r5 = r2 * r2 * Math.sqrt(r2);
    const scale = EARTH.muKm3S2 / r5;
    const g00 = scale * (3 * ex * ex - r2);
    const g01 = scale * (3 * ex * ey);
    const g11 = scale * (3 * ey * ey - r2);
    const halfDt2 = 0.5 * dtS * dtS;

    F.fill(0);
    F[0] = 1 + halfDt2 * g00;
    F[1] = halfDt2 * g01;
    F[2] = dtS;
    F[4] = halfDt2 * g01;
    F[5] = 1 + halfDt2 * g11;
    F[7] = dtS;
    F[8] = dtS * g00;
    F[9] = dtS * g01;
    F[10] = 1 + halfDt2 * g00;
    F[11] = halfDt2 * g01;
    F[12] = dtS * g01;
    F[13] = dtS * g11;
    F[14] = halfDt2 * g01;
    F[15] = 1 + halfDt2 * g11;

    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        Ft[c * 4 + r] = F[r * 4 + c];
      }
    }

    const [px, py, pvx, pvy] = rk4StepValues(ex, ey, evx, evy, EARTH.muKm3S2, dtS);
    mat4Mul(F, P, FP);
    mat4Mul(FP, Ft, Ppred);
    Ppred[0] += qPos;
    Ppred[5] += qPos;
    Ppred[2] += qCross;
    Ppred[8] += qCross;
    Ppred[7] += qCross;
    Ppred[13] += qCross;
    Ppred[10] += qVel;
    Ppred[15] += qVel;

    // Measurement Jacobian H (2x4)
    const pr2 = px * px + py * py;
    const pr = Math.sqrt(pr2);
    const h00 = px / pr;
    const h01 = py / pr;
    const h10 = -py / pr2;
    const h11 = px / pr2;

    // Ppred * H^T (4x2)
    const PHt00 = Ppred[0] * h00 + Ppred[1] * h01;
    const PHt01 = Ppred[0] * h10 + Ppred[1] * h11;
    const PHt10 = Ppred[4] * h00 + Ppred[5] * h01;
    const PHt11 = Ppred[4] * h10 + Ppred[5] * h11;
    const PHt20 = Ppred[8] * h00 + Ppred[9] * h01;
    const PHt21 = Ppred[8] * h10 + Ppred[9] * h11;
    const PHt30 = Ppred[12] * h00 + Ppred[13] * h01;
    const PHt31 = Ppred[12] * h10 + Ppred[13] * h11;

    // S = H * Ppred * H^T + R (2x2)
    const s00 = h00 * PHt00 + h01 * PHt10 + R00;
    const s01 = h00 * PHt01 + h01 * PHt11;
    const s10 = h10 * PHt00 + h11 * PHt10;
    const s11 = h10 * PHt01 + h11 * PHt11 + R11;
    const invDet = 1.0 / (s00 * s11 - s01 * s10);
    const si00 = s11 * invDet;
    const si01 = -s01 * invDet;
    const si10 = -s10 * invDet;
    const si11 = s00 * invDet;

    // K = PHt * S^-1 (4x2)
    const K00 = PHt00 * si00 + PHt01 * si10;
    const K01 = PHt00 * si01 + PHt01 * si11;
    const K10 = PHt10 * si00 + PHt11 * si10;
    const K11 = PHt10 * si01 + PHt11 * si11;
    const K20 = PHt20 * si00 + PHt21 * si10;
    const K21 = PHt20 * si01 + PHt21 * si11;
    const K30 = PHt30 * si00 + PHt31 * si10;
    const K31 = PHt30 * si01 + PHt31 * si11;

    const innovR = measRange[i] - pr;
    const innovT = wrapAngle(measBearing[i] - Math.atan2(py, px));

    ex = px + K00 * innovR + K01 * innovT;
    ey = py + K10 * innovR + K11 * innovT;
    evx = pvx + K20 * innovR + K21 * innovT;
    evy = pvy + K30 * innovR + K31 * innovT;

    // Joseph form: (I - KH) * Ppred * (I - KH)^T + K * R * K^T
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

    errVec[0] = ex - truthStates[base4];
    errVec[1] = ey - truthStates[base4 + 1];
    errVec[2] = evx - truthStates[base4 + 2];
    errVec[3] = evy - truthStates[base4 + 3];
    const sol = solve4x4(P, errVec);
    nees[i] = errVec[0] * sol[0] + errVec[1] * sol[1] + errVec[2] * sol[2] + errVec[3] * sol[3];
  }

  let posSq = 0;
  let velSq = 0;
  let rawSq = 0;
  let neesSum = 0;
  for (let i = 0; i < n; i++) {
    const b4 = i * 4;
    const b2 = i * 2;
    const dx = estStates[b4] - truthStates[b4];
    const dy = estStates[b4 + 1] - truthStates[b4 + 1];
    const dvx = estStates[b4 + 2] - truthStates[b4 + 2];
    const dvy = estStates[b4 + 3] - truthStates[b4 + 3];
    const rdx = rawXY[b2] - truthStates[b4];
    const rdy = rawXY[b2 + 1] - truthStates[b4 + 1];
    posSq += dx * dx + dy * dy;
    velSq += dvx * dvx + dvy * dvy;
    rawSq += rdx * rdx + rdy * rdy;
    neesSum += nees[i];
  }

  return {
    steps: n,
    truthStates,
    rawXY,
    estStates,
    covEllipses,
    nees,
    positionRmseKm: Math.sqrt(posSq / n),
    velocityRmseKmS: Math.sqrt(velSq / n),
    rawPositionRmseKm: Math.sqrt(rawSq / n),
    meanNees: neesSum / n,
  };
}

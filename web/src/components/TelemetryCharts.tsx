import { propellantMassFraction } from "../physics/orbits";

interface RocketCurveProps {
  readonly deltaVKmS: number;
  readonly ispS: number;
}

export function TsiolkovskyChart({ deltaVKmS, ispS }: RocketCurveProps) {
  const width = 340;
  const height = 148;
  const padL = 34;
  const padR = 12;
  const padT = 12;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxDv = 12.0;

  const points: string[] = [];
  for (let i = 0; i <= 48; i++) {
    const dv = (i / 48) * maxDv;
    const frac = propellantMassFraction(dv, ispS);
    const x = padL + (dv / maxDv) * plotW;
    const y = padT + (1 - frac) * plotH;
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  const clampedDv = Math.min(maxDv, Math.max(0, deltaVKmS));
  const curFrac = propellantMassFraction(clampedDv, ispS);
  const cx = padL + (clampedDv / maxDv) * plotW;
  const cy = padT + (1 - curFrac) * plotH;

  return (
    <div className="chart-card">
      <h3 className="chart-title">
        Tsiolkovsky Propellant Mass Fraction (Isp {ispS.toFixed(0)} s)
      </h3>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        role="img"
        aria-label="Propellant mass fraction versus delta-v"
      >
        <line
          x1={padL}
          y1={padT + plotH}
          x2={padL + plotW}
          y2={padT + plotH}
          stroke="var(--hairline-strong)"
        />
        <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--hairline-strong)" />
        <polyline
          fill="none"
          stroke="var(--accent-gold)"
          strokeWidth="2"
          points={points.join(" ")}
        />
        <line
          x1={cx}
          y1={padT}
          x2={cx}
          y2={padT + plotH}
          stroke="var(--accent-cyan)"
          strokeDasharray="3 3"
        />
        <circle cx={cx} cy={cy} r="4.5" fill="var(--accent-cyan)" />
        <text x={padL} y={height - 6} fill="var(--ink-muted)" fontSize="10" fontFamily="monospace">
          0 km/s
        </text>
        <text
          x={padL + plotW - 46}
          y={height - 6}
          fill="var(--ink-muted)"
          fontSize="10"
          fontFamily="monospace"
        >
          12 km/s
        </text>
        <text x="4" y={padT + 8} fill="var(--ink-muted)" fontSize="10" fontFamily="monospace">
          1.0
        </text>
        <text
          x={padL + plotW - 68}
          y={padT + plotH - 8}
          fill="var(--ink-primary)"
          fontSize="10.5"
          fontFamily="monospace"
        >
          {(curFrac * 100).toFixed(1)}% fuel
        </text>
      </svg>
    </div>
  );
}

interface EkfNeesChartProps {
  readonly nees?: Float64Array;
  readonly meanNees: number;
}

export function EkfNeesChart({ nees, meanNees }: EkfNeesChartProps) {
  const width = 340;
  const height = 136;
  const padL = 32;
  const padR = 12;
  const padT = 12;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  let observedPeak = 8.0;
  if (nees && nees.length > 0) {
    for (let i = 0; i < nees.length; i++) {
      if (Number.isFinite(nees[i]) && nees[i] > observedPeak) {
        observedPeak = nees[i];
      }
    }
  }
  const maxNees = Math.max(14.0, Math.ceil(observedPeak * 1.15));

  const points: string[] = [];
  if (nees && nees.length > 1) {
    const stride = Math.max(1, Math.floor(nees.length / 90));
    for (let i = 0; i < nees.length; i += stride) {
      const val = Math.min(maxNees, Math.max(0, nees[i]));
      const x = padL + (i / (nees.length - 1)) * plotW;
      const y = padT + (1 - val / maxNees) * plotH;
      points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
  }

  const targetY = padT + (1 - 4.0 / maxNees) * plotH;

  return (
    <div className="chart-card">
      <h3 className="chart-title">
        Filter calibration (NEES mean {meanNees.toFixed(2)} vs 4.0 target, peak{" "}
        {observedPeak.toFixed(1)})
      </h3>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        role="img"
        aria-label="Normalized Estimation Error Squared trace over orbital period"
      >
        <line
          x1={padL}
          y1={padT + plotH}
          x2={padL + plotW}
          y2={padT + plotH}
          stroke="var(--hairline-strong)"
        />
        <line
          x1={padL}
          y1={targetY}
          x2={padL + plotW}
          y2={targetY}
          stroke="var(--accent-emerald)"
          strokeDasharray="4 3"
        />
        {points.length > 1 ? (
          <polyline
            fill="none"
            stroke="var(--accent-cyan)"
            strokeWidth="1.6"
            points={points.join(" ")}
          />
        ) : null}
        <text
          x="4"
          y={targetY + 3}
          fill="var(--accent-emerald)"
          fontSize="10"
          fontFamily="monospace"
        >
          4.0
        </text>
        <text x={padL} y={height - 5} fill="var(--ink-muted)" fontSize="10" fontFamily="monospace">
          Perigee
        </text>
        <text
          x={padL + plotW - 50}
          y={height - 5}
          fill="var(--ink-muted)"
          fontSize="10"
          fontFamily="monospace"
        >
          1 Orbit
        </text>
      </svg>
    </div>
  );
}

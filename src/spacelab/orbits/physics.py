"""Two-body orbital mechanics, symplectic integration, Hohmann transfers, and rocket equation."""

import math
from dataclasses import dataclass

G0_KM_S2 = 9.80665e-3


@dataclass(frozen=True)
class CelestialBody:
    """Canonical NASA/JPL Solar System Dynamics body constants."""

    name: str
    mu_km3_s2: float
    radius_km: float
    semi_major_axis_km: float | None = None


SUN = CelestialBody(name="Sun", mu_km3_s2=1.32712440018e11, radius_km=695700.0)
EARTH = CelestialBody(
    name="Earth",
    mu_km3_s2=398600.4418,
    radius_km=6378.137,
    semi_major_axis_km=149597870.7,
)
MARS = CelestialBody(
    name="Mars",
    mu_km3_s2=42828.375214,
    radius_km=3396.2,
    semi_major_axis_km=227939200.0,
)
MOON = CelestialBody(
    name="Moon",
    mu_km3_s2=4902.800066,
    radius_km=1738.1,  # Equatorial radius matching Earth and Mars convention.
    semi_major_axis_km=384400.0,
)


@dataclass(frozen=True)
class State2D:
    """Planar spacecraft state in km and km/s."""

    x_km: float
    y_km: float
    vx_km_s: float
    vy_km_s: float

    @property
    def radius_km(self) -> float:
        """Radial distance from the central body."""
        return math.hypot(self.x_km, self.y_km)

    @property
    def speed_km_s(self) -> float:
        """Orbital speed magnitude."""
        return math.hypot(self.vx_km_s, self.vy_km_s)


@dataclass(frozen=True)
class HohmannTransfer:
    """Coplanar two-impulse circular-to-circular Hohmann transfer metrics."""

    r1_km: float
    r2_km: float
    dv1_km_s: float
    dv2_km_s: float
    total_dv_km_s: float
    transfer_time_s: float
    transfer_time_days: float


def _validate_positive(value: float, name: str) -> None:
    if not math.isfinite(value) or value <= 0.0:
        msg = f"{name} must be finite and > 0, got {value}"
        raise ValueError(msg)


def _accel_2d(x_km: float, y_km: float, mu_km3_s2: float) -> tuple[float, float]:
    r2 = x_km * x_km + y_km * y_km
    if r2 <= 0.0:
        msg = "Orbital radius cannot be zero."
        raise ValueError(msg)
    inv_r3 = -mu_km3_s2 / (r2 * math.sqrt(r2))
    return inv_r3 * x_km, inv_r3 * y_km


def specific_orbital_energy(state: State2D, mu_km3_s2: float) -> float:
    """Specific mechanical energy v^2/2 - mu/r in km^2/s^2."""
    _validate_positive(mu_km3_s2, "mu_km3_s2")
    r_km = state.radius_km
    _validate_positive(r_km, "radius_km")
    v2 = state.vx_km_s * state.vx_km_s + state.vy_km_s * state.vy_km_s
    return 0.5 * v2 - mu_km3_s2 / r_km


def specific_angular_momentum(state: State2D) -> float:
    """Out-of-plane scalar specific angular momentum (x*vy - y*vx) in km^2/s."""
    return state.x_km * state.vy_km_s - state.y_km * state.vx_km_s


def eccentricity_magnitude(state: State2D, mu_km3_s2: float) -> float:
    """Orbital eccentricity scalar derived from the eccentricity vector."""
    _validate_positive(mu_km3_s2, "mu_km3_s2")
    r_km = state.radius_km
    _validate_positive(r_km, "radius_km")
    v2 = state.vx_km_s * state.vx_km_s + state.vy_km_s * state.vy_km_s
    rv = state.x_km * state.vx_km_s + state.y_km * state.vy_km_s
    factor = v2 - mu_km3_s2 / r_km
    ex = (factor * state.x_km - rv * state.vx_km_s) / mu_km3_s2
    ey = (factor * state.y_km - rv * state.vy_km_s) / mu_km3_s2
    return math.hypot(ex, ey)


def vis_viva_speed(r_km: float, a_km: float, mu_km3_s2: float) -> float:
    """Orbital speed from vis-viva equation sqrt(mu * (2/r - 1/a)) in km/s."""
    _validate_positive(r_km, "r_km")
    _validate_positive(a_km, "a_km")
    _validate_positive(mu_km3_s2, "mu_km3_s2")
    term = mu_km3_s2 * (2.0 / r_km - 1.0 / a_km)
    if term < 0.0:
        msg = f"Unphysical vis-viva argument (2/r - 1/a < 0) for r={r_km}, a={a_km}"
        raise ValueError(msg)
    return math.sqrt(term)


def orbital_period(a_km: float, mu_km3_s2: float) -> float:
    """Keplerian orbital period 2*pi*sqrt(a^3/mu) in seconds."""
    _validate_positive(a_km, "a_km")
    _validate_positive(mu_km3_s2, "mu_km3_s2")
    return 2.0 * math.pi * math.sqrt((a_km**3) / mu_km3_s2)


def solve_kepler_equation(
    mean_anomaly_rad: float,
    eccentricity: float,
    tol: float = 1e-12,
    max_iter: int = 50,
) -> float:
    """Solve M = E - e*sin(E) for elliptical orbits (0 <= e < 1) via Halley's method."""
    if not math.isfinite(mean_anomaly_rad):
        msg = f"mean_anomaly_rad must be finite, got {mean_anomaly_rad}"
        raise ValueError(msg)
    if not math.isfinite(eccentricity) or not (0.0 <= eccentricity < 1.0):
        msg = f"eccentricity must satisfy 0 <= e < 1, got {eccentricity}"
        raise ValueError(msg)
    _validate_positive(tol, "tol")
    if max_iter <= 0:
        msg = f"max_iter must be > 0, got {max_iter}"
        raise ValueError(msg)

    two_pi = 2.0 * math.pi
    turns = math.floor((mean_anomaly_rad + math.pi) / two_pi)
    m_wrapped = mean_anomaly_rad - turns * two_pi

    if m_wrapped == 0.0:
        return turns * two_pi

    e_anom = m_wrapped if eccentricity < 0.8 else math.copysign(math.pi, m_wrapped)
    for _ in range(max_iter):
        sin_e = math.sin(e_anom)
        cos_e = math.cos(e_anom)
        f_val = e_anom - eccentricity * sin_e - m_wrapped
        fp_val = 1.0 - eccentricity * cos_e
        fpp_val = eccentricity * sin_e
        denom = 2.0 * fp_val * fp_val - f_val * fpp_val
        step = (2.0 * f_val * fp_val) / denom if denom != 0.0 else f_val / fp_val
        e_anom -= step
        if abs(step) <= tol * (1.0 + abs(e_anom)):
            return turns * two_pi + e_anom

    msg = f"Kepler solver failed to converge in {max_iter} iterations (e={eccentricity})"
    raise RuntimeError(msg)


def propagate_verlet(
    initial: State2D,
    mu_km3_s2: float,
    dt_s: float,
    steps: int,
) -> list[State2D]:
    """Propagate a 2D orbit using symplectic Velocity Verlet integration."""
    _validate_positive(mu_km3_s2, "mu_km3_s2")
    _validate_positive(dt_s, "dt_s")
    if steps < 0:
        msg = f"steps must be >= 0, got {steps}"
        raise ValueError(msg)

    trajectory = [initial]
    x, y = initial.x_km, initial.y_km
    vx, vy = initial.vx_km_s, initial.vy_km_s
    ax, ay = _accel_2d(x, y, mu_km3_s2)

    for _ in range(steps):
        x_next = x + vx * dt_s + 0.5 * ax * dt_s * dt_s
        y_next = y + vy * dt_s + 0.5 * ay * dt_s * dt_s
        ax_next, ay_next = _accel_2d(x_next, y_next, mu_km3_s2)
        vx_next = vx + 0.5 * (ax + ax_next) * dt_s
        vy_next = vy + 0.5 * (ay + ay_next) * dt_s
        x, y, vx, vy, ax, ay = x_next, y_next, vx_next, vy_next, ax_next, ay_next
        trajectory.append(State2D(x_km=x, y_km=y, vx_km_s=vx, vy_km_s=vy))

    return trajectory


def _rk4_deriv(state: tuple[float, float, float, float], mu_km3_s2: float) -> tuple[float, ...]:
    x, y, vx, vy = state
    ax, ay = _accel_2d(x, y, mu_km3_s2)
    return (vx, vy, ax, ay)


def rk4_step(state: State2D, mu_km3_s2: float, dt_s: float) -> State2D:
    """Advance one two-body state step with classical 4th-order Runge-Kutta."""
    s = (state.x_km, state.y_km, state.vx_km_s, state.vy_km_s)
    k1 = _rk4_deriv(s, mu_km3_s2)
    s2 = tuple(si + 0.5 * dt_s * k1i for si, k1i in zip(s, k1, strict=True))
    k2 = _rk4_deriv((s2[0], s2[1], s2[2], s2[3]), mu_km3_s2)
    s3 = tuple(si + 0.5 * dt_s * k2i for si, k2i in zip(s, k2, strict=True))
    k3 = _rk4_deriv((s3[0], s3[1], s3[2], s3[3]), mu_km3_s2)
    s4 = tuple(si + dt_s * k3i for si, k3i in zip(s, k3, strict=True))
    k4 = _rk4_deriv((s4[0], s4[1], s4[2], s4[3]), mu_km3_s2)

    factor = dt_s / 6.0
    nxt = [
        si + factor * (k1i + 2.0 * k2i + 2.0 * k3i + k4i)
        for si, k1i, k2i, k3i, k4i in zip(s, k1, k2, k3, k4, strict=True)
    ]
    return State2D(x_km=nxt[0], y_km=nxt[1], vx_km_s=nxt[2], vy_km_s=nxt[3])


def propagate_rk4(
    initial: State2D,
    mu_km3_s2: float,
    dt_s: float,
    steps: int,
) -> list[State2D]:
    """Propagate a 2D orbit using classical 4th-order Runge-Kutta."""
    _validate_positive(mu_km3_s2, "mu_km3_s2")
    _validate_positive(dt_s, "dt_s")
    if steps < 0:
        msg = f"steps must be >= 0, got {steps}"
        raise ValueError(msg)

    trajectory = [initial]
    current = initial
    for _ in range(steps):
        current = rk4_step(current, mu_km3_s2, dt_s)
        trajectory.append(current)
    return trajectory


def hohmann_transfer(r1_km: float, r2_km: float, mu_km3_s2: float) -> HohmannTransfer:
    """Compute coplanar circular-to-circular Hohmann transfer delta-v and half-period."""
    _validate_positive(r1_km, "r1_km")
    _validate_positive(r2_km, "r2_km")
    _validate_positive(mu_km3_s2, "mu_km3_s2")

    a_trans = 0.5 * (r1_km + r2_km)
    v1_circ = math.sqrt(mu_km3_s2 / r1_km)
    v2_circ = math.sqrt(mu_km3_s2 / r2_km)
    v1_trans = vis_viva_speed(r1_km, a_trans, mu_km3_s2)
    v2_trans = vis_viva_speed(r2_km, a_trans, mu_km3_s2)

    dv1 = abs(v1_trans - v1_circ)
    dv2 = abs(v2_circ - v2_trans)
    t_trans_s = 0.5 * orbital_period(a_trans, mu_km3_s2)
    return HohmannTransfer(
        r1_km=r1_km,
        r2_km=r2_km,
        dv1_km_s=dv1,
        dv2_km_s=dv2,
        total_dv_km_s=dv1 + dv2,
        transfer_time_s=t_trans_s,
        transfer_time_days=t_trans_s / 86400.0,
    )


def tsiolkovsky_delta_v(isp_s: float, m0_kg: float, mf_kg: float) -> float:
    """Ideal rocket equation delta-v = Isp * g0 * ln(m0 / mf) in km/s."""
    _validate_positive(isp_s, "isp_s")
    _validate_positive(m0_kg, "m0_kg")
    _validate_positive(mf_kg, "mf_kg")
    if mf_kg > m0_kg:
        msg = f"Final mass mf_kg ({mf_kg}) cannot exceed initial mass m0_kg ({m0_kg})."
        raise ValueError(msg)
    return isp_s * G0_KM_S2 * math.log(m0_kg / mf_kg)


def propellant_mass_fraction(delta_v_km_s: float, isp_s: float) -> float:
    """Required propellant mass fraction m_prop / m0 = 1 - exp(-dv / (Isp * g0))."""
    if not math.isfinite(delta_v_km_s) or delta_v_km_s < 0.0:
        msg = f"delta_v_km_s must be finite and >= 0, got {delta_v_km_s}"
        raise ValueError(msg)
    _validate_positive(isp_s, "isp_s")
    return 1.0 - math.exp(-delta_v_km_s / (isp_s * G0_KM_S2))

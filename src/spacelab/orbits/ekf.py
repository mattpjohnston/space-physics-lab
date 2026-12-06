"""Extended Kalman Filter (EKF) for two-body orbit determination with topocentric horizon gating."""

import math
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from spacelab.orbits.physics import EARTH, State2D

EARTH_OMEGA_RAD_S = 7.292115e-5
STATION_INIT_ANGLE_RAD = math.pi / 2.0
MIN_ELEVATION_SIN = math.sin(math.radians(5.0))
DEFAULT_INIT_POS_SIGMA_KM = 25.0
DEFAULT_INIT_VEL_SIGMA_KM_S = 0.05


@dataclass(frozen=True)
class PolarMeasurement:
    """Topocentric range and azimuth observation from an equatorial surface radar."""

    t_s: float
    station_x_km: float
    station_y_km: float
    visible: bool
    range_km: float | None = None
    bearing_rad: float | None = None


@dataclass(frozen=True)
class EKFResult:
    """Filtered orbit trajectory, covariance trace, and calibration metrics."""

    estimates: list[State2D]
    covariances: list[NDArray[np.float64]]
    nees: list[float]
    position_rmse_km: float
    velocity_rmse_km_s: float
    raw_position_rmse_km: float


def _wrap_angle(angle_rad: float) -> float:
    return math.atan2(math.sin(angle_rad), math.cos(angle_rad))


def station_position_km(
    t_s: float,
    station_radius_km: float = EARTH.radius_km,
    initial_angle_rad: float = STATION_INIT_ANGLE_RAD,
    omega_rad_s: float = EARTH_OMEGA_RAD_S,
) -> tuple[float, float]:
    """Equatorial ground station Cartesian coordinates at elapsed time t_s."""
    theta = initial_angle_rad + omega_rad_s * t_s
    return station_radius_km * math.cos(theta), station_radius_km * math.sin(theta)


def is_above_horizon(
    sat_x_km: float,
    sat_y_km: float,
    sta_x_km: float,
    sta_y_km: float,
    sin_min_elevation: float = MIN_ELEVATION_SIN,
) -> bool:
    """Check whether line of sight from surface station clears the minimum elevation angle."""
    dx = sat_x_km - sta_x_km
    dy = sat_y_km - sta_y_km
    rho = math.hypot(dx, dy)
    r_sta = math.hypot(sta_x_km, sta_y_km)
    if rho <= 0.0 or r_sta <= 0.0:
        return False
    return (dx * sta_x_km + dy * sta_y_km) / (r_sta * rho) > sin_min_elevation


def _accel_and_gravity_gradient(
    x_km: float,
    y_km: float,
    mu_km3_s2: float,
) -> tuple[float, float, NDArray[np.float64]]:
    r2 = x_km * x_km + y_km * y_km
    if r2 <= 0.0:
        msg = "Cannot evaluate two-body gravity or gradient at r = 0."
        raise ValueError(msg)
    r = math.sqrt(r2)
    inv_r3 = -mu_km3_s2 / (r2 * r)
    scale = mu_km3_s2 / (r2 * r2 * r)
    grad = np.array(
        [
            [scale * (3.0 * x_km * x_km - r2), scale * 3.0 * x_km * y_km],
            [scale * 3.0 * x_km * y_km, scale * (3.0 * y_km * y_km - r2)],
        ],
        dtype=np.float64,
    )
    return inv_r3 * x_km, inv_r3 * y_km, grad


def _var_deriv(
    s: NDArray[np.float64],
    phi: NDArray[np.float64],
    mu_km3_s2: float,
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    ax, ay, grad = _accel_and_gravity_gradient(float(s[0]), float(s[1]), mu_km3_s2)
    ds = np.array([s[2], s[3], ax, ay], dtype=np.float64)
    jac = np.zeros((4, 4), dtype=np.float64)
    jac[0, 2] = 1.0
    jac[1, 3] = 1.0
    jac[2:4, 0:2] = grad
    return ds, jac @ phi


def rk4_variational_step(
    state: State2D,
    mu_km3_s2: float,
    dt_s: float,
) -> tuple[State2D, NDArray[np.float64]]:
    """Integrate two-body state and 4x4 state transition matrix Phi together via RK4."""
    s = _state_to_vec(state)
    eye4 = np.eye(4, dtype=np.float64)
    k1s, k1p = _var_deriv(s, eye4, mu_km3_s2)
    k2s, k2p = _var_deriv(s + 0.5 * dt_s * k1s, eye4 + 0.5 * dt_s * k1p, mu_km3_s2)
    k3s, k3p = _var_deriv(s + 0.5 * dt_s * k2s, eye4 + 0.5 * dt_s * k2p, mu_km3_s2)
    k4s, k4p = _var_deriv(s + dt_s * k3s, eye4 + dt_s * k3p, mu_km3_s2)

    factor = dt_s / 6.0
    s_next = s + factor * (k1s + 2.0 * k2s + 2.0 * k3s + k4s)
    phi_next = eye4 + factor * (k1p + 2.0 * k2p + 2.0 * k3p + k4p)
    return _vec_to_state(s_next), phi_next


def _topocentric_measurement_jacobian(
    sat_state: State2D,
    station_x_km: float,
    station_y_km: float,
) -> tuple[float, float, NDArray[np.float64]]:
    dx = sat_state.x_km - station_x_km
    dy = sat_state.y_km - station_y_km
    r2 = dx * dx + dy * dy
    if r2 <= 0.0:
        msg = "Cannot evaluate topocentric Jacobian when spacecraft coincides with radar."
        raise ValueError(msg)
    rho = math.sqrt(r2)
    azimuth = math.atan2(dy, dx)
    h_mat = np.array(
        [
            [dx / rho, dy / rho, 0.0, 0.0],
            [-dy / r2, dx / r2, 0.0, 0.0],
        ],
        dtype=np.float64,
    )
    return rho, azimuth, h_mat


def _state_to_vec(state: State2D) -> NDArray[np.float64]:
    return np.array([state.x_km, state.y_km, state.vx_km_s, state.vy_km_s], dtype=np.float64)


def _vec_to_state(vec: NDArray[np.float64]) -> State2D:
    return State2D(
        x_km=float(vec[0]),
        y_km=float(vec[1]),
        vx_km_s=float(vec[2]),
        vy_km_s=float(vec[3]),
    )


def default_initial_covariance(
    pos_sigma_km: float = DEFAULT_INIT_POS_SIGMA_KM,
    vel_sigma_km_s: float = DEFAULT_INIT_VEL_SIGMA_KM_S,
) -> NDArray[np.float64]:
    """Diagonal 4x4 initial prior covariance P0."""
    return np.diag([pos_sigma_km**2, pos_sigma_km**2, vel_sigma_km_s**2, vel_sigma_km_s**2])


def sample_initial_estimate(
    truth0: State2D,
    pos_sigma_km: float = DEFAULT_INIT_POS_SIGMA_KM,
    vel_sigma_km_s: float = DEFAULT_INIT_VEL_SIGMA_KM_S,
    seed: int = 42,
) -> tuple[State2D, NDArray[np.float64]]:
    """Sample an unbiased prior initial estimate around truth0 matching P0."""
    rng = np.random.default_rng(seed + 997)
    p0 = default_initial_covariance(pos_sigma_km, vel_sigma_km_s)
    state_init = State2D(
        x_km=truth0.x_km + float(rng.normal(0.0, pos_sigma_km)),
        y_km=truth0.y_km + float(rng.normal(0.0, pos_sigma_km)),
        vx_km_s=truth0.vx_km_s + float(rng.normal(0.0, vel_sigma_km_s)),
        vy_km_s=truth0.vy_km_s + float(rng.normal(0.0, vel_sigma_km_s)),
    )
    return state_init, p0


def simulate_polar_measurements(
    truth: list[State2D],
    dt_s: float,
    range_sigma_km: float,
    bearing_sigma_rad: float,
    seed: int = 42,
    station_radius_km: float = EARTH.radius_km,
    initial_angle_rad: float = STATION_INIT_ANGLE_RAD,
    omega_rad_s: float = EARTH_OMEGA_RAD_S,
) -> list[PolarMeasurement]:
    """Generate topocentric surface-radar range/azimuth observations with horizon blackouts."""
    if not truth:
        msg = "truth trajectory must not be empty."
        raise ValueError(msg)
    if dt_s <= 0.0 or range_sigma_km <= 0.0 or bearing_sigma_rad <= 0.0:
        msg = "dt_s, range_sigma_km, and bearing_sigma_rad must be > 0."
        raise ValueError(msg)

    rng = np.random.default_rng(seed)
    measurements: list[PolarMeasurement] = []
    for idx, state in enumerate(truth):
        t_s = idx * dt_s
        xs, ys = station_position_km(t_s, station_radius_km, initial_angle_rad, omega_rad_s)
        visible = is_above_horizon(state.x_km, state.y_km, xs, ys)
        if not visible:
            measurements.append(
                PolarMeasurement(
                    t_s=t_s,
                    station_x_km=xs,
                    station_y_km=ys,
                    visible=False,
                    range_km=None,
                    bearing_rad=None,
                )
            )
            continue

        dx = state.x_km - xs
        dy = state.y_km - ys
        true_r = math.hypot(dx, dy)
        true_theta = math.atan2(dy, dx)
        noisy_r = max(1e-6, true_r + float(rng.normal(0.0, range_sigma_km)))
        noisy_theta = _wrap_angle(true_theta + float(rng.normal(0.0, bearing_sigma_rad)))
        measurements.append(
            PolarMeasurement(
                t_s=t_s,
                station_x_km=xs,
                station_y_km=ys,
                visible=True,
                range_km=noisy_r,
                bearing_rad=noisy_theta,
            )
        )
    return measurements


def run_orbit_ekf(
    initial_state: State2D,
    initial_cov: NDArray[np.float64],
    measurements: list[PolarMeasurement],
    dt_s: float,
    mu_km3_s2: float,
    range_sigma_km: float,
    bearing_sigma_rad: float,
    process_accel_sigma_km_s2: float = 1e-7,
    filter_r_scale: float = 1.0,
    truth: list[State2D] | None = None,
) -> EKFResult:
    """Run a Joseph-form EKF with RK4 variational STM propagation (no truth leakage)."""
    if not measurements:
        msg = "measurements must not be empty."
        raise ValueError(msg)
    if truth is not None and len(truth) != len(measurements):
        msg = "truth and measurements must have identical length when truth is provided."
        raise ValueError(msg)
    if (
        dt_s <= 0.0
        or mu_km3_s2 <= 0.0
        or range_sigma_km <= 0.0
        or bearing_sigma_rad <= 0.0
        or filter_r_scale <= 0.0
    ):
        msg = "dt_s, mu_km3_s2, filter_r_scale, and measurement sigmas must be > 0."
        raise ValueError(msg)
    if process_accel_sigma_km_s2 < 0.0:
        msg = "process_accel_sigma_km_s2 must be >= 0."
        raise ValueError(msg)
    if initial_cov.shape != (4, 4):
        msg = f"initial_cov must be shape (4, 4), got {initial_cov.shape}"
        raise ValueError(msg)

    state_est = initial_state
    p_cov = np.array(initial_cov, dtype=np.float64, copy=True)

    r_cov = np.diag(
        [(range_sigma_km**2) * filter_r_scale, (bearing_sigma_rad**2) * filter_r_scale]
    ).astype(np.float64)
    g_noise = np.zeros((4, 2), dtype=np.float64)
    g_noise[0:2, :] = 0.5 * (dt_s**2) * np.eye(2, dtype=np.float64)
    g_noise[2:4, :] = dt_s * np.eye(2, dtype=np.float64)
    q_cov = (process_accel_sigma_km_s2**2) * (g_noise @ g_noise.T)

    eye4 = np.eye(4, dtype=np.float64)
    estimates: list[State2D] = [state_est]
    covariances: list[NDArray[np.float64]] = [p_cov.copy()]
    nees_list: list[float] = []

    if truth is not None:
        err0 = _state_to_vec(state_est) - _state_to_vec(truth[0])
        nees_list.append(float(err0.T @ np.linalg.solve(p_cov, err0)))

    for idx in range(1, len(measurements)):
        x_pred_state, phi_mat = rk4_variational_step(state_est, mu_km3_s2, dt_s)
        p_pred = phi_mat @ p_cov @ phi_mat.T + q_cov
        p_pred = 0.5 * (p_pred + p_pred.T)

        meas = measurements[idx]
        if meas.visible and meas.range_km is not None and meas.bearing_rad is not None:
            pred_r, pred_theta, h_mat = _topocentric_measurement_jacobian(
                x_pred_state,
                meas.station_x_km,
                meas.station_y_km,
            )
            innov = np.array(
                [
                    meas.range_km - pred_r,
                    _wrap_angle(meas.bearing_rad - pred_theta),
                ],
                dtype=np.float64,
            )
            s_cov = h_mat @ p_pred @ h_mat.T + r_cov
            k_gain = np.linalg.solve(s_cov.T, (p_pred @ h_mat.T).T).T

            x_upd = _state_to_vec(x_pred_state) + k_gain @ innov
            i_kh = eye4 - k_gain @ h_mat
            p_upd = i_kh @ p_pred @ i_kh.T + k_gain @ r_cov @ k_gain.T
            p_upd = 0.5 * (p_upd + p_upd.T)

            state_est = _vec_to_state(x_upd)
            p_cov = p_upd
        else:
            state_est = x_pred_state
            p_cov = p_pred

        estimates.append(state_est)
        covariances.append(p_cov.copy())
        if truth is not None:
            err = _state_to_vec(state_est) - _state_to_vec(truth[idx])
            nees_list.append(float(err.T @ np.linalg.solve(p_cov, err)))

    pos_sq_errs: list[float] = []
    vel_sq_errs: list[float] = []
    raw_sq_errs: list[float] = []

    if truth is not None:
        for est, tr, meas in zip(estimates, truth, measurements, strict=True):
            pos_sq_errs.append((est.x_km - tr.x_km) ** 2 + (est.y_km - tr.y_km) ** 2)
            vel_sq_errs.append((est.vx_km_s - tr.vx_km_s) ** 2 + (est.vy_km_s - tr.vy_km_s) ** 2)
            if meas.visible and meas.range_km is not None and meas.bearing_rad is not None:
                obs_x = meas.station_x_km + meas.range_km * math.cos(meas.bearing_rad)
                obs_y = meas.station_y_km + meas.range_km * math.sin(meas.bearing_rad)
                raw_sq_errs.append((obs_x - tr.x_km) ** 2 + (obs_y - tr.y_km) ** 2)

    pos_rmse = math.sqrt(sum(pos_sq_errs) / len(pos_sq_errs)) if pos_sq_errs else 0.0
    vel_rmse = math.sqrt(sum(vel_sq_errs) / len(vel_sq_errs)) if vel_sq_errs else 0.0
    raw_rmse = math.sqrt(sum(raw_sq_errs) / len(raw_sq_errs)) if raw_sq_errs else 0.0

    return EKFResult(
        estimates=estimates,
        covariances=covariances,
        nees=nees_list,
        position_rmse_km=pos_rmse,
        velocity_rmse_km_s=vel_rmse,
        raw_position_rmse_km=raw_rmse,
    )

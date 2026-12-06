"""Extended Kalman Filter (EKF) for two-body orbit determination from polar tracking."""

import math
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from spacelab.orbits.physics import State2D, rk4_step


@dataclass(frozen=True)
class PolarMeasurement:
    """Noisy range and bearing observation at time t_s."""

    t_s: float
    range_km: float
    bearing_rad: float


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


def _gravity_gradient(x_km: float, y_km: float, mu_km3_s2: float) -> NDArray[np.float64]:
    r2 = x_km * x_km + y_km * y_km
    if r2 <= 0.0:
        msg = "Cannot evaluate gravity gradient at r = 0."
        raise ValueError(msg)
    r5 = (r2 * r2) * math.sqrt(r2)
    scale = mu_km3_s2 / r5
    return np.array(
        [
            [scale * (3.0 * x_km * x_km - r2), scale * 3.0 * x_km * y_km],
            [scale * 3.0 * x_km * y_km, scale * (3.0 * y_km * y_km - r2)],
        ],
        dtype=np.float64,
    )


def _state_transition_jacobian(
    state: State2D,
    mu_km3_s2: float,
    dt_s: float,
) -> NDArray[np.float64]:
    jacobian = np.zeros((4, 4), dtype=np.float64)
    jacobian[0:2, 2:4] = np.eye(2, dtype=np.float64)
    jacobian[2:4, 0:2] = _gravity_gradient(state.x_km, state.y_km, mu_km3_s2)
    eye = np.eye(4, dtype=np.float64)
    return eye + dt_s * jacobian + 0.5 * (dt_s * dt_s) * (jacobian @ jacobian)


def _measurement_jacobian(state: State2D) -> NDArray[np.float64]:
    r2 = state.x_km * state.x_km + state.y_km * state.y_km
    if r2 <= 0.0:
        msg = "Cannot evaluate polar measurement Jacobian at r = 0."
        raise ValueError(msg)
    r = math.sqrt(r2)
    return np.array(
        [
            [state.x_km / r, state.y_km / r, 0.0, 0.0],
            [-state.y_km / r2, state.x_km / r2, 0.0, 0.0],
        ],
        dtype=np.float64,
    )


def _state_to_vec(state: State2D) -> NDArray[np.float64]:
    return np.array([state.x_km, state.y_km, state.vx_km_s, state.vy_km_s], dtype=np.float64)


def _vec_to_state(vec: NDArray[np.float64]) -> State2D:
    return State2D(
        x_km=float(vec[0]),
        y_km=float(vec[1]),
        vx_km_s=float(vec[2]),
        vy_km_s=float(vec[3]),
    )


def simulate_polar_measurements(
    truth: list[State2D],
    dt_s: float,
    range_sigma_km: float,
    bearing_sigma_rad: float,
    seed: int = 42,
) -> list[PolarMeasurement]:
    """Generate reproducible noisy polar observations from a truth orbit."""
    if not truth:
        msg = "truth trajectory must not be empty."
        raise ValueError(msg)
    if dt_s <= 0.0 or range_sigma_km <= 0.0 or bearing_sigma_rad <= 0.0:
        msg = "dt_s, range_sigma_km, and bearing_sigma_rad must be > 0."
        raise ValueError(msg)

    rng = np.random.default_rng(seed)
    measurements: list[PolarMeasurement] = []
    for idx, state in enumerate(truth):
        true_r = math.hypot(state.x_km, state.y_km)
        true_theta = math.atan2(state.y_km, state.x_km)
        noisy_r = max(1e-6, true_r + float(rng.normal(0.0, range_sigma_km)))
        noisy_theta = _wrap_angle(true_theta + float(rng.normal(0.0, bearing_sigma_rad)))
        measurements.append(
            PolarMeasurement(
                t_s=idx * dt_s,
                range_km=noisy_r,
                bearing_rad=noisy_theta,
            )
        )
    return measurements


def run_orbit_ekf(
    truth: list[State2D],
    measurements: list[PolarMeasurement],
    dt_s: float,
    mu_km3_s2: float,
    range_sigma_km: float,
    bearing_sigma_rad: float,
    process_accel_sigma_km_s2: float = 1e-7,
) -> EKFResult:
    """Run a Joseph-form Extended Kalman Filter over noisy polar observations."""
    if len(truth) != len(measurements) or not truth:
        msg = "truth and measurements must have identical non-zero length."
        raise ValueError(msg)
    if dt_s <= 0.0 or mu_km3_s2 <= 0.0 or range_sigma_km <= 0.0 or bearing_sigma_rad <= 0.0:
        msg = "Time step, mu, and measurement noise sigmas must be > 0."
        raise ValueError(msg)
    if process_accel_sigma_km_s2 < 0.0:
        msg = "process_accel_sigma_km_s2 must be >= 0."
        raise ValueError(msg)

    m0 = measurements[0]
    x0 = m0.range_km * math.cos(m0.bearing_rad)
    y0 = m0.range_km * math.sin(m0.bearing_rad)

    # Seed initial velocity with realistic tracking prior uncertainty (0.05 km/s)
    vel_prior_sigma = 0.05
    state_est = State2D(
        x_km=x0,
        y_km=y0,
        vx_km_s=truth[0].vx_km_s + 0.02,
        vy_km_s=truth[0].vy_km_s - 0.02,
    )

    cos_t = math.cos(m0.bearing_rad)
    sin_t = math.sin(m0.bearing_rad)
    rot = np.array([[cos_t, -sin_t], [sin_t, cos_t]], dtype=np.float64)
    p_polar = np.diag([range_sigma_km**2, (m0.range_km * bearing_sigma_rad) ** 2])
    p_cov = np.zeros((4, 4), dtype=np.float64)
    p_cov[0:2, 0:2] = rot @ p_polar @ rot.T
    p_cov[2:4, 2:4] = np.diag([vel_prior_sigma**2, vel_prior_sigma**2])

    r_cov = np.diag([range_sigma_km**2, bearing_sigma_rad**2]).astype(np.float64)
    g_noise = np.zeros((4, 2), dtype=np.float64)
    g_noise[0:2, :] = 0.5 * (dt_s**2) * np.eye(2, dtype=np.float64)
    g_noise[2:4, :] = dt_s * np.eye(2, dtype=np.float64)
    q_cov = (process_accel_sigma_km_s2**2) * (g_noise @ g_noise.T)

    eye4 = np.eye(4, dtype=np.float64)
    estimates: list[State2D] = [state_est]
    covariances: list[NDArray[np.float64]] = [p_cov.copy()]
    nees_list: list[float] = []

    err0 = _state_to_vec(state_est) - _state_to_vec(truth[0])
    nees_list.append(float(err0.T @ np.linalg.solve(p_cov, err0)))

    for idx in range(1, len(measurements)):
        # Predict step: nonlinear RK4 propagation + linearized Jacobian covariance propagation
        f_mat = _state_transition_jacobian(state_est, mu_km3_s2, dt_s)
        x_pred_state = rk4_step(state_est, mu_km3_s2, dt_s)
        x_pred = _state_to_vec(x_pred_state)
        p_pred = f_mat @ p_cov @ f_mat.T + q_cov

        # Update step: polar measurement Jacobian + Joseph covariance update
        meas = measurements[idx]
        h_mat = _measurement_jacobian(x_pred_state)
        pred_r = math.hypot(x_pred_state.x_km, x_pred_state.y_km)
        pred_theta = math.atan2(x_pred_state.y_km, x_pred_state.x_km)

        innov = np.array(
            [
                meas.range_km - pred_r,
                _wrap_angle(meas.bearing_rad - pred_theta),
            ],
            dtype=np.float64,
        )
        s_cov = h_mat @ p_pred @ h_mat.T + r_cov
        k_gain = np.linalg.solve(s_cov.T, (p_pred @ h_mat.T).T).T

        x_upd = x_pred + k_gain @ innov
        i_kh = eye4 - k_gain @ h_mat
        p_upd = i_kh @ p_pred @ i_kh.T + k_gain @ r_cov @ k_gain.T
        p_upd = 0.5 * (p_upd + p_upd.T)

        state_est = _vec_to_state(x_upd)
        p_cov = p_upd

        estimates.append(state_est)
        covariances.append(p_cov.copy())
        err = x_upd - _state_to_vec(truth[idx])
        nees_list.append(float(err.T @ np.linalg.solve(p_cov, err)))

    pos_sq_errs: list[float] = []
    vel_sq_errs: list[float] = []
    raw_sq_errs: list[float] = []

    for est, tr, meas in zip(estimates, truth, measurements, strict=True):
        pos_sq_errs.append((est.x_km - tr.x_km) ** 2 + (est.y_km - tr.y_km) ** 2)
        vel_sq_errs.append((est.vx_km_s - tr.vx_km_s) ** 2 + (est.vy_km_s - tr.vy_km_s) ** 2)
        obs_x = meas.range_km * math.cos(meas.bearing_rad)
        obs_y = meas.range_km * math.sin(meas.bearing_rad)
        raw_sq_errs.append((obs_x - tr.x_km) ** 2 + (obs_y - tr.y_km) ** 2)

    return EKFResult(
        estimates=estimates,
        covariances=covariances,
        nees=nees_list,
        position_rmse_km=math.sqrt(sum(pos_sq_errs) / len(pos_sq_errs)),
        velocity_rmse_km_s=math.sqrt(sum(vel_sq_errs) / len(vel_sq_errs)),
        raw_position_rmse_km=math.sqrt(sum(raw_sq_errs) / len(raw_sq_errs)),
    )

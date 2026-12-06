"""Productive Failure mission evaluators for Lab 1 (Orbital Mechanics & EKF)."""

import math
from dataclasses import dataclass

from spacelab.learning.contracts import (
    AuthoritativeSource,
    CrossLabLink,
    SocraticContextPacket,
    SubskillProgress,
)
from spacelab.orbits.ekf import (
    run_orbit_ekf,
    sample_initial_estimate,
    simulate_polar_measurements,
)
from spacelab.orbits.physics import (
    EARTH,
    MARS,
    SUN,
    State2D,
    hohmann_transfer,
    orbital_period,
    propagate_rk4,
    propellant_mass_fraction,
    vis_viva_speed,
)

ORBITS_SOURCES = [
    AuthoritativeSource(
        title="Orbital Mechanics for Engineering Students",
        author_or_org="Howard D. Curtis",
        url="https://www.sciencedirect.com/book/9780081021330/orbital-mechanics-for-engineering-students",
        kind="textbook",
    ),
    AuthoritativeSource(
        title="Basics of Space Flight",
        author_or_org="NASA / JPL",
        url="https://science.nasa.gov/learn/basics-of-space-flight/",
        kind="handbook",
    ),
    AuthoritativeSource(
        title="JPL Horizons System",
        author_or_org="NASA / JPL Solar System Dynamics",
        url="https://ssd.jpl.nasa.gov/horizons/",
        kind="archive",
    ),
    AuthoritativeSource(
        title="Optimal State Estimation",
        author_or_org="Dan Simon",
        url="https://academic.csuohio.edu/simond/OptimalStateEstimation/",
        kind="textbook",
    ),
]


@dataclass(frozen=True)
class MissionOutcome:
    """Evaluated Productive Failure outcome and Socratic context packet."""

    passed: bool
    score_summary: str
    packet: SocraticContextPacket


def evaluate_mars_hohmann_mission(
    predicted_total_dv_km_s: float,
    predicted_transfer_days: float,
    isp_s: float = 350.0,
    committed: bool = True,
) -> MissionOutcome:
    """Evaluate a learner's Earth->Mars heliocentric Hohmann transfer prediction."""
    r1 = EARTH.semi_major_axis_km
    r2 = MARS.semi_major_axis_km
    if r1 is None or r2 is None:
        msg = "EARTH and MARS semi_major_axis_km constants must be defined."
        raise RuntimeError(msg)

    transfer = hohmann_transfer(r1_km=r1, r2_km=r2, mu_km3_s2=SUN.mu_km3_s2)
    prop_fraction = propellant_mass_fraction(transfer.total_dv_km_s, isp_s=isp_s)

    dv_err = abs(predicted_total_dv_km_s - transfer.total_dv_km_s)
    days_err = abs(predicted_transfer_days - transfer.transfer_time_days)
    passed = committed and dv_err <= 0.75 and days_err <= 20.0

    score_summary = (
        f"Earth->Mars Hohmann truth: total dv={transfer.total_dv_km_s:.3f} km/s "
        f"(dv1={transfer.dv1_km_s:.3f}, dv2={transfer.dv2_km_s:.3f}), "
        f"time={transfer.transfer_time_days:.1f} days, "
        f"prop_fraction(Isp={isp_s:.0f}s)={prop_fraction:.3f}. "
        f"Learner error: |dv|={dv_err:.3f} km/s, |days|={days_err:.1f} d."
    )

    packet = SocraticContextPacket(
        lab_id="lab-01-orbital-mechanics",
        mission_id="earth-mars-hohmann-budget",
        active_lens="space",
        productive_failure_committed=committed,
        learner_prediction={
            "predicted_total_dv_km_s": round(predicted_total_dv_km_s, 3),
            "predicted_transfer_days": round(predicted_transfer_days, 1),
        },
        simulation_state={
            "r1_earth_au_km": r1,
            "r2_mars_au_km": r2,
            "mu_sun_km3_s2": SUN.mu_km3_s2,
            "isp_s": isp_s,
        },
        ground_truth={
            "dv1_km_s": round(transfer.dv1_km_s, 4),
            "dv2_km_s": round(transfer.dv2_km_s, 4),
            "total_dv_km_s": round(transfer.total_dv_km_s, 4),
            "transfer_time_days": round(transfer.transfer_time_days, 2),
            "propellant_mass_fraction": round(prop_fraction, 4),
        },
        subskills=[
            SubskillProgress(
                subskill_id="1A.4",
                label="Hohmann transfer orbits & delta-v budgets",
                level=3 if passed else 1,
                lens="space",
            ),
            SubskillProgress(
                subskill_id="1A.5",
                label="Tsiolkovsky rocket equation & propellant mass fraction",
                level=2 if passed else 1,
                lens="space",
            ),
        ],
        sources=ORBITS_SOURCES[:3],
        prompt_question=(
            "Why is the total heliocentric delta-v (~5.59 km/s) small compared with reaching "
            "low Earth orbit (~9.3 km/s), yet still forces a steep propellant mass fraction?"
        ),
    )
    return MissionOutcome(passed=passed, score_summary=score_summary, packet=packet)


def evaluate_noisy_orbit_ekf_mission(
    range_sigma_km: float = 25.0,
    bearing_sigma_rad: float = 0.002,
    seed: int = 42,
    committed: bool = True,
) -> MissionOutcome:
    """Evaluate EKF orbit determination on an eccentric Earth orbit."""
    a_km = 16000.0
    ecc = 0.25
    r_perigee = a_km * (1.0 - ecc)
    v_perigee = vis_viva_speed(r_km=r_perigee, a_km=a_km, mu_km3_s2=EARTH.mu_km3_s2)
    initial = State2D(x_km=r_perigee, y_km=0.0, vx_km_s=0.0, vy_km_s=v_perigee)

    period_s = orbital_period(a_km=a_km, mu_km3_s2=EARTH.mu_km3_s2)
    dt_s = 20.0
    steps = math.floor(period_s / dt_s)
    truth = propagate_rk4(initial=initial, mu_km3_s2=EARTH.mu_km3_s2, dt_s=dt_s, steps=steps)
    measurements = simulate_polar_measurements(
        truth=truth,
        dt_s=dt_s,
        range_sigma_km=range_sigma_km,
        bearing_sigma_rad=bearing_sigma_rad,
        seed=seed,
    )
    init_est, init_cov = sample_initial_estimate(truth[0], seed=seed)
    ekf = run_orbit_ekf(
        initial_state=init_est,
        initial_cov=init_cov,
        measurements=measurements,
        dt_s=dt_s,
        mu_km3_s2=EARTH.mu_km3_s2,
        range_sigma_km=range_sigma_km,
        bearing_sigma_rad=bearing_sigma_rad,
        process_accel_sigma_km_s2=1e-7,
        truth=truth,
    )
    mean_nees = sum(ekf.nees) / len(ekf.nees)
    rmse_ratio = ekf.position_rmse_km / ekf.raw_position_rmse_km
    passed = committed and rmse_ratio < 0.75 and 1.0 < mean_nees < 8.0

    score_summary = (
        f"EKF position RMSE={ekf.position_rmse_km:.2f} km vs raw={ekf.raw_position_rmse_km:.2f} km "
        f"(ratio={rmse_ratio:.2f}), velocity RMSE={ekf.velocity_rmse_km_s:.5f} km/s, "
        f"mean NEES={mean_nees:.2f}."
    )

    packet = SocraticContextPacket(
        lab_id="lab-01-orbital-mechanics",
        mission_id="noisy-polar-orbit-ekf",
        active_lens="ml_estimation",
        productive_failure_committed=committed,
        learner_prediction={"expected_error_reduction": "EKF cuts raw tracking RMSE by >50%"},
        simulation_state={
            "semi_major_axis_km": a_km,
            "eccentricity": ecc,
            "dt_s": dt_s,
            "range_sigma_km": range_sigma_km,
            "bearing_sigma_rad": bearing_sigma_rad,
        },
        ground_truth={
            "ekf_position_rmse_km": round(ekf.position_rmse_km, 3),
            "raw_position_rmse_km": round(ekf.raw_position_rmse_km, 3),
            "ekf_velocity_rmse_km_s": round(ekf.velocity_rmse_km_s, 6),
            "mean_nees": round(mean_nees, 3),
        },
        subskills=[
            SubskillProgress(
                subskill_id="1B.1",
                label="Nonlinear covariance propagation via gravity gradient Jacobian",
                level=3 if passed else 1,
                lens="ml_estimation",
            ),
            SubskillProgress(
                subskill_id="1B.3",
                label="Filter consistency verification via NEES & RMSE",
                level=3 if passed else 1,
                lens="ml_estimation",
            ),
        ],
        sources=ORBITS_SOURCES,
        cross_lab_links=[
            CrossLabLink(
                target_project="f1-strategy-lab",
                topic_slug="ch2-pace",
                label="Linear Kalman Tyre-Wear & Fuel-Burn Filter (M1-v2)",
                why_visit=(
                    "Compare nonlinear orbital EKF + gravity-gradient Jacobians against "
                    "linear online Bayesian Kalman filtering for tyre degradation."
                ),
                url="https://github.com/mattpjohnston/f1-strategy-lab",
            )
        ],
        prompt_question=(
            "Why does an EKF still recover orbital velocity accurately even though our radar "
            "only observes scalar range and bearing angle?"
        ),
    )
    return MissionOutcome(passed=passed, score_summary=score_summary, packet=packet)

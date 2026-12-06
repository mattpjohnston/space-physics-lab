"""Behavioral and physical verification tests for Lab 1 (orbits, EKF, and learning contracts)."""

import math

import pytest

from spacelab.learning import (
    AuthoritativeSource,
    SocraticContextPacket,
    SubskillProgress,
    export_socratic_markdown,
)
from spacelab.orbits import (
    EARTH,
    MARS,
    SUN,
    State2D,
    eccentricity_magnitude,
    evaluate_mars_hohmann_mission,
    evaluate_noisy_orbit_ekf_mission,
    hohmann_transfer,
    orbital_period,
    propagate_rk4,
    propagate_verlet,
    propellant_mass_fraction,
    run_orbit_ekf,
    simulate_polar_measurements,
    solve_kepler_equation,
    specific_angular_momentum,
    specific_orbital_energy,
    tsiolkovsky_delta_v,
    vis_viva_speed,
)


def test_verlet_and_rk4_conserve_energy_and_angular_momentum() -> None:
    a_km = 12000.0
    ecc = 0.5
    r_perigee = a_km * (1.0 - ecc)
    v_perigee = vis_viva_speed(r_km=r_perigee, a_km=a_km, mu_km3_s2=EARTH.mu_km3_s2)
    initial = State2D(x_km=r_perigee, y_km=0.0, vx_km_s=0.0, vy_km_s=v_perigee)

    period_s = orbital_period(a_km=a_km, mu_km3_s2=EARTH.mu_km3_s2)
    dt_s = 5.0
    steps = math.floor((2.0 * period_s) / dt_s)

    e0 = specific_orbital_energy(initial, EARTH.mu_km3_s2)
    h0 = specific_angular_momentum(initial)
    assert math.isclose(eccentricity_magnitude(initial, EARTH.mu_km3_s2), ecc, abs_tol=1e-12)

    for traj in (
        propagate_verlet(initial, EARTH.mu_km3_s2, dt_s=dt_s, steps=steps),
        propagate_rk4(initial, EARTH.mu_km3_s2, dt_s=dt_s, steps=steps),
    ):
        final = traj[-1]
        ef = specific_orbital_energy(final, EARTH.mu_km3_s2)
        hf = specific_angular_momentum(final)
        assert abs(ef - e0) / abs(e0) < 1e-5
        assert abs(hf - h0) / abs(h0) < 1e-5


def test_earth_mars_hohmann_transfer_matches_nasa_curtis_values() -> None:
    assert EARTH.semi_major_axis_km is not None
    assert MARS.semi_major_axis_km is not None

    transfer = hohmann_transfer(
        r1_km=EARTH.semi_major_axis_km,
        r2_km=MARS.semi_major_axis_km,
        mu_km3_s2=SUN.mu_km3_s2,
    )
    assert transfer.dv1_km_s == pytest.approx(2.945, abs=0.02)
    assert transfer.dv2_km_s == pytest.approx(2.649, abs=0.02)
    assert transfer.total_dv_km_s == pytest.approx(5.594, abs=0.03)
    assert transfer.transfer_time_days == pytest.approx(258.9, abs=0.5)


@pytest.mark.parametrize("ecc", [0.0, 0.2, 0.7, 0.9])
def test_kepler_equation_round_trip(ecc: float) -> None:
    for mean_anom in (-1.3, 0.0, 0.45, 2.7, 5.9, 8.1):
        e_anom = solve_kepler_equation(mean_anom, ecc)
        recovered_m = e_anom - ecc * math.sin(e_anom)
        assert recovered_m == pytest.approx(mean_anom, abs=1e-11)


def test_tsiolkovsky_rocket_equation_round_trip_and_boundaries() -> None:
    dv = 5.6
    isp = 350.0
    frac = propellant_mass_fraction(delta_v_km_s=dv, isp_s=isp)
    m0 = 1000.0
    mf = m0 * (1.0 - frac)
    assert tsiolkovsky_delta_v(isp_s=isp, m0_kg=m0, mf_kg=mf) == pytest.approx(dv, abs=1e-12)

    with pytest.raises(ValueError, match="mf_kg"):
        tsiolkovsky_delta_v(isp_s=isp, m0_kg=500.0, mf_kg=600.0)
    with pytest.raises(ValueError, match="eccentricity"):
        solve_kepler_equation(1.0, 1.0)
    with pytest.raises(ValueError, match="r1_km"):
        hohmann_transfer(r1_km=-100.0, r2_km=1000.0, mu_km3_s2=EARTH.mu_km3_s2)


def test_ekf_reduces_position_error_and_maintains_calibrated_nees() -> None:
    a_km = 10000.0
    ecc = 0.25
    r_perigee = a_km * (1.0 - ecc)
    v_perigee = vis_viva_speed(r_km=r_perigee, a_km=a_km, mu_km3_s2=EARTH.mu_km3_s2)
    initial = State2D(x_km=r_perigee, y_km=0.0, vx_km_s=0.0, vy_km_s=v_perigee)

    period_s = orbital_period(a_km=a_km, mu_km3_s2=EARTH.mu_km3_s2)
    dt_s = 20.0
    steps = math.floor(period_s / dt_s)
    truth = propagate_rk4(initial=initial, mu_km3_s2=EARTH.mu_km3_s2, dt_s=dt_s, steps=steps)

    range_sigma_km = 25.0
    bearing_sigma_rad = 0.002
    measurements = simulate_polar_measurements(
        truth=truth,
        dt_s=dt_s,
        range_sigma_km=range_sigma_km,
        bearing_sigma_rad=bearing_sigma_rad,
        seed=42,
    )
    ekf = run_orbit_ekf(
        truth=truth,
        measurements=measurements,
        dt_s=dt_s,
        mu_km3_s2=EARTH.mu_km3_s2,
        range_sigma_km=range_sigma_km,
        bearing_sigma_rad=bearing_sigma_rad,
        process_accel_sigma_km_s2=1e-7,
    )
    mean_nees = sum(ekf.nees) / len(ekf.nees)
    assert ekf.position_rmse_km < ekf.raw_position_rmse_km * 0.5
    assert 1.0 < mean_nees < 10.0

    # Ensemble NEES across multiple noise seeds should center near n_x = 4.0
    ensemble_nees: list[float] = []
    for s in range(10):
        m = simulate_polar_measurements(
            truth=truth,
            dt_s=dt_s,
            range_sigma_km=range_sigma_km,
            bearing_sigma_rad=bearing_sigma_rad,
            seed=s,
        )
        r = run_orbit_ekf(
            truth=truth,
            measurements=m,
            dt_s=dt_s,
            mu_km3_s2=EARTH.mu_km3_s2,
            range_sigma_km=range_sigma_km,
            bearing_sigma_rad=bearing_sigma_rad,
            process_accel_sigma_km_s2=1e-7,
        )
        ensemble_nees.append(sum(r.nees) / len(r.nees))
    ensemble_mean = sum(ensemble_nees) / len(ensemble_nees)
    assert 2.0 < ensemble_mean < 7.0


def test_socratic_context_packet_productive_failure_guard_and_missions() -> None:
    locked_packet = SocraticContextPacket(
        lab_id="lab-01-orbital-mechanics",
        mission_id="earth-mars-hohmann-budget",
        active_lens="physics",
        productive_failure_committed=False,
        learner_prediction={"predicted_total_dv_km_s": 5.5},
        simulation_state={"mu_sun_km3_s2": SUN.mu_km3_s2},
        ground_truth={"total_dv_km_s": 5.594},
        subskills=[
            SubskillProgress(
                subskill_id="1A.4",
                label="Hohmann transfers",
                level=2,
                lens="physics",
            )
        ],
        sources=[
            AuthoritativeSource(
                title="Basics of Space Flight",
                author_or_org="NASA / JPL",
                url="https://science.nasa.gov/learn/basics-of-space-flight/",
                kind="handbook",
            )
        ],
        prompt_question="Why does raising aphelion reduce arrival speed?",
    )
    locked_md = export_socratic_markdown(locked_packet)
    assert "LOCKED until learner commits a prediction" in locked_md
    assert "5.594" not in locked_md

    mars_outcome = evaluate_mars_hohmann_mission(
        predicted_total_dv_km_s=5.6,
        predicted_transfer_days=259.0,
        committed=True,
    )
    assert mars_outcome.passed
    unlocked_md = export_socratic_markdown(mars_outcome.packet)
    assert "5.59" in unlocked_md
    assert "NASA / JPL" in unlocked_md

    ekf_outcome = evaluate_noisy_orbit_ekf_mission(committed=True)
    assert ekf_outcome.passed
    ekf_md = export_socratic_markdown(ekf_outcome.packet)
    assert "Cross-Lab Bridges" in ekf_md
    assert "f1-strategy-engine" in ekf_md
    assert "ch2-pace" in ekf_md

"""Behavioral and physical verification tests for Lab 1 (orbits, EKF, and learning contracts)."""

import json
import math
from pathlib import Path

import numpy as np
import pytest

from spacelab.learning import (
    AuthoritativeSource,
    SocraticContextPacket,
    SubskillProgress,
    export_socratic_markdown,
)
from spacelab.orbits import (
    EARTH,
    G0_KM_S2,
    MARS,
    SUN,
    PolarMeasurement,
    State2D,
    default_initial_covariance,
    eccentricity_magnitude,
    evaluate_mars_hohmann_mission,
    evaluate_noisy_orbit_ekf_mission,
    hohmann_transfer,
    orbital_period,
    propagate_rk4,
    propagate_verlet,
    propellant_mass_fraction,
    run_orbit_ekf,
    sample_initial_estimate,
    simulate_polar_measurements,
    solve_kepler_equation,
    specific_angular_momentum,
    specific_orbital_energy,
    tsiolkovsky_delta_v,
    vis_viva_speed,
)

PARITY_FIXTURE_PATH = Path(__file__).parent / "parity_fixture.json"


def test_verlet_and_rk4_conserve_energy_and_angular_momentum() -> None:
    a_km = 15000.0
    ecc = 0.5
    r_perigee = a_km * (1.0 - ecc)
    assert r_perigee > EARTH.radius_km + 500.0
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
        max_rel_e = max(
            abs(specific_orbital_energy(st, EARTH.mu_km3_s2) - e0) / abs(e0) for st in traj
        )
        max_rel_h = max(abs(specific_angular_momentum(st) - h0) / abs(h0) for st in traj)
        assert max_rel_e < 2e-5
        assert max_rel_h < 1e-7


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


@pytest.mark.parametrize("ecc", [0.0, 0.2, 0.7, 0.9, 0.999999])
def test_kepler_equation_round_trip(ecc: float) -> None:
    for mean_anom in (-1.3, -1e-16, 0.0, 1e-10, 0.45, 2.7, 5.9, 8.1):
        e_anom = solve_kepler_equation(mean_anom, ecc)
        recovered_m = e_anom - ecc * math.sin(e_anom)
        assert recovered_m == pytest.approx(mean_anom, abs=1e-11)

    e_parab = solve_kepler_equation(1e-10, 0.999999)
    assert abs((e_parab - 0.999999 * math.sin(e_parab)) - 1e-10) < 1e-15


def test_tsiolkovsky_rocket_equation_independent_truth_and_boundaries() -> None:
    isp = 350.0
    # Independent analytical identity: when m0 / mf = e, delta_v equals Isp * g0 exactly
    assert tsiolkovsky_delta_v(isp_s=isp, m0_kg=math.e * 100.0, mf_kg=100.0) == pytest.approx(
        isp * G0_KM_S2, rel=1e-12
    )

    dv = 5.6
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


def test_ekf_variational_stm_blackout_psd_and_calibration() -> None:
    a_km = 16000.0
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
    assert any(not m.visible for m in measurements)
    assert any(m.visible for m in measurements)

    init_est, init_cov = sample_initial_estimate(truth[0], seed=42)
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
    assert ekf.position_rmse_km < ekf.raw_position_rmse_km * 0.75

    # Covariance matrices must remain symmetric and positive definite everywhere
    for cov in ekf.covariances:
        assert np.allclose(cov, cov.T, atol=1e-12)
        eigvals = np.linalg.eigvalsh(cov)
        assert float(eigvals.min()) > 0.0

    # Covariance position trace must grow during horizon blackout prediction steps
    grew_during_blackout = any(
        not measurements[k].visible
        and float(np.trace(ekf.covariances[k][0:2, 0:2]))
        > float(np.trace(ekf.covariances[k - 1][0:2, 0:2]))
        for k in range(1, len(measurements))
    )
    assert grew_during_blackout

    # 30-seed ensemble NEES centers near n_x = 4.0 and sabotaged R collapses NEES > 10
    ensemble_nees: list[float] = []
    sabotage_nees: list[float] = []
    for s in range(30):
        m = simulate_polar_measurements(
            truth=truth,
            dt_s=dt_s,
            range_sigma_km=range_sigma_km,
            bearing_sigma_rad=bearing_sigma_rad,
            seed=s,
        )
        i_est, i_cov = sample_initial_estimate(truth[0], seed=s)
        r = run_orbit_ekf(
            initial_state=i_est,
            initial_cov=i_cov,
            measurements=m,
            dt_s=dt_s,
            mu_km3_s2=EARTH.mu_km3_s2,
            range_sigma_km=range_sigma_km,
            bearing_sigma_rad=bearing_sigma_rad,
            process_accel_sigma_km_s2=1e-7,
            truth=truth,
        )
        ensemble_nees.append(sum(r.nees) / len(r.nees))
        if s < 5:
            sab = run_orbit_ekf(
                initial_state=i_est,
                initial_cov=i_cov,
                measurements=m,
                dt_s=dt_s,
                mu_km3_s2=EARTH.mu_km3_s2,
                range_sigma_km=range_sigma_km,
                bearing_sigma_rad=bearing_sigma_rad,
                process_accel_sigma_km_s2=1e-7,
                filter_r_scale=0.06,
                truth=truth,
            )
            sabotage_nees.append(sum(sab.nees) / len(sab.nees))
    ensemble_mean = sum(ensemble_nees) / len(ensemble_nees)
    assert 3.0 < ensemble_mean < 5.2
    assert (sum(sabotage_nees) / len(sabotage_nees)) > 15.0


def test_ekf_wraps_azimuth_across_pi_branch_cut() -> None:
    dt_s = 20.0
    state = State2D(x_km=-12000.0, y_km=50.0, vx_km_s=0.0, vy_km_s=-5.5)
    # Station at (-R_E, 0) puts satellite near dx < 0, dy ~ +50:
    # azimuth near +pi while measurement sits near -pi.
    meas = [
        PolarMeasurement(
            t_s=0.0,
            station_x_km=-EARTH.radius_km,
            station_y_km=0.0,
            visible=True,
            range_km=5622.0,
            bearing_rad=math.pi - 0.01,
        ),
        PolarMeasurement(
            t_s=dt_s,
            station_x_km=-EARTH.radius_km,
            station_y_km=0.0,
            visible=True,
            range_km=5622.0,
            bearing_rad=-math.pi + 0.02,
        ),
    ]
    res = run_orbit_ekf(
        initial_state=state,
        initial_cov=default_initial_covariance(),
        measurements=meas,
        dt_s=dt_s,
        mu_km3_s2=EARTH.mu_km3_s2,
        range_sigma_km=25.0,
        bearing_sigma_rad=0.002,
    )
    assert abs(res.estimates[1].y_km) < 200.0


def test_matches_golden_cross_language_fixture() -> None:
    data = json.loads(PARITY_FIXTURE_PATH.read_text())
    init_list = data["ekf"]["initialEst"]
    init_state = State2D(init_list[0], init_list[1], init_list[2], init_list[3])
    init_cov = np.array(data["ekf"]["initialCov"], dtype=np.float64).reshape((4, 4))
    truth = [State2D(*row) for row in data["ekf"]["truth"]]
    meas = [
        PolarMeasurement(
            t_s=o["tS"],
            station_x_km=o["stationXKm"],
            station_y_km=o["stationYKm"],
            visible=o["visible"],
            range_km=o["rangeKm"],
            bearing_rad=o["bearingRad"],
        )
        for o in data["ekf"]["observations"]
    ]
    res = run_orbit_ekf(
        initial_state=init_state,
        initial_cov=init_cov,
        measurements=meas,
        dt_s=data["ekf"]["dtS"],
        mu_km3_s2=data["ekf"]["muKm3S2"],
        range_sigma_km=data["ekf"]["rangeSigmaKm"],
        bearing_sigma_rad=data["ekf"]["bearingSigmaRad"],
        process_accel_sigma_km_s2=data["ekf"]["processAccelSigmaKmS2"],
        truth=truth,
    )
    assert res.estimates[-1].x_km == pytest.approx(data["ekf"]["estFinal"][0], abs=1e-9)
    assert res.position_rmse_km == pytest.approx(data["ekf"]["positionRmseKm"], abs=1e-9)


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
    assert "f1-strategy-lab" in ekf_md

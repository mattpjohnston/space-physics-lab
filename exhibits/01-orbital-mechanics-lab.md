# Exhibit 1 — Orbital Mechanics & Mission Budget Lab

## End State
An interactive orbital mechanics and spacecraft mission-design lab built on **NASA/JPL solar system constants, JPL Horizons ephemerides, and NAIF SPICE geometry** where visitors can enter through any of three lenses:
* `[Physics]` Conservation of energy and angular momentum, inverse-square gravity, vis-viva equation, and symplectic vs. non-symplectic numerical integration.
* `[Space]` Hohmann and patched-conic interplanetary transfers, launch windows, Tsiolkovsky propellant mass fractions, and coupled $\Delta v$ / mass budgets.
* `[ML/Estimation]` Extended Kalman Filter (EKF) orbit determination from noisy polar range/bearing measurements (Joseph covariance form + NEES calibration), plus optional neural trajectory surrogates once the physics & estimation baselines are verified.

## Original Archives & Authoritative Sources
* **Data:** NASA/JPL Planetary Fact Sheets, **JPL Horizons** (`astroquery`), and **NAIF SPICE kernels** (`spiceypy`) for Earth–Moon and Earth–Mars transfer geometry.
* **Sources:** MIT OCW `16.346` *Astrodynamics* & `8.01` *Classical Mechanics*; NASA/JPL *Basics of Space Flight*; Howard Curtis, *Orbital Mechanics for Engineering Students*; George Sutton & Oscar Biblarz, *Rocket Propulsion Elements*; John R. Taylor, *An Introduction to Error Analysis*; Dan Simon, *Optimal State Estimation*.

## Non-ML Physics & Estimation Baseline (Milestone A — Implemented in `spacelab.orbits`)
1. Implement pure two-body physics (`State2D`, `CelestialBody`, vis-viva, orbital period, Newton-Raphson Kepler solver) and compare **symplectic Velocity Verlet** against **RK4** on energy and angular momentum conservation over multi-orbit eccentric trajectories.
2. Compute exact Hohmann transfers (e.g., Earth→Mars heliocentric `~5.59 km/s` total $\Delta v$, `~258.9 days`) and couple them to Tsiolkovsky propellant mass fractions.
3. Build a Joseph-form **Extended Kalman Filter (`run_orbit_ekf`)** that fuses noisy range/bearing radar/DSN measurements and tracks uncertainty honestly via Normalized Estimation Error Squared (NEES).

## Productive Failure Missions
* **Mission 1A (Mars Transfer Budget):** Predict the Earth→Mars Hohmann $\Delta v$ and transfer duration *before* running `hohmann_transfer`, then inspect how specific impulse ($I_{sp}$) drives propellant mass fraction exponentially.
* **Mission 1B (Noisy DSN Orbit Determination):** Observe raw polar tracking errors on an eccentric Earth orbit, predict whether an EKF halves position RMSE while keeping NEES calibrated, and test sensor-noise assumptions.

## Milestones
* **M1 (Physics & EKF baseline):** `spacelab.orbits` verified with conservation, NASA/Curtis Hohmann benchmarks, Tsiolkovsky round-trips, and calibrated EKF tests (`ruff`, `ty`, `pytest`).
* **M2 (Real Horizons/SPICE ingestion):** Pull real Earth/Mars/Moon ephemerides via JPL Horizons/SPICE and compare patched-conic approximations against full N-body trajectories.
* **M3 (Web exhibit):** 60 fps browser orbit propagator, porkchop transfer plotter, and live EKF covariance ellipse visualizer with `SocraticContextPacket` export.

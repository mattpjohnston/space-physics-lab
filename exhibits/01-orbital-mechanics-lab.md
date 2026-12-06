# Exhibit 1 | Orbital Mechanics and Mission Budget Lab

## End State

An interactive orbital mechanics and state-estimation lab built on NASA/JPL planetary constants where learners explore through four complementary angles:

- **Space:** Hohmann transfer ellipses, departure and arrival delta-v budgets, and Tsiolkovsky propellant mass fractions.
- **Physics:** Conservation of specific mechanical energy and angular momentum comparing symplectic Velocity Verlet against RK4.
- **Scientific ML & Estimation:** Joseph-form Extended Kalman Filter (EKF) tracking through rotating-Earth horizon blackouts, plus NEES calibration diagnostics.
- **Python & Code:** Typed pure Python modules (`src/spacelab/orbits/`) verified against TypeScript browser code via JSON parity fixtures.

## Authoritative Sources

- **Constants & Data:** NASA/JPL Planetary Fact Sheets (`SUN`, `EARTH`, `MOON`, `MARS`) and planned JPL Horizons / NAIF SPICE ephemeris checks.
- **References:** MIT OCW `16.346` *Astrodynamics* & `8.01` *Classical Mechanics*; NASA/JPL *Basics of Space Flight*; Howard Curtis, *Orbital Mechanics for Engineering Students*; Sutton & Biblarz, *Rocket Propulsion Elements*; Dan Simon, *Optimal State Estimation*.

## Implemented Baseline (`spacelab.orbits`)

1. Pure two-body dynamics (`State2D`, `CelestialBody`, vis-viva, orbital period, Halley's cubic Kepler solver) comparing Velocity Verlet against RK4 energy and angular momentum drift over multi-orbit loops.
2. Analytic Hohmann transfer budgets (Earth to Mars ~5.594 km/s total delta-v, ~258.9 days) coupled with Tsiolkovsky propellant mass fractions.
3. Topocentric rotating-Earth surface radar simulator (5-degree horizon elevation mask causing ~44% measurement blackout) feeding a Joseph-form EKF with joint 4x4 RK4 variational state-transition matrix propagation and Normalized Estimation Error Squared (NEES) monitoring (~4.0 calibrated baseline, >40 under overconfident `filter_r_scale = 0.06` sabotage).

## Learning Sequence

- **Step 01 (Predict before seeing):** Commit an honest delta-v and travel-days estimate for an Earth-to-Mars transfer before unlocking solver numbers.
- **Step 02 to 03 (Gravity well & rocket equation):** Vary target orbit radius and engine specific impulse (`Isp`) with an optional `Plain English` or `Engineer` depth toggle.
- **Step 04 to 05 (Topocentric radar & sabotage):** Inspect horizon blackout gaps on the 3D globe, then compress assumed noise covariance `R` by `0.06x` to witness NEES divergence firsthand.

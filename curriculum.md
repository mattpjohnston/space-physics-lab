# First-Principles Space, Physics & ML Socratic Curriculum

Designed for the `socratic-tutor` skill (levels `0–5`, target `4/5` independent mastery per subskill) and tagged with **3 Entry Lenses** so learners can follow either a single lens or the full integrated arc:
* `[Physics]` First-principles physics & mathematical derivations
* `[Space]` Orbital flight, spacecraft engineering, planetary science & instrumentation
* `[ML/Estimation]` State estimation, Bayesian inference, scientific ML & honest verification

## How to Run a Session
1. Pick any module (or filter to one Entry Lens) and paste its **Start prompt** into chat, or export a `SocraticContextPacket` from code (`spacelab.learning.contracts.export_socratic_markdown`).
2. At the end of a session, type `save state` and paste the compact block under that module's **Saved State** heading so the next session can pick up with `resume from:`.

---

## Module 1 — Exhibit 1: Orbital Mechanics & Mission Budget Lab
*Goal: Master two-body mechanics, numerical conservation, interplanetary $\Delta v$ budgets, and Kalman orbit determination.*

* **Start prompt (Part A — Physics & Spaceflight):**
  `Tutor me from first principles on Orbital Mechanics & Mission Budgets (Module 1A of space-ml-lab): inverse-square gravity, vis-viva energy conservation, symplectic Verlet vs. RK4 integration, Kepler's equation, Hohmann transfers, and the Tsiolkovsky rocket equation.`
* **Start prompt (Part B — Estimation & Uncertainty):**
  `Tutor me from first principles on Orbit Determination & Extended Kalman Filtering (Module 1B): propagating covariance through nonlinear gravity, polar range/bearing measurement Jacobians, Joseph-form covariance updates, and NEES filter calibration.`

### Subskills (Levels 0–5)
* `1A.1` `[Physics]` Inverse-square gravity, specific orbital energy $\varepsilon$, and angular momentum conservation $h$
* `1A.2` `[Physics]` Vis-viva equation, Kepler's equation ($M = E - e \sin E$), and orbital periods
* `1A.3` `[Physics]` Symplectic integrators (Velocity Verlet) vs. RK4 and long-horizon energy drift
* `1A.4` `[Space]` Hohmann transfer orbits, $\Delta v$ budgets, and phase-angle transfer windows (Earth→Mars / Earth→Moon)
* `1A.5` `[Space]` Tsiolkovsky rocket equation, specific impulse $I_{sp}$, and exponential propellant mass fraction
* `1B.1` `[ML/Estimation]` Nonlinear state & covariance propagation with the two-body gravity gradient Jacobian
* `1B.2` `[ML/Estimation]` Polar range/bearing measurement linearization, angle wrapping, and Joseph-form EKF updates
* `1B.3` `[ML/Estimation]` Filter consistency verification using Normalized Estimation Error Squared (NEES) and RMSE vs. raw measurements

### Saved State
*(Not started yet — paste `save state` block here after your first session.)*

---

## Module 2 — Exhibit 2: Alien Sky Lab (JWST Exoplanets)
*Goal: Master light, molecular spectroscopy, radiative transfer, and Simulation-Based Inference.*

* **Start prompt (Part A — Physics & Space):**
  `Tutor me from first principles on Exoplanet Transmission Spectroscopy (Module 2A): blackbody radiation, transit geometry, atmospheric scale height, Beer-Lambert optical depth, and the clouds-vs-composition degeneracy.`
* **Start prompt (Part B — ML & Inverse Problems):**
  `Tutor me from first principles on Bayesian Atmospheric Retrieval & Simulation-Based Inference (Module 2B): MCMC vs. amortized Normalizing Flows, neural physics surrogates, and simulation-based calibration (SBC).`

### Subskills (Levels 0–5)
* `2A.1` `[Physics]` Photons, wavelength/frequency, infrared blackbody radiation & stellar flux
* `2A.2` `[Space]` Transit geometry, orbital mechanics, and transit depth $(R_p/R_*)^2$
* `2A.3` `[Physics]` Atmospheric scale height $H = k_B T / (\mu g)$ and why hotter/lighter atmospheres give larger signals
* `2A.4` `[Physics]` Molecular absorption ($\text{H}_2\text{O}, \text{CO}_2, \text{CH}_4, \text{SO}_2$) & Beer-Lambert optical depth ($e^{-\tau}$)
* `2A.5` `[Space]` Observational systematics: limb darkening, detector `1/f` noise, and starspot contamination
* `2B.1` `[ML/Estimation]` Inverse problems & physical degeneracies (clouds/haze vs. metallicity vs. reference radius)
* `2B.2` `[ML/Estimation]` Neural surrogate emulators for radiative transfer & out-of-distribution bounds
* `2B.3` `[ML/Estimation]` Simulation-Based Inference (Normalizing Flows / NPE) & calibration verification (SBC rank histograms)

### Saved State
*(Not started yet.)*

---

## Module 3 — Exhibit 3: Living Moon & Mars Geology Lab
*Goal: Master planetary surface processes, polar illumination geometry, remote sensing, and uncertainty-aware geospatial vision.*

* **Start prompt (Part A — Planetary Science & Physics):**
  `Tutor me from first principles on Lunar & Martian Surface Science (Module 3A): impact crater scaling and surface chronology, solar incidence and polar cold-trap thermal physics, and mineral reflectance spectroscopy.`
* **Start prompt (Part B — Geospatial ML & Safe Landing):**
  `Tutor me from first principles on Crater Morphometry & Autonomous Terrain Relative Navigation (Module 3B): out-of-region domain shift across lighting angles, deterministic slope/hazard baselines vs. segmentation CNNs, and epistemic uncertainty.`

### Subskills (Levels 0–5)
* `3A.1` `[Space]` Impact cratering physics, depth-to-diameter scaling, and crater-counting surface age dating
* `3A.2` `[Physics]` Solar illumination geometry, SPICE incidence/emission angles, and lunar polar cold traps
* `3A.3` `[Space]` Planetary regolith, lunar highlands vs. maria basalts, and Martian clay/sulfate aqueous mineralogy
* `3A.4` `[Physics]` Reflectance spectroscopy and classical spectral band-depth indices
* `3B.1` `[ML/Estimation]` Deterministic DEM hazard baselines (slope, roughness, shadow persistence) vs. learned vision models
* `3B.2` `[ML/Estimation]` Out-of-region & low-sun-angle generalization + epistemic uncertainty for Terrain Relative Navigation (TRN)

### Saved State
*(Not started yet.)*

---

## Module 4 — Exhibit 4: Spacecraft Attitude & Control Sandbox
*Goal: Master 3D rigid-body rotation, quaternions, feedback stability, MEKF estimation, and ML control safety limits.*

* **Start prompt (Part A — Dynamics & Feedback Control):**
  `Tutor me from first principles on Spacecraft Attitude Dynamics & Control (Module 4A): inertia tensors, Euler's rotational equations, the Dzhanibekov instability, quaternions vs. Euler angles, and PID vs. LQR under reaction-wheel saturation.`
* **Start prompt (Part B — Estimation & RL Safety Stress-Test):**
  `Tutor me from first principles on Multiplicative EKF (MEKF) & Safe Control (Module 4B): quaternion error-state filtering with gyro drift, and why unconstrained RL policies can reward-hack or violate stability margins compared to LQR.`

### Subskills (Levels 0–5)
* `4A.1` `[Physics]` Inertia tensors, principal axes, and torque-free Euler equations (Dzhanibekov intermediate-axis instability)
* `4A.2` `[Space]` Unit quaternions ($SO(3)$) kinematics and avoiding gimbal lock
* `4A.3` `[Physics]` Feedback control basics: stability, damping, overshoot, PID, and state-space LQR
* `4A.4` `[Space]` Actuator physics: reaction-wheel torque/momentum saturation and sensor latency
* `4B.1` `[ML/Estimation]` Multiplicative EKF (MEKF) fusing noisy rate gyros and star trackers
* `4B.2` `[ML/Estimation]` RL vs. LQR safety stress-testing: reward hacking, OOD inertia shift, and STPA hazard bounds

### Saved State
*(Not started yet.)*

---

## Phase-2 Deep-Space Modules (5–8)

### Module 5 — Exhibit 5: 3D Living Sun & Storm Forecaster (SDO + STEREO)
* **Start prompt (Part A):** `Tutor me from first principles on Solar Physics & Space Weather (Module 5A): optically thin EUV emission, frozen-in magnetic fields, Zeeman magnetograms, magnetic reconnection, and southward IMF Bz.`
* **Start prompt (Part B):** `Tutor me from first principles on Physics-Informed 3D NeRFs (SuNeRF) and Out-of-Time Space-Weather Forecasting (Module 5B).`
* **Subskills (`0–5`):** `5A.1` `[Physics]` Solar layers & optically thin EUV; `5A.2` `[Physics]` Plasma & Alfvén's frozen-in theorem; `5A.3` `[Physics]` Zeeman magnetograms; `5A.4` `[Space]` Flares, CMEs & reconnection; `5A.5` `[Space]` L1 solar wind & $B_z$ coupling; `5B.1` `[ML/Estimation]` Volume rendering & `SuNeRF`; `5B.2` `[ML/Estimation]` Chronological flare evaluation & proper scoring rules (Brier/BSS/TSS).

### Module 6 — Exhibit 6: Image a Black Hole (EHT M87* & Sgr A*)
* **Start prompt (Part A):** `Tutor me from first principles on Radio Interferometry & Black Hole Shadows (Module 6A): diffraction limit lambda/D, Van Cittert-Zernike theorem, Earth-rotation synthesis, closure phases, and photon rings.`
* **Start prompt (Part B):** `Tutor me from first principles on Ill-Posed Inverse Problems & Probabilistic Black Hole Imaging (Module 6B): CLEAN, RML, GRMHD PCA priors (PRIMO), and diffusion posterior uncertainty.`
* **Subskills (`0–5`):** `6A.1` `[Physics]` Diffraction $\lambda/D$; `6A.2` `[Physics]` 2D Fourier transforms & Van Cittert-Zernike; `6A.3` `[Space]` Earth-rotation `(u, v)` coverage; `6A.4` `[Space]` Atmospheric corruption & closure invariants; `6A.5` `[Physics]` Schwarzschild/Kerr photon sphere & shadow; `6B.1` `[ML/Estimation]` CLEAN vs. RML; `6B.2` `[ML/Estimation]` `PRIMO` priors & posterior uncertainty maps.

### Module 7 — Exhibit 7: Spacetime Chirp Lab (LIGO / Virgo)
* **Start prompt:** `Tutor me from first principles on Gravitational Wave Detection & Parameter Estimation (Module 7): strain h, inspiral chirp mass, whitening & Q-transforms, matched filtering, Gravity Spy glitches, and DINGO neural posterior estimation.`
* **Subskills (`0–5`):** `7.1` `[Physics]` Strain $h=\Delta L/L$ & Michelson interferometry; `7.2` `[Physics]` Binary inspiral & chirp mass $\mathcal{M}_c$; `7.3` `[ML/Estimation]` PSD, whitening & Q-transforms; `7.4` `[ML/Estimation]` Optimal matched filtering & H1/L1/V1 triangulation; `7.5` `[ML/Estimation]` Gravity Spy CNN glitches; `7.6` `[ML/Estimation]` `DINGO` normalizing flows vs. Bilby/MCMC.

### Module 8 — Exhibit 8: Dark Matter Einstein-Ring Lab (JWST / HST / Euclid)
* **Start prompt:** `Tutor me from first principles on Strong Gravitational Lensing & Dark Matter (Module 8): light deflection, thin-lens equation, Einstein radius, SIS/NFW halos, substructure perturbations, and neural lens inversion.`
* **Subskills (`0–5`):** `8.1` `[Physics]` Relativistic deflection & thin-lens equation; `8.2` `[Space]` Cosmological angular diameter distances & Einstein radius $\theta_E$; `8.3` `[Physics]` SIS/NFW mass profiles, critical curves & caustics; `8.4` `[Space]` Detecting dark-matter subhalos via arc perturbations; `8.5` `[ML/Estimation]` Differentiable ray-tracing & neural lens inversion with sim-to-real checks.

# Space, Physics & Engineering Lab (`space-physics-lab`)

An open, modular interactive lab built on **real space mission archives**, teaching first-principles physics, spaceflight engineering, planetary science, and scientific ML through hands-on experiments.

> **Three Entry Lenses — take only what you want:**
> * **`[Physics]`** Learn core physics (mechanics, thermodynamics, waves, optics, estimation) from first principles with real space systems as the concrete playground.
> * **`[Space]`** Explore orbital transfers, planetary geology, exoplanets, solar storms, and black holes using original NASA/ESA/JPL data.
> * **`[ML/Estimation]`** Understand where classical physics + Kalman/Bayesian inference beat black-box ML—and where neural surrogates, vision models, and Normalizing Flows genuinely earn their keep.

Every exhibit follows three rules:
1. **Productive Failure first:** Commit to a prediction or mission decision *before* seeing the equations or simulator verdict.
2. **Physics first, ML second:** Build and verify a real non-ML physical and estimation baseline on original mission data before adding ML, and visualize uncertainty honestly.
3. **Socratic `learn -> build` loop:** Pair every module with the [`curriculum.md`](./curriculum.md) subskill map (`0–5` mastery) and the shared `SocraticContextPacket` contract (`src/spacelab/learning/contracts.py`) for Socratic tutoring and FSRS retention.

---

## Roadmap: Core 4 Tasting Menu + 4 Phase-2 Deep-Space Exhibits

### Core 4 (Broad First-Principles Tour Across Space, Physics & ML)

| # | Exhibit | Lenses | Real Archive Data | Core Physics & Engineering | Honest ML / Estimation Role | Plan |
|---|---|---|---|---|---|---|
| **1** | **Orbital Mechanics & Mission Budget Lab** *(Milestone A Built)* | `[Physics]` `[Space]` `[ML/Estimation]` | **JPL Horizons** + **NAIF SPICE** + NASA/JPL constants | Two-body motion, vis-viva, Kepler eq., symplectic Verlet vs. RK4 conservation, Hohmann transfers, Tsiolkovsky $\Delta v$ | **Extended Kalman Filter (EKF)** on noisy polar tracking (Joseph form + NEES calibration) | [01-orbital-mechanics-lab.md](./exhibits/01-orbital-mechanics-lab.md) |
| **2** | **Alien Sky Lab** *(JWST Exoplanets)* | `[Physics]` `[Space]` `[ML/Estimation]` | **STScI MAST** public JWST NIRSpec/NIRISS (`WASP-39 b`, `K2-18 b`) | Photons, blackbodies, transit depth, scale height, Beer-Lambert radiative transfer ($e^{-\tau}$), starspot contamination | Neural Radiative-Transfer Surrogate + Simulation-Based Inference (**Normalizing Flows** + SBC) | [02-alien-sky-lab.md](./exhibits/02-alien-sky-lab.md) |
| **3** | **Living Moon & Mars Geology Lab** | `[Space]` `[Physics]` `[ML/Estimation]` | **NASA PDS** (`LRO` LOLA/LROC; `MRO` HiRISE/CTX/CRISM) + **ESA PSA** (*Mars Express*, *ExoMars TGO*) | Impact crater chronology, polar shadow illumination geometry, regolith thermals, mineral reflectance spectra | **PyTorch -> ONNX** Crater Morphometry & **Terrain Relative Navigation (TRN)** hazard uncertainty maps | [03-living-moon-mars-geology.md](./exhibits/03-living-moon-mars-geology.md) |
| **4** | **Spacecraft Attitude & Control Sandbox** | `[Physics]` `[Space]` `[ML/Estimation]` | Analytical rigid-body ground truth + open CubeSat benchmarks | $SO(3)$ quaternions, inertia tensors, Dzhanibekov instability, PID vs. LQR, wheel saturation | **Multiplicative EKF (MEKF)** baseline + RL vs. LQR safety & reward-hacking stress test | [04-attitude-control-lab.md](./exhibits/04-attitude-control-lab.md) |

### Phase 2 (Deep-Space & Observational Frontiers)

| # | Exhibit | Real Archive Data | Core Physics | ML Paradigm | Plan |
|---|---|---|---|---|---|
| **5** | **3D Living Sun & Storm Forecaster** | **Stanford JSOC** (SDO AIA/HMI) + STEREO + **NOAA SWPC** | Optically thin plasma, Zeeman magnetograms, magnetic reconnection | Physics-informed `SuNeRF` + chronological flare forecasting | [05-living-sun.md](./exhibits/05-living-sun.md) |
| **6** | **Image a Black Hole** *(EHT M87\* & Sgr A\*)* | **CyVerse EHT** calibrated `(u, v)` visibilities | Wave diffraction ($\lambda/D$), 2D Fourier interferometry, black hole shadows | `PRIMO` + Diffusion/Flow posterior uncertainty maps | [06-black-hole-imaging.md](./exhibits/06-black-hole-imaging.md) |
| **7** | **Spacetime Chirp Lab** *(LIGO / Virgo)* | **GWOSC** open strain HDF5 (`GW150914`, `GW170817`, O4) | Q-transform spectrograms, matched filtering, binary GR inspiral | Gravity Spy CNN glitch classifier + fast `DINGO` SBI | [07-spacetime-chirp.md](./exhibits/07-spacetime-chirp.md) |
| **8** | **Dark Matter Einstein-Ring Lab** | Public **HST / JWST / Euclid** strong lenses | Gravitational lensing, Einstein radius, NFW dark matter halos | Differentiable ray-tracing + neural lens inversion | [08-dark-matter-lensing.md](./exhibits/08-dark-matter-lensing.md) |

---

## Authoritative Open & Canonical Sources

* **Physics & Systems:** OpenStax *University Physics* & *Astronomy 2e*; MIT OCW (`8.01`, `16.346`, `12.400`); John R. Taylor (*Error Analysis*, *Classical Mechanics*); Karl Åström & Richard Murray (*Feedback Systems*); NASA/JPL *Basics of Space Flight*; NASA *Systems Engineering Handbook* (`SP-2016-6105`); Howard Curtis (*Orbital Mechanics*); Sutton & Biblarz (*Rocket Propulsion Elements*); Markley & Crassidis (*Attitude Determination and Control*); Lissauer & de Pater (*Fundamental Planetary Science*); NASA *Lunar Sourcebook*.
* **ML, Estimation & Causal Inference:** Dan Simon (*Optimal State Estimation*); Gareth James et al. (*ISLP*); Blitzstein & Hwang (Harvard Stat 110); Richard McElreath (*Statistical Rethinking*); David MacKay (*Information Theory*); Sutton & Barto (*Reinforcement Learning*); Ivezić et al. (*Statistics, Data Mining, and Machine Learning in Astronomy*); Kaggle Learn micro-courses.

## System Architecture & High-Performance Tech Stack

`space-physics-lab` mirrors the 4-layer, zero-GPU-server architecture of its sibling [`f1-strategy-lab`](https://github.com/mattpjohnston/f1-strategy-lab):

1. **Core Science & Hot Physics (`src/spacelab/` + `web/src/workers/` + future `crates/spacelab-physics-core/`):** Every module starts as strictly typed, verified pure Python (`uv` + `ruff` + `ty` + `pytest`). Interactive browser physics runs in dedicated `Float64Array` Web Workers with zero-copy `Transferable` buffers, graduating compute-heavy loops (`>16 ms`, e.g., 200×200 Lambert porkchop grids, 2D FFT) into dual-target **Rust (`pyo3` + `wasm-bindgen`)** with strict parity tests.
2. **Data Ingestion & Scientific ML Models:** Reproducible archive fetchers (`JPL Horizons`, `NAIF SPICE`, `MAST`, `NASA PDS`, `ESA PSA`, `JSOC`, `GWOSC`) and offline ephemeral-GPU `PyTorch` training (`mlops/`, Phase 2) exported to compact **`.onnx`** weights + static mission bundles hosted on Cloudflare R2.
3. **Modular Learning & Cross-Lab Bridges (`src/spacelab/learning/`):** Shared `SocraticContextPacket`, `SubskillProgress` (0–5), `EntryLens`, and **`CrossLabLink`** contracts enabling Productive Failure gates, FSRS debriefs, future agentic Socratic tutors, and direct topic jumps between `space-physics-lab` and `f1-strategy-lab` (e.g., orbital EKF ↔ F1 Kalman `M1-v2`, Normalizing Flow SBC ↔ F1 ACI/Platt calibration, planetary VLM/CV ↔ F1 tabular ML).
4. **Interactive Web App (`web/`):** **TanStack Start (`@tanstack/react-start`) + React 19 + TypeScript 7 + Modern Layered CSS + Three.js `WebGPURenderer`** deployed via **Cloudflare Workers**, pairing a main-thread `WebGPURenderer` stage (Observatory Dark & Archival Paper Light) with off-thread `Float64Array` physics Workers and lazy-loaded `onnxruntime-web` (WASM SIMD for small MLPs/Flows; debounced WebGPU for vision).

## Local Python & Web Workspaces

```bash
# Python physics & verification
uv sync
uv run ruff check .
uv run ruff format --check .
uv run ty check
uv run pytest -v

# Interactive WebGPU + React 19 lab
cd web
pnpm install
pnpm run dev
pnpm run build && pnpm run lint && pnpm run format:check && pnpm run typecheck && pnpm run test
```

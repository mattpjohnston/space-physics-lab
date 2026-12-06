# Space, Physics & Engineering Lab (`space-physics-lab`)

An open, modular interactive lab built on **real space mission archives**, teaching first-principles physics, spaceflight engineering, planetary science, and scientific ML through hands-on experiments.

> **Three Entry Lenses — take only what you want:**
> * **`[Physics]`** Learn core physics (mechanics, thermodynamics, waves, optics, estimation) from first principles with real space systems as the concrete playground.
> * **`[Space]`** Explore orbital transfers, planetary geology, exoplanets, solar storms, and black holes using original NASA/ESA/JPL data.
> * **`[ML/Estimation]`** Understand where classical physics + Kalman/Bayesian inference beat black-box ML—and where neural surrogates, vision models, and Normalizing Flows genuinely earn their keep.

Every exhibit follows three rules:
1. **Productive Failure first:** Commit to a prediction or mission decision *before* seeing the equations or simulator verdict.
2. **Physics first, ML second:** Build and verify a real non-ML physical and estimation baseline on original mission data before adding ML, and visualize uncertainty honestly.
3. **Socratic `learn -> build` loop:** Pair each module with its active subskill map (`0–5` mastery) and the shared `SocraticContextPacket` contract (`src/spacelab/learning/contracts.py`) for Socratic tutoring and FSRS retention.

---

## Implemented Lab & Roadmap

- **Implemented — Lab 1: Orbital Mechanics & Mission Budget Lab** ([01-orbital-mechanics-lab.md](./exhibits/01-orbital-mechanics-lab.md)): Two-body motion, vis-viva, Kepler's eq., symplectic Verlet vs. RK4 conservation, Hohmann transfers, Tsiolkovsky $\Delta v$, and Joseph-form EKF on noisy polar tracking.
- **Planned Roadmap (Labs 2–8):** Tracked on the **[Principia — Interactive Labs Project Board](https://github.com/users/mattpjohnston/projects/1)** (including [Lab 2: Alien Sky JWST](https://github.com/mattpjohnston/space-physics-lab/issues/3), [Lab 3: Living Moon & Mars Geology](https://github.com/mattpjohnston/space-physics-lab/issues/4), and [Labs 4–8](https://github.com/mattpjohnston/space-physics-lab/issues/6)).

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

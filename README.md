# Space, Physics & Engineering Lab (`space-physics-lab`)

An open interactive lab built on NASA, ESA, and JPL solar system constants that teaches first-principles physics, spaceflight engineering, planetary science, and scientific machine learning through live experiments.

## Entry Tracks

Pick the angle that fits your background:

- **Space & Astrodynamics:** Orbital transfers, launch windows, propellant budgets, and solar gravity wells on NASA/JPL planetary constants.
- **Classical Physics:** Conservation of mechanical energy and angular momentum across symplectic integrators (`Velocity Verlet` vs `RK4`).
- **Scientific ML & Estimation:** Extended Kalman Filtering with rotating-Earth horizon blackouts, Joseph covariance updates, and NEES calibration diagnostics.
- **Python & Simulation:** Strictly typed pure Python reference physics verified against Float64 Web Workers.

Every exhibit follows three core principles:

1. **Predict before seeing:** Commit to a quantitative estimate before unlocking the trajectory solver or simulation ground truth.
2. **Physics first, ML second:** Verify physical conservation laws and statistical calibration baselines on real mission numbers before adding neural surrogates.
3. **Structured Socratic handoff:** Track module subskill levels (`0-5`) and export `SocraticContextPacket` summaries (`src/spacelab/learning/contracts.py`) across both labs.

## Implemented Lab and Roadmap

- **Implemented | Lab 1: Orbital Mechanics & Mission Budget Lab** ([01-orbital-mechanics-lab.md](./exhibits/01-orbital-mechanics-lab.md)): Two-body motion, vis-viva, Halley Kepler solver, sub-stepped Velocity Verlet vs RK4 conservation, Hohmann transfers, Tsiolkovsky propellant budgets, and rotating-Earth topocentric Joseph-form EKF with NEES consistency checks.
- **Planned Roadmap (Labs 2 to 8):** Tracked on the [Principia Interactive Labs Project Board](https://github.com/users/mattpjohnston/projects/1), including [Lab 2: Alien Sky JWST](https://github.com/mattpjohnston/space-physics-lab/issues/3), [Lab 3: Living Moon & Mars Geology](https://github.com/mattpjohnston/space-physics-lab/issues/4), and [Labs 4 to 8](https://github.com/mattpjohnston/space-physics-lab/issues/6).

## Authoritative Open and Canonical Sources

- **Physics & Systems:** OpenStax *University Physics* & *Astronomy 2e*; MIT OCW (`8.01`, `16.346`, `12.400`); John R. Taylor (*Error Analysis*, *Classical Mechanics*); Karl Astrom & Richard Murray (*Feedback Systems*); NASA/JPL *Basics of Space Flight*; NASA *Systems Engineering Handbook* (`SP-2016-6105`); Howard Curtis (*Orbital Mechanics for Engineering Students*); Sutton & Biblarz (*Rocket Propulsion Elements*).
- **Estimation & Scientific ML:** Dan Simon (*Optimal State Estimation*); Gareth James et al. (*ISLP*); Blitzstein & Hwang (Harvard Stat 110); Richard McElreath (*Statistical Rethinking*); David MacKay (*Information Theory*); Sutton & Barto (*Reinforcement Learning*); Ivezic et al. (*Statistics, Data Mining, and Machine Learning in Astronomy*).

## System Architecture and Tech Stack

`space-physics-lab` complements the architecture of its sibling [`f1-strategy-lab`](https://github.com/mattpjohnston/f1-strategy-lab):

1. **Core Science & Browser Workers (`src/spacelab/` + `web/src/workers/`):** Modules start as typed pure Python (`uv`, `ruff`, `ty`, `pytest`) backed by JSON parity tests. Browser simulations run off the main thread in `Float64Array` Web Workers using zero-copy transferable buffers.
2. **Data Ingestion & Scientific ML:** Archive fetchers (`JPL Horizons`, `NAIF SPICE`, `MAST`, `NASA PDS`) and planned offline GPU surrogates (Phase 2) designed to pair calibrated physical priors with `.onnx` inference in the browser.
3. **Learning Contracts (`src/spacelab/learning/`):** Shared `SocraticContextPacket`, `SubskillProgress`, `EntryLens`, and `CrossLabLink` types linking orbital EKF calibration directly to F1 online Kalman filtering.
4. **Web App (`web/`):** **TanStack React Start (`@tanstack/react-start`) + React 19 + TypeScript 7 + Layered CSS + Three.js `WebGPURenderer`** targeting Cloudflare Workers, with dark (`#060913`) and paper light (`#f5f2eb`) palettes and a `Plain English` / `Engineer` explanation toggle.

## Local Python and Web Workspaces

```bash
# Python physics and verification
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

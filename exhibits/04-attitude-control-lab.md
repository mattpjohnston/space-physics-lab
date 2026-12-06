# Exhibit 4 — Spacecraft Attitude, Dynamics & Control Sandbox

## End State
An interactive 3D rigid-body dynamics and spacecraft Guidance, Navigation & Control (GNC) lab bridging **classical analytical mechanics** and **modern estimation/control** across three lenses:
* `[Physics]` 3D rigid-body inertia tensors, Euler rotational equations, the **Dzhanibekov (tennis-racket) intermediate-axis instability**, and angular momentum conservation.
* `[Space]` Quaternion kinematics ($SO(3)$ without gimbal lock), star-tracker/gyro sensor fusion, reaction-wheel torque saturation, momentum dumping, and fault-tolerant spacecraft pointing.
* `[ML/Estimation]` Classical **Multiplicative Extended Kalman Filter (MEKF)** attitude estimator first—followed by an honest **RL vs. LQR stress-test** demonstrating reward hacking and stability-margin failures when ML policies replace provable control laws without safety constraints.

## Original Archives & Authoritative Sources
* **Data & Benchmarks:** Exact analytical/numerical Euler rigid-body ground truth + open CubeSat attitude/ADCS telemetry benchmarks.
* **Sources:** John R. Taylor, *Classical Mechanics* (rigid-body chapters); Karl Åström & Richard Murray, *Feedback Systems* (free online); F. Landis Markley & John Crassidis, *Fundamentals of Spacecraft Attitude Determination and Control*; Richard Sutton & Andrew Barto, *Reinforcement Learning* (free online); Nancy Leveson, *Engineering a Safer World* (STAMP/STPA safety constraints, free MIT Press PDF).

## Non-ML Baseline (Build First)
1. Implement quaternion algebra and RK4 rigid-body Euler dynamics in Python (`tau = I * omega_dot + omega x (I * omega)`), reproducing the Dzhanibekov intermediate-axis flip and testing torque-free angular momentum / kinetic energy conservation.
2. Implement classical **PID** and **LQR** attitude controllers with realistic actuator saturation (reaction-wheel max torque and momentum storage limits) and sensor latency.
3. Build a **Multiplicative EKF (MEKF)** fusing noisy 3-axis gyro rates (with random-walk bias) and intermittent star-tracker attitude quaternions.

## ML Layer & Verification (Honest Safety Stress-Test)
* **Comparison — PPO/SAC Attitude Policy vs. LQR + MEKF:** Train a compact RL controller in simulation, then evaluate both controllers under **out-of-distribution inertia shifts, sensor delay, and single-wheel degradation**.
* *Check:* Compare settling time, propellant/power cost, and formal Lyapunov/STPA overshoot bounds—making failures of naive RL reward shaping visually inspectable alongside classical control.

## Productive Failure Mission
* *"Detumble a Spinning CubeSat"*: Spin a 3U CubeSat around its intermediate axis, predict which axis stays stable before running the simulation, then tune controller gains or watch a saturated wheel lose attitude lock.

## Milestones
* **M1 (Physics & MEKF check):** Quaternion Euler integrator, Dzhanibekov verification, LQR controller, and MEKF verified in Python.
* **M2 (Safety stress-test):** LQR vs. RL out-of-distribution degradation benchmark exported for browser playback/ONNX.
* **M3 (Web exhibit):** 60 fps 3D spinning spacecraft canvas with live angular-momentum ellipsoid, reaction-wheel saturation bars, and `SocraticContextPacket` diagnostics.

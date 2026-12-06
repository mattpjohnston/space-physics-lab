# Exhibit 2 — 3D Living Sun & Live Solar-Storm Forecaster (NASA SDO + STEREO)

## End State
A live, visually iconic homepage centerpiece combining:
* A **glowing 3D volumetric Sun** (WebGL/WebGPU raymarching) reconstructed from real multi-spacecraft NASA extreme-UV observations—visitors orbit the Sun, slice through erupting coronal loops, scrub through iconic solar storms (including May 2024's AR3664 / Gannon G5 super-storm), and toggle EUV plasma wavelengths against surface magnetic fields.
* A **daily-updating live solar-storm forecaster** pulling fresh NASA SDO magnetic maps and NOAA SWPC solar-wind data, displaying 24-hour M/X-class flare & geomagnetic storm probabilities alongside an honest, public **rolling accuracy scoreboard** comparing past forecasts to what actually happened.

## Original Archives & Ground Truth
* **NASA SDO AIA (10 EUV passbands, 4K, 12 s cadence) & HMI (vector magnetograms, 720 s cadence):** Stanford JSOC (`jsoc.stanford.edu`, `sunpy`) — 100% NASA public domain, zero login.
* **Multi-viewpoint geometry:** STEREO-A EUVI & Solar Orbiter EUI (for true multi-angle 3D reconstruction).
* **Ground truth for forecasting:** GOES X-ray flare catalog + NOAA SWPC / NASA OMNIWeb L1 solar wind ($B_z$, speed, Dst/Kp indices) — public domain, zero login.

## Non-ML Baseline (Build First)
1. Curate a multi-year Solar Cycle 24–25 active-region dataset (SDO/HMI SHARP vector magnetograms + GOES flare labels) with **strict chronological splits** (never leak same-active-region rotations across train/test).
2. Build a classical magnetic-physics flare baseline using established active-region descriptors (total unsigned magnetic flux, polarity inversion line gradient, free magnetic energy proxy) + logistic/gradient-boosted scoring evaluated with True Skill Statistic (TSS) and Brier Skill Score (BSS).
3. Build a classical multi-view coronal loop triangulation / back-projection visualization for a single iconic eruption (e.g., May 2024 AR3664).

## ML Layer & Verification
* **Model 1 — Physics-Informed 3D Neural Radiance Field (`SuNeRF`-style):** Learns a continuous 3D EUV emission density field constrained by optically thin line-of-sight radiative integration across SDO + STEREO viewpoints; bakes compact 3D voxel/tex3D volumes for 60 fps WebGL/WebGPU raymarching. *Check:* Hold out one spacecraft viewpoint (or temporal angle) and measure PSNR/SSIM on the unseen view.
* **Model 2 — Vision/Temporal Flare & Storm Forecaster (CNN/ViT + sequence model):** Predicts 24 h M/X-class flare probability and geomagnetic storm risk from full-disk/SHARP magnetograms + EUV history. *Check:* Must beat both climatology and the non-ML magnetic-descriptor baseline strictly out-of-time on unseen solar rotations (e.g., held-out 2024–2026 Solar Cycle 25 storms) with calibrated reliability curves.

## Milestones
* **M1 (Physics & data):** Pull May 2024 AR3664 SDO/HMI+AIA & STEREO data + build the strict chronological flare-forecast baseline.
* **M2 (3D SuNeRF):** Reconstruct a 3D coronal volume verified on a held-out spacecraft view and render it smoothly in Three.js/WebGL.
* **M3 (Live exhibit):** Automate daily NASA/NOAA fetch + forecast updates with a transparent rolling accuracy scoreboard.

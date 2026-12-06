# Exhibit 1 — Alien Sky Lab (JWST Exoplanet Atmosphere Decoder)

## End State
An interactive browser lab built on real **James Webb Space Telescope (JWST)** exoplanet transit spectra (`WASP-39 b`, `K2-18 b`, `WASP-96 b`, and expanding to public MAST targets) where visitors can:
* Inspect real JWST infrared transmission spectra with published error bars and toggle competing data-reduction / stellar-spot contamination assumptions.
* Drag temperature, cloud-deck, haze, and molecular-abundance sliders ($\text{H}_2\text{O}, \text{CO}_2, \text{CH}_4, \text{SO}_2, \text{CO}, \text{NH}_3$) to watch the predicted spectrum and a **3D exoplanet atmosphere globe** update at **60 fps** via a neural surrogate.
* Click **"Run Neural Retrieval"** to execute an in-browser **Normalizing Flow (Simulation-Based Inference)** model via `onnxruntime-web` in ~50 ms—producing full Bayesian posterior distributions (corner plots + credible intervals) and comparing them against slow ground-truth MCMC/Nested Sampling.

## Original Archives & Ground Truth
* **Data:** STScI MAST public JWST archive (NIRSpec PRISM/G395H, NIRISS SOSS, MIRI LRS) — zero login, public domain after 1-year proprietary window. Start with Early Release Science benchmark **WASP-39 b** (clear $\text{H}_2\text{O}, \text{CO}_2, \text{SO}_2$ detections) and habitable-zone sub-Neptune **K2-18 b** ($\text{CH}_4, \text{CO}_2$, debated DMS).
* **Forward physics ground truth:** Open radiative-transfer codes (`petitRADTRANS` or `POSEIDON`) + published ERS / GO transmission spectra and MCMC posteriors.

## Non-ML Baseline (Build First)
1. Download public JWST reduced/calibrated products from MAST for **WASP-39 b** and **K2-18 b** (and verify against published community reductions like `Eureka!` / `exoTEDRF`).
2. Build a transparent 1D isothermal/pressure-temperature radiative-transfer forward model (`petitRADTRANS` / `POSEIDON`) and run a classical Nested Sampling / MCMC retrieval (`ultranest` / `emcee`) on WASP-39 b to reproduce its headline $\text{CO}_2$ ($4.3\,\mu\text{m}$), $\text{H}_2\text{O}$, and $\text{SO}_2$ detections.
3. Explicitly map parameter degeneracies (cloud-top pressure vs. metallicity vs. reference radius) and stellar-spot contamination (transit light source effect).

## ML Layer & Verification
* **Model 1 — Neural Spectral Surrogate (MLP/ResNet):** Trained on ~100k–250k `petitRADTRANS`/`POSEIDON` forward spectra; exported to ONNX for 60 fps browser sliders. *Check:* Holdout max/median spectral error in ppm well below JWST photon noise (~20–50 ppm).
* **Model 2 — Simulation-Based Inference (Normalizing Flow / Neural Posterior Estimation):** Trained on forward spectra + realistic JWST wavelength-dependent noise; exported to ONNX for ~50 ms in-browser posterior sampling. *Check:* Simulation-Based Calibration (SBC) rank uniformity + direct corner-plot agreement against classical Nested Sampling on real WASP-39 b and K2-18 b data.

## Milestones
* **M1 (Physics check):** Reproduce WASP-39 b and K2-18 b transmission spectra + classical MCMC retrieval baselines in Python.
* **M2 (ML check):** Train surrogate (<10 ppm holdout error) + Normalizing Flow passing SBC and matching Nested Sampling posteriors on WASP-39 b.
* **M3 (Web exhibit):** Ship interactive Alien Sky Lab (3D atmosphere globe, 60 fps sliders, live 50 ms ONNX retrieval, and K2-18 b "stress-test the biosignature" toggle).

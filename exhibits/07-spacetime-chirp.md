# Exhibit 4 (Phase 2) — Spacetime Chirp Lab (LIGO / Virgo)

## End State
An **audio + visual + 3D** gravitational-wave observatory running on real public **LIGO/Virgo** open strain data (`GW150914`, neutron-star merger `GW170817`, and O3/O4 events):
* Visitors inspect real Hanford & Livingston strain waveforms and whitened Q-transform spectrograms, **listen to the actual audio chirp** of colliding black holes, and watch a synchronized 3D binary inspiral & merger.
* Visitors toggle an ML **Glitch Cleaner** (separating instrumental artifacts from real spacetime ripples) and run a **`DINGO`-style Neural Posterior Estimation** model in the browser to infer component masses, spins, and luminosity distance in milliseconds instead of hours.

## Original Archives & Ground Truth
* **Data:** **GWOSC** (Gravitational Wave Open Science Center, `gwosc.org`) open strain HDF5 time series + event catalogs (O1–O4) — Creative Commons open access, zero login, a few MB per event.
* **Glitch taxonomy:** **Gravity Spy** public labeled spectrogram dataset (Zenodo) for instrumental glitch classes (`Blip`, `Koi Fish`, `Scattered Light`, `Whistle`, etc.).
* **Ground truth:** Published LVK Bayesian parameter-estimation posteriors (Bilby/LALInference) + exact General Relativity waveform templates (`IMRPhenom` / `SEOBNR` via `PyCBC` / `bilby`).

## Non-ML Baseline (Build First)
1. Fetch real GWOSC strain for `GW150914` and `GW170817`; compute PSD, whiten, bandpass, and render Q-transform spectrograms + audio chirps.
2. Implement classical matched filtering across a 2D template bank (chirp mass $\mathcal{M}_c$, mass ratio $q$) to recover SNR peaks and H1–L1 arrival time delay.

## ML Layer & Verification
* **Model 1 — Glitch Classifier & Denoiser (CNN / U-Net on Q-transforms):** Trained on Gravity Spy glitches + synthetic GR waveforms injected into real LIGO noise backgrounds. *Check:* False-alarm rate vs. true-signal recovery across held-out observing runs.
* **Model 2 — Fast Neural Posterior Estimation (`DINGO`-style Normalizing Flow):** Trained on simulated binary black hole waveforms embedded in real detector PSD noise; exported to ONNX for instant browser inference. *Check:* Compare posterior contours directly against official LVK Bilby posteriors on real `GW150914` and O3/O4 events + SBC calibration.

## Milestones
* **M1:** Reproducible GWOSC whitening, Q-transform, audio synthesis, and matched-filter SNR on `GW150914` & `GW170817`.
* **M2:** Gravity Spy glitch classifier + calibrated NPE mass/distance inference matching published LVK posteriors.
* **M3:** Interactive audio/spectrogram/3D-inspiral web exhibit with live glitch-cleaning and instant ONNX parameter estimation.

# Exhibit 3 — Living Moon & Mars Geology Lab

## End State
An interactive planetary geology and autonomous landing-safety lab built on **NASA Planetary Data System (PDS)** and **ESA Planetary Science Archive (PSA)** orbital imagery, elevation models, and hyperspectral cubes where visitors can enter through three lenses:
* `[Physics]` Hypervelocity impact crater scaling, thermal/regolith extremes, solar illumination geometry (permanently shadowed polar craters), and mineral reflectance physics.
* `[Space]` Lunar south-pole site selection (ESA Argonaut / Artemis-class landers), crater-counting surface chronology, Martian fluvial/aqueous mineralogy, and ISRU cold-trap prospecting.
* `[ML/Estimation]` Computer vision (`PyTorch` -> `onnxruntime-web`) for automated crater morphometry and **Autonomous Terrain Relative Navigation (TRN)** landing-hazard segmentation with calibrated epistemic uncertainty.

## Original Archives & Authoritative Sources
* **Data:** **NASA PDS** (`LRO` LOLA topography + LROC NAC 0.5 m/px; `MRO` HiRISE, CTX, CRISM) + **ESA Planetary Science Archive (PSA)** (*Mars Express* HRSC/OMEGA, *ExoMars TGO*) + **NAIF SPICE** illumination geometry kernels (`spiceypy`).
* **Sources:** Jack Lissauer & Imke de Pater, *Fundamental Planetary Science*; **NASA *Lunar Sourcebook*** (free PDF); OpenStax *Astronomy 2e*; Kaggle Learn (*Computer Vision*).

## Non-ML Baseline (Build First)
1. Load calibrated LRO LOLA DEM tiles and LROC NAC cutouts using `rasterio` / `pds4-tools`; compute terrain slope, roughness, and solar incidence/shadow maps from SPICE geometry.
2. Implement classical crater-size-frequency distribution (CSFD) counting and deterministic slope/step-height landing hazard rules (no ML).
3. On Mars CRISM/OMEGA spectra, compute classical band-depth mineral indices (hydrated clays, sulfates, iron oxides) before training classifiers.

## ML Layer & Verification
* **Model 1 — Crater Morphometry Detector (CNN/UNet exported to ONNX):** Predict crater rims and depth-to-diameter ratios on LROC/CTX imagery. *Check:* Precision/recall and size-distribution agreement against human-cataloged Apollo/LRO ground truth across unseen lunar maria vs. highlands (testing domain shift!).
* **Model 2 — TRN Landing Hazard Segmentation with Uncertainty:** Outputs per-pixel hazard probability + epistemic uncertainty under changing sun angles. *Check:* Strict out-of-region holdout (train on equator, evaluate on polar low-sun illumination).

## Productive Failure Mission
* *"Survey a Lunar South-Pole Landing Zone"*: Pick a landing ellipse by eye from raw LROC imagery, then reveal the LOLA slope map, winter polar shadow persistence, and TRN uncertainty overlay to see where human intuition misses boulder traps and shadowed craters.

## Milestones
* **M1 (Physics & geometry check):** Real PDS/PSA tile loader + deterministic slope/illumination/band-depth baseline verified in Python.
* **M2 (ML check):** ONNX crater & hazard models evaluated out-of-region across varying solar incidence angles.
* **M3 (Web exhibit):** Interactive 3D lunar/Martian terrain explorer with sun-angle slider, mineral spectrum inspector, and live TRN hazard overlay.

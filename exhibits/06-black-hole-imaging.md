# Exhibit 3 — Image a Black Hole (Event Horizon Telescope M87* & Sgr A*)

## End State
An interactive **Earth-sized virtual radio telescope** built on real **Event Horizon Telescope (EHT)** calibrated interferometric visibility data (`M87*` and `Sgr A*`):
* Visitors see a **spinning 3D Earth** with the real EHT stations (ALMA, APEX, SMT, JCMT, SMA, LMT, IRAM 30m, SPT) linked by glowing baselines, tracing live sparse Fourier `(u, v)` coverage as Earth rotates.
* Visitors **toggle individual telescopes on or off** (e.g., simulate bad weather at the South Pole or Chile) and watch **classical imaging (`CLEAN` / RML)** vs. **ML probabilistic reconstruction (`PRIMO` / Deep Probabilistic Imaging)** rebuild the black hole ring—paired with a **pixel-by-pixel uncertainty / hallucination map** showing what the measurements actually constrain vs. what the learned prior is filling in.

## Original Archives & Ground Truth
* **Data:** Public EHT calibrated visibility packages on **CyVerse Data Commons** (2017 M87\* campaign DOI `10.25739/kat4-na03`; 2018 campaign DOI `10.25739/v7hh-6244`; plus Sgr A\* public releases via EHT Data Products & ALMA Science Portal). Compact files (KBs to MBs). Open research access with facility/paper attribution.
* **Synthetic ground truth (critical control):** Synthetic black hole rings, crescents, double Gaussians, and non-ring "decoy" shapes (e.g., disks or point-source pairs) sampled at the *exact* EHT `(u, v)` coordinates + realistic thermal/phase noise—to prove your ML prior does not hallucinate a ring when the true sky is NOT a ring!

## Non-ML Baseline (Build First)
1. Parse real EHT calibrated `(u, v)` visibility tables (amplitudes, phases, closure phases, closure amplitudes) and reproduce the exact Earth-rotation `(u, v)` tracks from station lat/lon/alt + source RA/Dec.
2. Implement transparent classical forward & inverse Fourier imaging (`eht-imaging` / Regularized Maximum Likelihood with entropy/TV regularizers) directly on real M87\* 2017/2018 visibilities, reproducing the ~42 microarcsecond ring.
3. Run the **decoy test** (non-ring synthetic ground truth through the same `(u, v)` mask) to establish baseline resolution and artifacts.

## ML Layer & Verification
* **Model 1 — Physics-Dictionary Prior (`PRIMO`-style PCA/Autoencoder):** Learned from an ensemble of synthetic GRMHD-inspired black hole & crescent morphologies, fit directly to closure phases and visibility amplitudes.
* **Model 2 — Deep Probabilistic Imaging (Normalizing Flow / Score-Based Diffusion Posterior):** Samples a full distribution of images consistent with the measured `(u, v)` visibilities, outputting mean image + pixelwise standard deviation (uncertainty map) + mode clustering.
* **Proof it is real:** (1) Quantitative $\chi^2$ fit to real held-out EHT baselines (leave-one-station-out cross-validation!), (2) **non-ring decoy stress test** verifying the uncertainty map spikes and the posterior does not blindly hallucinate a ring when given non-ring data.

## Milestones
* **M1 (Physics check):** Parse real EHT M87\* visibilities, simulate Earth-rotation `(u, v)` coverage, and reproduce the M87\* ring with classical RML.
* **M2 (ML & decoy control):** Implement probabilistic posterior sampling + leave-one-station-out validation + non-ring hallucination control.
* **M3 (Web exhibit):** Interactive 3D Earth telescope toggler + live `(u, v)` plane + side-by-side classical vs. ML posterior & uncertainty explorer.

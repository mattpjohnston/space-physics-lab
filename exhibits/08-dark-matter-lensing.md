# Exhibit 5 (Phase 2) — Dark Matter Einstein-Ring Lab (JWST / HST / Euclid)

*(Optional Phase-2 Swap: **The Living Moon Hunter** — see appendix below if you prefer planetary geology & computer vision over cosmology.)*

## End State
A two-part interactive gravitational-lensing lab:
1. **60 fps WebGL Gravitational Ray-Tracing Sandbox:** Visitors drag a background galaxy and invisible dark-matter clumps across the screen to watch General Relativity warp starlight into glowing arcs, Einstein rings, and quadruple images in real time.
2. **Real-Space Neural Lens Inversion:** Visitors select real public **Hubble, JWST, and ESA Euclid** strong gravitational lenses and run an in-browser ML inversion model that **un-warps the distorted background galaxy back to its true shape** while mapping the invisible foreground **dark-matter halo** (and testing sensitivity to dark-matter subhalos).

## Original Archives & Ground Truth
* **Data:** Public **HST** (SLACS / BELLS catalogs via MAST), **JWST** (GLASS / CANUCS public MAST releases), and **ESA Euclid** public strong-lens releases — open public domain / ESA open science.
* **Forward physics ground truth:** Open gravitational-lensing physics engines (`lenstronomy` / `PyAutoLens`) + published lens-model parameters ($\theta_E$, ellipticity, density slope, external shear) for SLACS/Euclid benchmarks.

## Non-ML Baseline (Build First)
1. Implement the thin-lens equation for elliptical power-law halos + external shear and build a clean WebGL/GLSL ray-tracing shader matching `lenstronomy` output to sub-pixel precision.
2. Run classical likelihood-based lens modeling (`lenstronomy` / `PyAutoLens`) on 3–5 iconic real HST/JWST Einstein rings to establish ground-truth mass maps and un-warped source galaxies.

## ML Layer & Verification
* **Model — Neural Lens Inversion (SBI Normalizing Flow + Score-Based / U-Net Source & Mass Map Predictor):** Trained on realistic forward simulations with actual HST/JWST/Euclid PSFs, Poisson photon noise, and foreground galaxy light subtraction (plus domain adaptation to close the sim-to-real gap).
* **Proof it is real:** (1) Posterior calibration on held-out synthetic lenses with realistic irregular galaxy morphologies, (2) direct comparison of recovered Einstein radius $\theta_E$, axis ratio, and reconstructed residual images against classical `lenstronomy` fits on real HST/JWST/Euclid rings.

## Milestones
* **M1:** Interactive 60 fps WebGL gravitational-lensing sandbox validated against `lenstronomy`.
* **M2:** Neural lens inverter trained with realistic PSF/noise and benchmarked against classical fits on real SLACS/JWST Einstein rings.
* **M3:** Combined sandbox + real-telescope un-warping & dark-matter mass-map explorer on the website.

---

## Appendix — Optional Swap for Exhibit 5: The Living Moon Hunter (NASA LRO NAC + LOLA)
If you want a planetary exploration & computer-vision exhibit instead of cosmology:
* **Data:** NASA PDS **LROC NAC** (0.5 m/pixel repeat lunar photography, 2009–present) + **LOLA** laser-altimetry DEMs (100% public domain, zero login).
* **Signature interaction:** Zoomable 0.5 m Moon sites (Apollo landing sites, recent Chandrayaan-3/SLIM/Odysseus scars, and real new meteoroid impact craters) with a **Sun-angle neural-relighting slider + before/after swipe** that erases moving crater shadows so genuine new impact craters light up cleanly.
* **ML:** Neural photometric relighting conditioned on LOLA terrain + self-supervised illumination-invariant change-detection segmentation, evaluated on held-out confirmed NASA LROC new-impact temporal pairs.

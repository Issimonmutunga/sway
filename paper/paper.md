# JEND: Joint Edge-Normal Displacement Estimation for Sub-Pixel Monitoring of Building Deformation with a Single Non-Stationary Consumer Camera

*Draft — 2026-12-22*

## Abstract

Vision-based structural displacement measurement promises low-cost, non-contact monitoring,
but in long-term deployments its accuracy is limited by two error sources: motion of the
camera itself (mount creep, thermal sag, wind, zoom drift) and sub-pixel estimator bias.
The usual remedy tracks a structural point and a stationary reference point and subtracts
them. That cancels camera translation but not camera roll or scale change, whose effect grows
with the distance between the two points. We propose **JEND (Joint Edge-Normal Displacement
estimation)**, which measures the rigid motion of a building top using only straight silhouette
edges (rooflines and facade sides) and edges of stable surrounding structures. Each edge is
sampled by many short, tangentially integrated intensity profiles. The normal shift of each
profile is estimated by a symmetric, illumination-invariant 1-D registration on a prefiltered
cubic B-spline image model. All normal shifts, which individually suffer from the aperture
problem, are fused in a single exact non-linear least-squares model in which the camera
similarity and the structural rigid motion are estimated jointly. We derive a closed-form
**Edge Dilution of Precision (EDOP)** that predicts the attainable precision from the view
geometry and image noise before deployment, a correlation-aware covariance, and a temporal
model that separates trend, diurnal thermal motion, atmospheric jitter and statistically
significant steps. On a physically based synthetic benchmark with exact sub-pixel ground truth
and realistic camera drift (σ = 2.5 px translation, 1.5 mrad roll, 0.04 % zoom), JEND reaches
**0.0155 px** RMS error, against 0.299 px for differential DIC (IC-GN subset)
tracking and 0.306 px for differential NCC template tracking: a 19× improvement.
Its reported uncertainty is calibrated (rms z = 1.04, 95.8 % of errors within ±2σ). We
identify and correct three bias mechanisms specific to building edges: phase-coherent
interpolation bias on near-axis-aligned edges, second-order noise-induced bias, and
window decentring in symmetric registration under large camera motion.

## 1. Introduction

Buildings near excavations, tunnelling, demolition or dewatering, as well as ageing and
historic structures, need deformation monitoring. Established techniques (total stations,
GNSS, tiltmeters, InSAR) are either costly to install and operate, need instruments on the
structure, or have low temporal resolution [Ferretti et al. 2001; ISPRS 2018]. Consumer cameras
are cheap and ubiquitous, and vision-based displacement measurement has matured for
short-term dynamic tests with a stable tripod [Feng et al. 2015; Spencer et al. 2019; Dong &
Catbas 2021]. In **long-term, minimal-resource deployments**, however, a camera on a pole,
balcony or roof moves by pixels: it translates, rolls and changes scale through thermal
expansion and autofocus. That movement is orders of magnitude larger than the structural
signal (often hundredths of a pixel).

Two families of remedies exist. Stationary-reference correction tracks a static target and
subtracts its motion [Sensors 2019, 19, 4083; US 9 560 246]. This removes translation, but it
leaves the rotation × baseline error and the scale × baseline error that our experiments show
dominate under realistic drift. Auxiliary sensors (IMUs, tilt sensors, secondary cameras) add
cost and complexity. Separately, edge-based methods [Sensors 2020, 20, 4941; MDPI applsci-09-04532]
measure a single edge and fit a line to suppress noise, but they handle neither the aperture
problem nor camera motion jointly.

**Contributions.**
1. A joint, exact measurement model that fuses edge-normal shifts from target and reference
   edges into one estimate of a 4-DoF camera similarity and a 3-DoF structural rigid motion.
   It removes camera translation, roll and scale without auxiliary sensors or artificial targets.
2. A bias-controlled sub-pixel measurement front-end for building edges: tangential strip
   integration, prefiltered B-spline interpolation, and symmetric fractional registration with
   integer pre-shift. Ablations quantify each part's contribution.
3. EDOP, a closed-form pre-deployment precision predictor, and a correlation-aware, empirically
   calibrated covariance.
4. A temporal decomposition with an uncertainty-aware step detector, and a reproducible
   benchmark with exact ground truth plus an open, browser-based implementation.

## 2. Related work

**Vision-based displacement.** Template matching with sub-pixel refinement (upsampled
cross-correlation or parabolic peak fitting) is the most common approach [Feng et al. 2015].
DIC with inverse-compositional Gauss–Newton (IC-GN) is the accuracy reference in
experimental mechanics [Baker & Matthews 2004]. Recent work combines foundation-model point
tracking with camera-parameter estimation [arXiv:2605.09677]. Low-cost embedded systems
(e.g. ESP32-CAM nodes at ~USD 60) use NCC with quadratic sub-pixel interpolation [MDPI
Buildings 2026].

**Interpolation and noise bias.** Intensity interpolation causes systematic, phase-dependent
errors in sub-pixel registration [Schreier et al. 2000]. Prefiltered B-splines interpolate
far more accurately than cubic convolution [Keys 1981; Unser 1999; Thévenaz et al. 2000], and
Gaussian prefiltering reduces noise-induced bias [Pan 2013].

**Camera-motion compensation.** Compensation methods use stationary targets, tilt sensors or
secondary cameras [Sensors 2019, 19, 4083]. Some assume pure translation. Patented systems
cancel vibration by measuring a stationary point simultaneously [US 9 560 246] or use edge
motion signals with stationary references [US 10 380 745].

**Normal flow.** The aperture problem limits a local measurement to the motion component along
the image gradient [Horn & Schunck 1981]. Normal flow has been used for ego-motion and
structure estimation with event cameras [arXiv:2407.12239]. To our knowledge, normal-direction
edge measurements have not been used to estimate camera motion and structural motion jointly
for deformation monitoring.

**Precision prediction.** Dilution of precision is standard in satellite navigation [Langley
1999]. We transfer the concept to edge geometry.

## 3. Method

### 3.1 Setting

A fixed but non-stationary camera views a building. In a baseline image I₀ the user marks
straight **target** edges on the building top (roofline, upper facade sides, rooftop units) and
straight **reference** edges on structures assumed stable (low neighbouring buildings, walls,
ground line). Each edge needs only rough placement: it is snapped by robust total-least-squares
fitting of sub-pixel gradient maxima (Tukey IRLS). For a later image I_k, the baseline-to-current
mapping is modelled as

- reference points: x ↦ S_cam(x)
- target points: x ↦ S_cam(R_str(x))

where S_cam(x) = A(x − c) + c + t with A = [[a, −b], [b, a]] (an exact similarity: translation,
roll, scale) and R_str is a rotation by ω about the target centroid followed by a translation
D = (D_x, D_y). The structural signal is D, expressed in baseline image coordinates. Tilt about
the building base B follows without metric calibration as τ ≈ D_x / ‖c_t − B‖.

### 3.2 Tangentially integrated edge profiles

Each edge is divided into non-overlapping strips of width 2T+1 (T = 3 px). At strip centre p_i
with unit normal n_i and tangent t_i, the profile is

  f_i(s) = (2T+1)⁻¹ Σ_{τ=−T..T} I(p_i + s n_i + τ t_i),  s ∈ [−H, H] (H = 6 px).

Along a straight edge the cross-edge profile is invariant, so this averaging discards no edge
information. It does, however, divide per-sample noise by √(2T+1). The noise-induced bias of a
non-linear shift estimator scales with σ², so it is reduced by the factor (2T+1), while the
variance of the fused estimate is unchanged because the strips do not overlap.

### 3.3 Symmetric, illumination-invariant sub-pixel registration

The normal shift d_i of profile i is found by Gauss–Newton on

  min_{d,α,β} Σ_s [ I_k(p_i + (s + m + δ/2) n_i) − α I₀(p_i + (s − δ/2) n_i) − β ]²,  d = m + δ,

where m = round(d_init) is an integer pre-shift applied only to the current image, and the
fractional remainder δ is split symmetrically. The gain α and offset β absorb illumination
change. Sampling uses prefiltered cubic B-splines (recursive prefilter, pole z = √3 − 2). The
symmetric split keeps both windows centred on the edge at any displacement. A naive symmetric
form (±d/2) drifts the baseline window off the edge for large camera moves; in our tests this
produced 0.1 px errors at 11 px camera shifts (§5). Each d_i comes with a variance from the
Gauss–Newton normal matrix and the residual variance.

### 3.4 Joint exact model

For profile i, the exact predicted normal shift under parameters θ = (t_x, t_y, a, b, D_x, D_y, ω) is
the signed distance, measured along the *baseline* normal n_i, from p_i to the transformed edge
line:

  h_i(θ) = n_i'ᵀ (M_i(p_i) − p_i) / (n_i'ᵀ n_i),

where M_i is S_cam (reference) or S_cam ∘ R_str (target), and n_i' is n_i rotated by the total
rotation of M_i. This is exact for straight edges; we do not use a small-angle approximation.
θ is estimated by Gauss–Newton:

  θ̂ = argmin Σ_i w_i ρ( d_i − h_i(θ) ),

with weights w_i = 1/(σ_i² + σ_floor²), a Huber loss ρ, a hard cut at 6 robust standard units,
and a weak Tikhonov prior (σ = 30 px) that keeps directions unobservable in a degenerate frame
from running away. Estimation runs in two stages: (1) an integer ZNCC search per profile around
the previous frame's prediction, followed by a Tukey-robust joint fit; (2) the fine registration
of §3.3 seeded by that joint prediction, followed by the final robust fit. If fewer than 80 % of
profiles agree with the fit, the frame is **re-acquired** with a wide search (±40 px) seeded from
both the previous pose and the identity, and the more self-consistent solution is kept. Frames
with less than 60 % agreement are rejected as unreliable (occlusion, haze, re-aimed camera).

### 3.5 Correlation-aware covariance

The covariance is Σ_θ = κ · ŝ² · (Jᵀ W J)⁻¹, with variance factor ŝ² = max(1, χ²/(N − 7)) and an
inflation factor κ = Σ_e N_e / Σ_e N_eff,e. Here N_eff,e = N_e / (1 + 2 Σ_ℓ ρ_e(ℓ)) is computed from
the lag autocorrelation of the normalised residuals along each edge e, truncated at the first
lag with ρ < 0.02 [Geyer 1992].

### 3.6 Edge Dilution of Precision

At the identity, the Jacobian row of profile i is linear in the geometry:

  J_i = [n_x, n_y, n·r_i / L, n×r_i / L, τ_i n_x, τ_i n_y, τ_i n×(p_i − c_t)],

with r_i = p_i − c, τ_i = 1 for target profiles and 0 otherwise. Using the CRLB-type
per-profile precision σ_i ≈ √2 σ_n / (√(2T+1) ‖∇f_i‖), where σ_n is the image noise
(estimated robustly from the MAD of the Immerkær Laplacian [Immerkær 1996]) and √2 accounts
for the two noisy images, we define

  EDOP_k = √[(Jᵀ W J)⁻¹]_kk,  σ̂_Dx = EDOP_Dx.

EDOP is available as soon as the user marks edges in a single photo. The app uses it to guide
installation: parallel-only edge sets and missing reference directions are flagged, and the
expected precision in pixels, millimetres and tilt is shown live.

### 3.7 Temporal decomposition and step detection

Given per-epoch estimates (t_j, y_j, s_j), we fit by weighted least squares

  y(t) = c₀ + r t + Σ_{h=1,2} [a_h cos(2πht/1 d) + b_h sin(2πht/1 d)] [+ γ T(t)] [+ Δ·𝟙(t ≥ t_s)] + ε,
  ε ~ N(0, s_j² + σ_J²),

where σ_J is an atmospheric/frame jitter term estimated by solving χ²(σ_J) = n − p. A step is
searched over all admissible t_s. It is declared if Δχ² exceeds 9 + 2 ln n, a conservative
correction for scanning n change points (cf. sup-type tests, Andrews 1993). Bursts (photos within
2 min) are averaged per epoch, with uncertainty max(propagated, empirical scatter).

## 4. Experiments

### 4.1 Synthetic benchmark with exact ground truth

Real-world sub-pixel ground truth is hard to obtain, so we built an analytic renderer. A city
block (target tower, two low reference buildings, windows, rooftop unit, sky gradient and ground)
is rendered with a Gaussian point-spread function (σ = 0.8 px). Each edge is evaluated in closed
form through the error function, so true edge positions are continuous with no supersampling
quantisation. Each frame applies, in this order: rotation of the tower about its foundation
(the structural signal); a camera similarity (σ_t = 2.5 px, σ_roll = 1.5 mrad, σ_scale = 4·10⁻⁴,
independent per frame); global gain (σ = 12 %), offset and an illumination gradient; optional
heat shimmer (a smooth random displacement field with 40–200 px wavelengths); Gaussian sensor
noise; and 8-bit quantisation. Images are 640×480 unless stated. Hourly frames span several days,
with a structural signal composed of a trend, a diurnal thermal cycle and a step. Errors are
reported for the horizontal top displacement D_x (px) at each method's measurement point.

**Baselines.** *NCC-raw*: ZNCC template tracking (31×31) of the tower's roof corner with
parabolic sub-pixel refinement and no camera correction. *NCC-diff*: the same minus a tracked
reference corner (stationary-reference correction). *DIC-diff*: a DIC-grade IC-GN subset tracker
(translation + gain/offset, B-spline interpolation), target minus reference.
**Ablations.** *JEND-naive*: Keys cubic interpolation, no strips, no symmetry.
*JEND-nosym*: no symmetric registration. *JEND-trans*: translation-only camera model.

### 4.2 Results

**E1 — Main comparison.**

| Method | RMSE Dx (px) | P95 |Dx| (px) | RMSE Dy (px) | Tilt RMSE (µrad) |
|---|---|---|---|---|
| NCC-raw | 2.6591 | 5.2534 | 2.4645 | 9313.55 |
| NCC-diff | 0.3065 | 0.6318 | 0.1361 | 1073.38 |
| DIC-diff | 0.2988 | 0.6082 | 0.1396 | 1046.71 |
| JEND-naive (ablation) | 0.0353 | 0.0613 | 0.0393 | 123.59 |
| JEND-trans (ablation) | 0.3358 | 0.6594 | 0.2917 | 1176.29 |
| JEND-nosym (ablation) | 0.0154 | 0.0220 | 0.0344 | 53.77 |
| **JEND (full)** | 0.0155 | 0.0220 | 0.0350 | 54.41 |

JEND's reported uncertainty is calibrated: rms(z) = 1.04, with 95.8 % of errors within
±2σ. The EDOP forecast (σ = 0.0097 px) is within a factor 1.60 of the realised
RMS error. Differential point tracking (NCC/DIC) is dominated by camera roll and scale acting over
the target–reference baseline. The translation-only ablation (JEND-trans) is no better, and its
vertical estimate is unstable (Dy RMSE 0.29 px). This confirms that roll and scale,
not shift, are the critical nuisances. Removing the bias-control front-end (JEND-naive) costs a
factor 2.3. The symmetric split itself (JEND vs JEND-nosym: 0.0155 vs 0.0154 px)
makes no measurable difference here. Its benefit appears only in noise-free bias tests (§5), so
the gain of the front-end comes mainly from B-spline interpolation and strip integration.

**E2 — Image noise.**

| noise σ (GL) | NCC-diff | DIC-diff | JEND | JEND rms(z) | EDOP σ |
|---|---|---|---|---|---|
| 1 | 0.2407 | 0.2435 | 0.0064 | 1.16 | 0.0039 |
| 2.5 | 0.2440 | 0.2507 | 0.0140 | 1.27 | 0.0097 |
| 5 | 0.2618 | 0.3159 | 0.0281 | 1.30 | 0.0190 |
| 8 | 0.3168 | 0.3987 | 0.0496 | 1.38 | 0.0292 |

JEND's error grows roughly linearly with sensor noise, as expected for a CRLB-bounded estimator.
At high noise its uncertainty is mildly optimistic (rms z up to 1.38).

**E3 — Camera roll.**

| σ roll (mrad) | NCC-diff | DIC-diff | JEND-trans | JEND |
|---|---|---|---|---|
| 0.0 | 0.0467 | 0.0485 | 0.0067 | 0.0094 |
| 1.0 | 0.2150 | 0.2156 | 0.2525 | 0.0121 |
| 3.0 | 0.6514 | 0.6650 | 0.7655 | 0.0106 |
| 6.0 | 1.3142 | 1.3321 | 1.5614 | 0.0096 |

Without roll, the lower-dimensional translation-only model is (as expected) slightly more precise.
With any roll, differential tracking error grows linearly with roll, while full JEND is
essentially unaffected.

**E4 — Heat shimmer.**

| shimmer amplitude (px) | DIC-diff | JEND | JEND rms(z) |
|---|---|---|---|
| 0 | 0.2442 | 0.0134 | 1.23 |
| 0.05 | 0.2677 | 0.0314 | 1.64 |
| 0.1 | 0.2715 | 0.0577 | 1.70 |
| 0.2 | 0.3065 | 0.1132 | 1.67 |

Shimmer is spatially correlated over scales comparable to the target–reference separation, so
it is not averaged by the many profiles. Per-frame uncertainty then becomes optimistic
(rms z ≈ 1.67). The temporal model captures this through σ_J.

**E5 — Image resolution.** Scene geometry and camera drift scale with resolution.

| image size | DIC-diff (px) | JEND (px) | JEND tilt (µrad) |
|---|---|---|---|
| 640×480 | 0.1988 | 0.0161 | 56.34 |
| 960×720 | 0.2832 | 0.0139 | 32.29 |
| 1280×960 | 0.3821 | 0.0133 | 23.10 |

**E6 — Temporal decomposition** (7 days hourly; units px at the target centroid).

| shimmer | rate true | rate est ± σ | diurnal true | diurnal est ± σ | step true | step est ± σ | step day true | step day est | σ_J |
|---|---|---|---|---|---|---|---|---|---|
| 0 | 0.0087 | 0.0087 ± 0.0009 | 0.0346 | 0.0348 ± 0.0013 | 0.0519 | 0.0517 ± 0.0035 | 4.200 | 4.208 | 0.0030 |
| 0.1 | 0.0087 | 0.0074 ± 0.0036 | 0.0346 | 0.0396 ± 0.0055 | 0.0519 | 0.0698 ± 0.0149 | 4.200 | 4.208 | 0.0211 |

Without shimmer, trend, diurnal amplitude, step size and step time are all recovered within their
reported uncertainties. Under strong shimmer (0.1 px), the step is still detected at the correct
epoch and the trend is unbiased, but the uncertainties grow about 4× (σ_J absorbs the shimmer).
The step-size estimate is 1.2σ high. A step much smaller than about 3σ_J/√(n/2) would be missed
and partly absorbed by the trend; burst capture (E7) lowers this detection limit. No false step alarms
occurred on 4 step-free series (0 alarms).

**E7 — Burst averaging under heat shimmer (0.1 px).**

| frames per epoch | JEND RMSE Dx (px) | rms(z) |
|---|---|---|
| 1 | 0.0679 | 1.47 |
| 4 | 0.0408 | 1.62 |
| 16 | 0.0246 | 1.92 |

Burst averaging reduces the error about as 1/√K at first, then levels off. Shimmer frozen into
the single *baseline* image is a fixed error that later bursts cannot average, so the reported
per-epoch uncertainty becomes increasingly optimistic (rms z rises with K). Averaging a burst
for the baseline as well is the obvious fix and is planned.

## 5. Findings on bias mechanisms

Three effects proved essential and are, to our knowledge, not discussed for building monitoring:

1. **Phase-coherent interpolation bias.** Building edges are nearly axis-aligned, so all profiles
   on an edge sample the same sub-pixel phase and the interpolation bias does not average out.
   With noise-free translation, Keys cubic convolution produced ≈ 0.01–0.03 px of common bias;
   prefiltered B-splines reduced this 6–10×. A small camera roll de-correlates phases and
   partially hides the effect, which may explain why it is overlooked in laboratory tests.
2. **Second-order noise-induced bias.** With a noise-free baseline and zero motion, the mean
   estimate was still biased (≈ +0.018 ± 0.003 px at σ_n = 2.5). Because this bias is O(σ²),
   tangential strip integration reduces it by the strip width without loss of information.
3. **Window decentring in symmetric registration.** Splitting the whole shift ±d/2 moves the
   baseline window off the edge by d/2. At an 11 px camera move this caused a 0.1 px error, even
   though all profiles agreed. The integer pre-shift of §3.3 removes the problem and reduced the
   error at realistic drift to the noise floor (RMSE 0.0128 → 0.0101 px in our ablation).

## 6. Limitations and validation plan

- **Synthetic validation only.** The renderer models the dominant nuisances, but not lens
  distortion changes, rolling shutter, JPEG compression, rain, birds, specular facades, sun
  glint, or changes of facade appearance over seasons. **Field validation is required before
  publication or operational use.** The validation design does not depend on finding a building
  that happens to move: (i) a lab bench with a micrometre stage and a phone on a deliberately
  flexible mount; (ii) a panel moved by blinded, logged amounts on the roof edge of a real
  building, with a dial indicator measuring it relative to the building, which gives exact
  ground truth under real atmosphere at 30–150 m; (iii) a null test on the same images, using
  the host building's own roofline (true motion ≈ 0) to measure false motion and false alarms;
  (iv) a paired semi-synthetic test that injects known sub-pixel shifts into the target region of
  real photos with noise-variance restoration (within 3–14 % of physically rendered motion in
  simulation, `bench/inject.js`); and, optionally, (v) agreement
  with professional monitoring on a structure whose motion is predictable (bridge load test,
  slender tower, excavation site). The protocol, with pre-registered hypotheses H1–H8, is in
  `paper/validation-protocol.md`; agreement statistics come from `bench/validate.js`.
- **Rare large errors.** Even in simulation, isolated frames exceed the reported uncertainty
  (largest E1 error ≈ 0.095 px, about 7σ). Real-image tests must report the tail (P99, max), not
  only RMSE, and investigate such frames.
- **In-plane only.** Out-of-plane motion requires a second camera. The two-view extension
  (joint fit with shared structure parameters) is straightforward within the same framework.
- **Perspective.** The similarity camera model assumes small rotations. A full homography for
  the reference plane, with a fronto-parallel approximation for the target, is future work.
- **Reference stability** is assumed; multiple reference groups with consistency tests would
  detect a moving reference.
- **Step threshold** (9 + 2 ln n) was checked on limited simulations; a formal calibration
  under autocorrelated noise is needed.

## 7. Conclusion

JEND turns the silhouette edges of a building into a self-calibrating, sub-pixel displacement
sensor that works from a single, moving consumer camera. Joint camera/structure estimation from
edge-normal measurements, together with a bias-controlled front-end, gives an order-of-magnitude
accuracy gain over differential template tracking in simulation, with calibrated uncertainty and
a pre-deployment precision forecast (EDOP). Implemented fully in the browser, it needs no
hardware on the structure, which makes routine deformation monitoring affordable.

## Reproducibility

All numbers are produced by `node bench/run.js` (runtime 328 s on a laptop). The
algorithm is in `js/sway-core.js`; the renderer is in `js/sway-synth.js`.

## References

- Andrews, D.W.K. (1993). Tests for parameter instability and structural change with unknown change point. *Econometrica*, 61(4), 821–856.
- Baker, S., Matthews, I. (2004). Lucas–Kanade 20 years on: A unifying framework. *IJCV*, 56(3), 221–255.
- Dong, C.-Z., Catbas, F.N. (2021). A review of computer vision–based structural health monitoring at local and global levels. *Structural Health Monitoring*, 20(2), 692–743.
- Feng, D., Feng, M.Q., Ozer, E., Fukuda, Y. (2015). A vision-based sensor for noncontact structural displacement measurement. *Sensors*, 15(7), 16557–16575.
- Ferretti, A., Prati, C., Rocca, F. (2001). Permanent scatterers in SAR interferometry. *IEEE TGRS*, 39(1), 8–20.
- Geyer, C.J. (1992). Practical Markov chain Monte Carlo. *Statistical Science*, 7(4), 473–483.
- Horn, B.K.P., Schunck, B.G. (1981). Determining optical flow. *Artificial Intelligence*, 17, 185–203.
- Immerkær, J. (1996). Fast noise variance estimation. *CVIU*, 64(2), 300–302.
- Keys, R. (1981). Cubic convolution interpolation for digital image processing. *IEEE TASSP*, 29(6), 1153–1160.
- Langley, R.B. (1999). Dilution of precision. *GPS World*, 10(5), 52–59.
- Pan, B. (2013). Bias error reduction of digital image correlation using Gaussian pre-filtering. *Optics and Lasers in Engineering*, 51(10), 1161–1167.
- Schreier, H.W., Braasch, J.R., Sutton, M.A. (2000). Systematic errors in digital image correlation caused by intensity interpolation. *Optical Engineering*, 39(11), 2915–2921.
- Spencer, B.F., Hoskere, V., Narazaki, Y. (2019). Advances in computer vision-based civil infrastructure inspection and monitoring. *Engineering*, 5(2), 199–222.
- Thévenaz, P., Blu, T., Unser, M. (2000). Interpolation revisited. *IEEE TMI*, 19(7), 739–758.
- Unser, M. (1999). Splines: A perfect fit for signal and image processing. *IEEE Signal Processing Magazine*, 16(6), 22–38.
- *Measurement of three-dimensional structural displacement using a hybrid inertial vision-based system.* Sensors 2019, 19(19), 4083.
- *An advanced edge-detection method for noncontact structural displacement monitoring.* Sensors 2020, 20(17), 4941.
- Edge-line fitting for structural deflection from a single oblique camera. Applied Sciences 2019, 9, 4532.
- Tomographic PS-InSAR monitoring of high-rise buildings in Shanghai (thermal dilation). ISPRS Archives XLII-3, 2535, 2018.
- VFM-SDM: training-free structural displacement measurement with vision foundation models. arXiv:2605.09677 (2026).
- Motion and structure from event-based normal flow. arXiv:2407.12239 (2024).
- Low-cost ESP32-CAM vision-based displacement/strain monitoring node. *Buildings* 2026, 16(9), 1681.
- US Patent 9 560 246 B2. Displacement monitoring system having vibration cancellation capabilities.
- US Patent 10 380 745. Methods and devices for measuring object motion using camera images.

*Note: author lists for the last nine entries must be completed from the original sources before submission.*

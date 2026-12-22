# JEND / Sway: experimental validation protocol (v0.2)

*Purpose:* show, with traceable ground truth, that JEND's accuracy, resolution and uncertainty
estimates hold on real images. The synthetic benchmark (paper §4) cannot establish this.

*Design principle:* **never depend on a building that happens to move.** Every core claim rests
on motion we create and measure ourselves (a moved panel) or on motion we know is zero (a still
building). Real structural motion is an optional agreement study, not the proof.

| Test | Where | Ground truth | Claim it supports | Duration | Status |
|---|---|---|---|---|---|
| **A. Lab bench** | Corridor or workshop, 10–20 m | Micrometre stage + 0.001 mm dial indicator | Resolution, linearity, camera-motion rejection, uncertainty calibration, EDOP | 2–3 weeks | Core |
| **B. Moved panel on a real building** | Roof edge of a building, camera 30–150 m | Dial indicator: panel relative to the building | Field accuracy, step detection, behaviour through real air, sun and wind | 3 weeks | Core |
| **N. Still building (null test)** | Same site as B: the host building's own roofline | Motion ≈ 0 (checked independently) | False motion, false-alarm rate, uncertainty calibration under the null | Runs with B | Core |
| **S. Semi-synthetic injection** | B/N photos, in software | Known sub-pixel shift injected into real photos | Accuracy on real noise, texture and JPEG at exactly known truth | Days | Supporting |
| **C. Real structure** | Bridge load test, slender tower, or excavation site | Engineer's prediction and/or the site's own instruments | Real structural motion; agreement with professional monitoring | Opportunistic | Optional |

Every test runs **JEND and the two baselines (NCC-diff, DIC-diff) on the same images**, so every
comparison is paired.

---

## 0. Rules common to all tests

### 0.1 The reference must be finer than what it checks
A reference only validates Sway if its uncertainty is at most **1/3** (preferably 1/5) of Sway's
expected uncertainty at that geometry:

    mm_per_px  = D · 2·tan(HFOV/2) / N_px          (D = distance, N_px = image width)
    σ_Sway,mm ≈ EDOP_px · mm_per_px                 (EDOP is shown live in the app's edge step)

| Camera | HFOV | D | mm/px | expected σ (mm), EDOP ≈ 0.015 px |
|---|---|---|---|---|
| Phone main, 4000 px | ~70° | 5 m | 1.75 | 0.026 |
| Phone main, 4000 px | ~70° | 15 m | 5.3 | 0.08 |
| Phone main, 4000 px | ~70° | 50 m | 17.5 | 0.26 |
| Phone main, 4000 px | ~70° | 150 m | 53 | 0.8 |
| Raspberry Pi HQ + 25 mm lens, 4056 px | ~14° | 150 m | 9.3 | 0.14 |

A 0.01 mm dial indicator is fine enough for every outdoor geometry above. In the lab at 5 m it is
not; use the 0.001 mm indicator there. Record this check for every set-up.

### 0.2 Camera settings
- Lock focus and zoom; no digital zoom.
- **Turn off OIS/EIS stabilisation, HDR, scene optimiser and AI enhancement.** They warp images
  non-rigidly between shots and break the camera model.
- RAW/DNG if possible, otherwise maximum-quality JPEG, at a fixed resolution.
- Exposure may float (JEND is invariant to gain and offset); avoid clipped highlights on edges.
- Each epoch is a burst of 10 frames within 10 s. Never delete the first (baseline) photo.

### 0.3 Time and metadata
- NTP-sync camera, loggers and laptop; record all times in UTC.
- File names `site_YYYYMMDD_HHMMSS_bb.jpg`; the app reads the time from the name.
- A log line per epoch: weather, sun on facade, wind, anything unusual (birds, rain on lens, bump).

### 0.4 Blinding and pre-registration
- In B, **the person who moves the panel is not the person who analyses the images.** The move
  schedule is generated in advance from a random seed, kept sealed, and the dial log is only
  revealed after Sway's step detections are frozen.
- Publish the hypotheses and criteria in §5 (e.g. on OSF) before field data exist.

---

## A. Lab bench

### A.1 Rig
- **Target**: rigid box or board ≥ 40 × 30 cm, matt dark, against a matt light backdrop; long top
  edge, two vertical sides, a small block on top as a "rooftop unit".
- **Stage**: manual micrometre linear stage (0.01 mm) moving the target sideways; a digital dial
  indicator (0.001 mm) against the target is the primary reference.
- **Reference structure**: a second, independent box on the same rigid table, at least half the
  image width from the target, plus a table or floor edge.
- **Cameras**: a phone on a deliberately flexible clamp, and a Raspberry Pi HQ on a light tripod,
  at 10–20 m (chosen with §0.1).
- **Lighting**: two dimmable lamps.

### A.2 Tests (each a separate series with its own baseline)

| ID | Procedure | Target motion | Camera | Primary metric |
|---|---|---|---|---|
| A1 Static repeatability | 200 bursts over 2 h | 0 | fixed | σ (px, mm); rms z; EDOP ratio |
| A2 Steps & linearity | +0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2 mm and back; 10 bursts per level | known | fixed | slope, R², smallest detectable step |
| A3 Camera-motion rejection | Before each burst nudge (2–20 px), roll (0.5–5 mrad) or refocus the camera | 0, then 0.5 mm | perturbed | JEND vs NCC-diff vs DIC-diff RMSE |
| A4 Illumination | Lamps 30–100 %, moving shadows | 0 | fixed | RMSE vs A1 |
| A5 Shimmer | Hot plate or heat gun in the line of sight; bursts | 0 / steps | fixed | single-frame vs burst RMSE; rms z |
| A6 EDOP geometry | Repeat A1 with four edge sets: all; roofline only; parallel-only reference; reference near target only | 0 | fixed | realised vs EDOP-predicted σ |

### A.3 Acceptance
- A1: precision ≤ 0.03 px; rms z ∈ [0.8, 1.3]; realised/EDOP ∈ [0.7, 2].
- A2: slope 1.000 ± 0.01; a 3σ step detected at p < 0.01.
- A3: JEND RMSE ≤ ⅓ of the better baseline; JEND error uncorrelated with roll (|r| < 0.3).
- A4–A6 are documented, not pass/fail.

---

## B. Moved panel on a real building (core field test)

The panel carries the ground truth; the building supplies everything else that makes a field test
hard: distance, atmosphere, sun on the camera mount, wind, real reference edges.

### B.1 Host site
- A **massive, low-rise building on firm ground** (concrete, ≤ 4 storeys, no excavation nearby), so
  that its roofline is a credible "still" target for test N at the same time.
- Roof access for a small bracket, and a camera position 30–150 m away with the roof edge seen
  against the sky. Stable reference structures in the same view, ideally on both sides.
- Permission from the owner(s).

### B.2 Panel and slide
- Panel: aluminium composite or plywood, about 0.6 × 0.4 m, matt black, stiff (add a back frame),
  with straight edges seen against the sky above the parapet.
- Slide: a lockable lead-screw or manual linear stage, travel ≥ 10 mm, clamped to a bracket that is
  bolted or weighted to the parapet. Motion horizontal and perpendicular to the line of sight
  (image u). A second session turns the slide vertical to test Δv.
- **Reference instrument: a 0.01 mm dial indicator mounted on the building-side bracket, touching
  the panel carrier.** It measures the panel *relative to the building*, which is exactly what
  Sway measures (panel edges relative to the building's edges). Bracket flex, thermal expansion
  and building motion therefore cancel out of the comparison.
- Before the series: a 1-day check that the dial reading stays within ±0.02 mm when nobody touches
  it in sun and wind. If it doesn't, stiffen the mount.

### B.3 Schedule
- Hourly bursts for 21 days (daylight; add an IR-capable camera only if night data are wanted).
- **One move per day at a random time** from the sealed schedule. Sizes are multiples of the
  expected per-epoch σ (from §0.1) so they give a detection curve: 0.5σ, 1σ, 2σ, 3σ, 5σ, 10σ and
  30σ, random sign. At least 5 days with **no move**.
- The mover logs: time (UTC), dial before, dial after.
- Cameras at two or three distances (e.g. 30, 80, 150 m) if possible, to measure error vs range.
- One or two "disturbance days": re-aim or bump the camera mount between bursts (as A3, in the field).

### B.4 Metrics
- Accuracy: RMSE, bias, Bland–Altman, slope against the dial (step-hold reference, §6).
- Step detection: detection probability vs step size (in σ), timing error of detected steps,
  false alarms on no-move days.
- Paired comparison with NCC-diff and DIC-diff, especially on disturbance days.
- Error vs distance, time of day, sun on mount, wind.

---

## N. Still building (null test)

Runs on the same images as B: the host building's **own roofline is marked as a second target**,
with true motion zero.

- **Independent check that it is still**: (i) two independent reference groups in the view must agree
  with each other (the planned consistency test); (ii) a precise levelling or total-station check of
  2–3 roof points at the start and end, if one can be borrowed for an hour; (iii) a tiltmeter on the
  roof if available. A massive low-rise building on firm ground is expected to move far less than
  Sway's field σ, but this is checked rather than assumed.
- **Metrics**: RMS false motion, daily false-motion amplitude, false-alarm rate per week of the step
  detector, rms z under the null, frame acceptance rate by weather.
- Why it matters: "is it really moving?" is the client's first question. A clean null result is
  what makes an alarm credible.

---

## S. Semi-synthetic injection (supporting)

Each real photo from N is measured twice: as it is ("plain"), and with a known sub-pixel shift
injected into the target region only. The paired difference (injected − plain) is compared with
the injected shift, so any real motion of the scene cancels and the truth is exact. JEND runs on
real sensor noise, JPEG compression and real texture.

How the injection is kept fair:
- The mask (14 px radius around the target edges, 6 px cosine feather) follows the target: the
  edges are mapped into each photo with the camera and target motion from the plain run.
- Resampling smooths noise and would flatter the result. The whole region of interest is
  resampled at a random sub-pixel phase (reference included, which JEND absorbs as camera
  motion), and white noise is added to restore each pixel's original noise variance (cardinal
  cubic B-spline variance factor: 0.76 at half-pixel phase). The result is re-quantised to 8 bit.
- The injected image-space shift is converted to target coordinates by undoing the estimated
  camera similarity before comparison.
- Reference profiles that fall inside the mask are counted and reported as a warning.

Tools: the **Injection test** button on a project page (works on JPEGs, in the browser, while the
photos are loaded), or `node bench/inject.js --photos <dir of PNG> --setup <setup.json>` with the
app's *Setup JSON* export (`--write <dir>` also saves the injected photos).

Fidelity check (`node bench/inject_check.js <scene seed>`): on synthetic still scenes with camera
wobble, the injected test's absolute error was within 3–14 % of the error for the same-size
motion rendered physically (0.0132 vs 0.0116, 0.0158 vs 0.0153 and 0.0108 vs 0.0103 px; n = 47
each), always on the conservative side.

Limitation, stated in the paper: this does not test optics, atmosphere or the panel. Real noise
is not white (demosaicing, JPEG), so the noise restoration is approximate.

---

## C. Real structure (optional, opportunistic)

Use only where the motion is predictable or already being measured by someone else. Report as an
agreement study, not as the accuracy proof.

| Option | Why the motion is known | Reference |
|---|---|---|
| **Bridge load test** | Trucks of known weight produce deflections engineers predict in advance | The test's own sensors (LVDTs, total station) + the prediction |
| **Slender steel tower, mast or chimney** | Sunny days produce daily thermal sway | Tiltmeter or GNSS on the structure, if present; else the facade-temperature phase only |
| **Excavation / tunnelling site** | Movement expected and contractually monitored | The contractor's robotic total station data |
| **Sentinel-1 PS-InSAR** | Long-term line-of-sight trend | Qualitative only |

Geometry, where a total station is the reference: project its (ΔE, ΔN, ΔH) onto the image axes,
`Δu = ΔE·cos(az) − ΔN·sin(az)`, `Δv ≈ ΔH − Δlos·tan(elev)`, and transfer Sway's rigid motion to each
prism with `D(p) = D + ω × (p − c_t)` (ω and c_t are in the CSV export).

---

## 5. Pre-registered hypotheses and acceptance criteria

| ID | Hypothesis | Tests | Accept if |
|---|---|---|---|
| H1 | JEND rejects camera motion that differential tracking does not | A3, B disturbance days | JEND RMSE ≤ ⅓ of the best baseline (paired bootstrap 95 % CI excludes ⅓) |
| H2 | Sub-pixel resolution holds on real images | A1, A2 | precision ≤ 0.03 px; smallest detected step ≤ 0.05 px |
| H3 | Field accuracy against known motion | B | Sway-only error ≤ 0.05 px-equivalent; slope 1 ± 0.02; 95 % LoA reported in mm |
| H4 | Steps are detected and placed correctly | B | ≥ 90 % detection for steps ≥ 3σ; ≤ 1 false alarm in 21 days; timing within one epoch |
| H5 | No false motion on a still building | N | daily false-motion amplitude ≤ 2σ; ≤ 1 false alarm per 21 days |
| H6 | Reported uncertainty is calibrated | A1, A2, B, N | rms z ∈ [0.8, 1.3]; 95 % interval coverage ≥ 90 % |
| H7 | EDOP predicts precision before deployment | A6, B, N | realised/predicted ∈ [0.7, 2] for every configuration |
| H8 *(optional)* | Agreement with professional monitoring on real structural motion | C | 95 % LoA reported; Sway-only error after removing reference noise |

Δv is assessed separately from Δu (in simulation its error is about twice as large). Results report
P99 and maximum error, not only RMSE (rare single-frame errors of ~7σ occur even in simulation).
Failures are reported, not dropped; rejected epochs are reported with their causes.

## 6. Analysis

```powershell
node bench/validate.js --sway panel.csv --ref dial_log.csv --hold --out results/val_B.md
node bench/validate.js --sway roofline.csv --null --out results/val_N.md
```

- `--hold`: the reference is a log of readings taken at move times; its value holds until the next
  reading (step function). Use for the panel's dial log.
- `--null`: no reference file; true motion is zero (test N).
- Reference CSV columns: `time_iso, dx_mm[, dy_mm][, sigma_mm]`. Use `--component dy` for vertical.
- Sway export in px (no scale set): `--mm-per-px <k>` or `--fit-scale` (the latter only when scale
  is not itself under test).

The report gives matched n, bias, RMSE, Bland–Altman limits, regression and Deming slopes,
Sway-only error after removing reference noise, rms z, 95 % coverage, P99 and maximum |error|,
autocorrelation-adjusted n, and the five largest differences for inspection.

H1: run validate.js on the JEND, NCC-diff and DIC-diff exports of the same photos, then compare
per-epoch squared errors with a paired block bootstrap (10 000 resamples, 1-day blocks).

## 7. Budget and materials (indicative; check local suppliers)

- **A**: micrometre stage, 0.001 mm dial indicator, board and paint, two dimmable lamps, flexible
  phone clamp, Raspberry Pi HQ camera + lens. Low hundreds of USD.
- **B + N**: lockable linear slide, 0.01 mm dial indicator, panel and bracket, a weatherproof camera
  housing and power, a temperature logger. Low hundreds of USD. Needs roof access, not a total
  station.
- **C**: no hardware cost if piggy-backing on a bridge test or a contractor's monitoring; needs a
  partner.

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Panel or bracket flexes in wind or sun | Stiff frame; dial measures panel relative to the building bracket; 1-day stability check before the series |
| Host building is not as still as assumed | Two reference groups checked against each other; levelling check at start and end; tiltmeter if available |
| Someone tampers with or bumps the panel | Lockable slide, tamper seal, mover's log, camera sees the panel continuously |
| Phone re-processes images (EIS, AI sharpening) | Manual camera app or RAW; Raspberry Pi as control camera |
| Heat shimmer dominates at long range | Bursts; error reported by time of day; dawn/overcast subset |
| Facade appearance changes (shadows, lights) | Prefer silhouette edges against the sky; document re-baselining |
| Camera bumped or re-aimed | Quality gate rejects the frame; new baseline segment, logged |
| Vertical component weaker than horizontal | Separate vertical-slide session and its own acceptance check |
| Rare large single-frame errors | Report P99 and max; inspect photos behind the 5 largest differences |

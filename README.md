# Sway: building deformation monitoring with any camera

Sway turns an ordinary fixed camera (phone, webcam, IP/CCTV camera, Raspberry Pi) into a
precision tiltmeter for buildings. It measures how the **top of a building moves relative to
stable surroundings**, to about **1/100 of a pixel**, using only the building's own rooflines and
corners. Nothing is mounted on the structure.

It is built on **JEND (Joint Edge-Normal Displacement estimation)**, a new algorithm described in
[paper/paper.md](paper/paper.md).

## Run it

No build step and no dependencies. The app is static HTML/JS and all processing happens in the browser.

```powershell
python -m http.server 8137
```

Then open http://localhost:8137 and click **Run the live demo**. The demo generates a synthetic
3-day photo series of a 60 m tower with a known lean, a daily thermal cycle and a sudden 1 cm shift.
Sway's estimates are plotted against that ground truth.

To monitor a real building, open **New project**, drop in a time series of photos from one fixed
camera, mark the roofline and sides (target) plus a few edges of a stable structure (reference),
optionally set a scale and the building base, then analyse.

## Reproduce the paper's numbers

```powershell
node bench/run.js
```

This writes `results/bench.md` and `results/bench.json` (about 5 minutes). Use `--quick` for a faster, smaller run.

## Project layout

| Path | What |
|---|---|
| `js/sway-core.js` | The algorithm (UMD: browser + Node). Edge snapping, strip profiles, symmetric B-spline registration, joint camera/structure fit, covariance, EDOP, temporal decomposition, step detection |
| `js/sway-synth.js` | Analytic renderer for validation scenes with exact sub-pixel ground truth |
| `js/app.js`, `js/charts.js`, `css/app.css`, `index.html` | Web app |
| `bench/run.js` | Benchmark: baselines (NCC, DIC IC-GN), ablations, 7 experiments |
| `bench/*.js` | Diagnostic scripts used during development (bias tests, ablations) |
| `paper/paper.md` | Research paper draft |
| `results/` | Benchmark output |

## What makes it accurate

1. **Strip profiles.** Each edge is cut into non-overlapping strips. The profile across each strip is
   averaged along the edge, which keeps all the edge information but reduces the noise-induced
   (second-order) bias of the shift estimator by the strip width.
2. **Symmetric, B-spline registration.** Prefiltered cubic B-splines replace cubic convolution.
   The fractional shift is split symmetrically between the baseline and current image, so
   interpolation bias doesn't accumulate on nearly axis-aligned building edges.
3. **One exact model for camera and building.** All edge-normal shifts are fitted together to
   `S_camera ∘ R_building` (target) and `S_camera` (reference), so camera pan, roll and zoom are
   removed. Subtracting two point tracks removes only translation.
4. **Honest error bars.** Uncertainty is propagated per profile, scaled by the fit's variance factor and
   inflated for along-edge correlation. EDOP predicts precision from the view alone, before
   installation.
5. **Thermal-aware time series.** Separates trend, the daily thermal cycle, atmospheric jitter and
   statistically significant sudden shifts.

## Product roadmap (for a paid service)

- Cloud ingestion: scheduled uploads from IP cameras, a Raspberry Pi agent, or a mobile app
- Email/SMS alerts, branded PDF reports, portfolio dashboard
- Weather-API temperature regressor (the core already supports a temperature term)
- Two-camera 3-D mode for motion toward the camera
- Billing (e.g. Stripe), accounts, audit trail

## Status and caveats

The algorithm is validated on synthetic scenes with exact ground truth (see the paper). **Field
validation against a total station or laser displacement sensor is the next required step**
before relying on it for safety decisions or submitting the paper. The plan is in
[paper/validation-protocol.md](paper/validation-protocol.md): lab bench, then a panel moved by
known amounts on a real building's roof edge, plus a null test on that building's own roofline,
with pre-registered acceptance criteria. No building needs to move on cue. Compare a Sway CSV
export with reference measurements with:

```powershell
node bench/validate.js --sway sway_export.csv --ref reference.csv --out results/validation.md
```

Add `--hold` when the reference is a log of dial readings taken at move times, or use `--null`
instead of `--ref` for the still-building test.

The **Injection test** button on a project page adds known sub-pixel shifts to the target area of
your own photos and checks that Sway recovers them (validation test S). For PNG photos the same
test runs from the command line with the project's *Setup JSON* export:

```powershell
node bench/inject.js --photos photos_png --setup site_setup.json --out results/injection.md
```

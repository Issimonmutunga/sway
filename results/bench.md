# Sway benchmark results

Generated 2026-12-22T06:00:09.063Z, runtime 328 s.

## E1 — Main comparison (4 days, hourly, noise σ=2.5 GL, camera drift σt=2.5 px, σroll=1.5 mrad, σzoom=4e-4)

| Method | RMSE Dx (px) | P95 Dx (px) | RMSE Dy (px) | Tilt RMSE (µrad) | failures |
|---|---|---|---|---|---|
| NCC-raw | 2.6591 | 5.2534 | 2.4645 | 8057.961 | 0 |
| NCC-diff | 0.3065 | 0.6318 | 0.1361 | 928.671 | 0 |
| DIC-diff | 0.2988 | 0.6082 | 0.1396 | 905.602 | 0 |
| JEND-naive | 0.0353 | 0.0613 | 0.0393 | 123.147 | 0 |
| JEND-trans | 0.3358 | 0.6594 | 0.2917 | 1176.292 | 0 |
| JEND-nosym | 0.0154 | 0.0220 | 0.0344 | 53.765 | 0 |
| JEND | 0.0155 | 0.0220 | 0.0350 | 54.414 | 0 |

JEND uncertainty calibration: rms(z)=1.043, |z|≤2 coverage=95.8%, EDOP-predicted σDx=0.0097 px, mean reported σDx=0.0124 px.

## E2 — Image-noise sweep (RMSE Dx, px)

| noise σ (GL) | NCC-diff | DIC-diff | JEND | JEND rms(z) | EDOP σ |
|---|---|---|---|---|---|
| 1 | 0.2407 | 0.2435 | 0.0064 | 1.155 | 0.0039 |
| 2.5 | 0.2440 | 0.2507 | 0.0140 | 1.265 | 0.0097 |
| 5 | 0.2618 | 0.3159 | 0.0281 | 1.302 | 0.0190 |
| 8 | 0.3168 | 0.3987 | 0.0496 | 1.379 | 0.0292 |

## E3 — Camera roll sweep (RMSE Dx, px)

| σroll (rad) | NCC-diff | DIC-diff | JEND-trans | JEND |
|---|---|---|---|---|
| 0 | 0.0467 | 0.0485 | 0.0067 | 0.0094 |
| 0.001 | 0.2150 | 0.2156 | 0.2525 | 0.0121 |
| 0.003 | 0.6514 | 0.6650 | 0.7655 | 0.0106 |
| 0.006 | 1.3142 | 1.3321 | 1.5614 | 0.0096 |

## E4 — Heat-shimmer sweep (RMSE Dx, px)

| shimmer amp (px) | DIC-diff | JEND | JEND rms(z) |
|---|---|---|---|
| 0 | 0.2442 | 0.0134 | 1.227 |
| 0.05 | 0.2677 | 0.0314 | 1.638 |
| 0.1 | 0.2715 | 0.0577 | 1.702 |
| 0.2 | 0.3065 | 0.1132 | 1.673 |

## E7 — Burst averaging under heat shimmer (amp 0.1 px)

| frames per epoch | JEND RMSE Dx (px) | rms(z) |
|---|---|---|
| 1 | 0.0679 | 1.470 |
| 4 | 0.0408 | 1.618 |
| 16 | 0.0246 | 1.925 |

## E5 — Resolution (RMSE Dx, px and µrad)

| scale k (image) | DIC-diff px | JEND px | JEND µrad |
|---|---|---|---|
| 1 (640×480) | 0.1988 | 0.0161 | 56.339 |
| 1.5 (960×720) | 0.2832 | 0.0139 | 32.290 |
| 2 (1280×960) | 0.3821 | 0.0133 | 23.098 |

## E6 — Temporal decomposition (units: px at target centroid)

| shimmer | rate true | rate est ±σ | diurnal true | diurnal est ±σ | step true | step est ±σ | step day true | step day est | jitter σj |
|---|---|---|---|---|---|---|---|---|---|
| 0 | 0.0087 | 0.0087 ± 0.0009 | 0.0346 | 0.0348 ± 0.0013 | 0.0519 | 0.0517 ± 0.0035 | 4.200 | 4.208 | 0.0030 |
| 0.1 | 0.0087 | 0.0074 ± 0.0036 | 0.0346 | 0.0396 ± 0.0055 | 0.0519 | 0.0698 ± 0.0149 | 4.200 | 4.208 | 0.0211 |

False step alarms on step-free series: 0 / 4 runs.

# Live color preview intervals

Keep the shared 120 ms wait for now. At native speed, a 16 ms wait let
the bar chart show all 24 preview colors. With 4× CPU slowdown, that
same change increased median blocked time from 78 to 997 ms. A 50 ms
wait also increased blocking. For TIN, the next experiment should
measure how much work we can skip when only the edge color changes.

## Screening on 2026-12-14

The [preview comparison](performance-standard.md#comparing-preview-intervals)
used the app at `95ea1c8` with local benchmark changes. These results
cover one input size on a feature branch. The reviewed `develop` baseline
is still pending.

- The core 100-row CSV used seed 358 and SHA-256
  `ee271600d1fcaa3e2d813074953ea626bda5cc446e8a278a2c3a1b644ab0b943`.
- The [standard bindings](../decisions/001-core-benchmark-dataset.md)
  produced 40 bars and a TIN with 187 base triangles, depth 3 and 11,968
  leaves in optimized color mode. Both TIN modes drew the same geometry.
- Headless Chrome 158.0.8127.108 ran at 1366 × 768 on Windows 10.0.26300
  x64 with an Intel Core i5-1235U, 12 logical processors and 19.7 GiB of
  RAM. Windows reported 59 Hz. The browser's idle estimates ranged from
  59.88 to 60.24 Hz.
- Each row summarizes five fresh trials after one excluded warm-up.
  None of the 90 measured trials kept every frame and every preview gap
  within 16.7 ms. Neither candidate qualified for confirmation.

## Results

The table gives medians, with times in milliseconds. **Frame** and **Gap**
give each trial's longest frame interval and longest wait for a visible
color change, including the first update. Parentheses show the
[interquartile range](performance-standard.md#repeated-trials) of the
longest gap. **Colors** counts observed changes out of 24 inputs.
**Blocked** sums the time beyond 50 ms in overlapping main-thread tasks.

| Chart | CPU | Wait | Frame | Gap (IQR) | Colors | Elapsed | Blocked |
|---|---:|---:|---:|---:|---:|---:|---:|
| Bar | 1× | 120 | 17.0 | 133.4 (0.2) | 5 | 516.7 | 0 |
| Bar | 1× | 50 | 16.9 | 66.6 (0.1) | 9 | 417.1 | 0 |
| Bar | 1× | 16 | 16.9 | 16.9 (0.0) | 24 | 400.1 | 0 |
| Bar | 4× | 120 | 100.1 | 150.0 (0.1) | 8 | 924.4 | 78 |
| Bar | 4× | 50 | 183.4 | 183.4 (16.7) | 24 | 2237.0 | 944 |
| Bar | 4× | 16 | 149.7 | 149.7 (16.3) | 24 | 2276.1 | 997 |
| TIN automatic | 1× | 120 | 49.9 | 133.4 (0.1) | 5 | 524.1 | 0 |
| TIN automatic | 1× | 50 | 66.6 | 83.5 (16.7) | 11 | 559.0 | 0 |
| TIN automatic | 1× | 16 | 83.3 | 83.3 (16.6) | 24 | 887.7 | 1 |
| TIN automatic | 4× | 120 | 400.0 | 400.0 (66.6) | 24 | 6963.1 | 5645 |
| TIN automatic | 4× | 50 | 433.2 | 433.2 (83.3) | 24 | 7421.8 | 6128 |
| TIN automatic | 4× | 16 | 450.0 | 450.0 (66.6) | 24 | 6866.9 | 5588 |
| TIN full | 1× | 120 | 50.1 | 133.4 (0.1) | 5 | 533.2 | 0 |
| TIN full | 1× | 50 | 83.2 | 83.4 (32.9) | 11 | 556.5 | 0 |
| TIN full | 1× | 16 | 83.2 | 83.2 (16.7) | 24 | 907.8 | 0 |
| TIN full | 4× | 120 | 400.0 | 400.0 (100.0) | 24 | 6589.8 | 5328 |
| TIN full | 4× | 50 | 399.9 | 399.9 (50.0) | 24 | 6665.1 | 5350 |
| TIN full | 4× | 16 | 416.8 | 416.8 (66.6) | 24 | 6866.7 | 5593 |

On throttled TIN, 29 of 30 trials showed all 24 colors. The driver
waited for each frame to send the next input, so the median sequence
took 6.6 to 7.4 seconds. Shortening the wait gave no consistent reduction
in the longest gap. These trials exclude the native picker, the final
save and chart height drags.

## Interpreting small misses

In a separate check, we prepared the same bar chart and read the SVG fill
on 25 successive animation frames without sending input. After one warm-up
per profile, all five idle trials on each profile had at least one of their
24 intervals exceed 16.7 ms. At native speed the longest idle intervals
ranged from 16.8 to 17.2 ms. The 16 ms bar preview's 16.8 to 17.0 ms
range overlaps that idle variation. The strict score still counts these
misses, but they give little evidence of a redraw delay. At 4× slowdown
the worst idle interval was 33.3 ms, well below the 16 ms preview's
median worst frame of 149.7 ms.

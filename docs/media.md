# UI gallery and media sources

All popup and page-overlay screenshots were captured from the actual local **3.7.0** extension loaded unpacked in an isolated Chromium session. The local playground uses original geometric artwork and contains no account data. The popup uses its normal system-font fallback if Google Fonts is unavailable.

## Popup

![Light and dark popup overview](images/ui-overview.png)

| Fig | Dark appearance | Site drawer |
| --- | --- | --- |
| ![Fig popup](images/popup-fig.png) | ![Dark popup](images/popup-dark.png) | ![Site settings drawer for the local sample host](images/site-settings.png) |

## Four palettes

![Actual popup captures in Fig, Sage, Clay, and Tide](images/palettes.png)

Individual full-size captures: [Fig](images/popup-fig.png), [Sage](images/popup-sage.png), [Clay](images/popup-clay.png), [Tide](images/popup-tide.png), [dark](images/popup-dark.png).

## Interaction demo

![Real hover, drag preview, and PNG quick-save](demo.gif)

[MP4 version](demo.mp4) · [Hover pill](images/hover-pill.png) · [Browser drop preview](images/transfer-result.png) · [PNG save completion](images/quick-save.png)

The recording shows a static WebP sample being prepared by DragAnything, a drag from its real floating handle into an in-page preview target, and a click on the real **↓** button to save the converted PNG. The target receives the source URI for a browser preview. It does not save a desktop file or prove external application compatibility. The final quick-save was checked as a completed `image/png` download and decoded successfully as a **1200 × 899** PNG.

The GIF loops indefinitely and is optimized for a README. The MP4 is included for a cleaner, controllable playback option. The original capture's idle lead-in was trimmed; the recorded browser UI was not replaced with a mockup.

## Blob mascot

![Smooth gradient DragAnything mascot](images/mascot.png)

The README header uses an **animated PNG (APNG)** so the gradient, antialiased edges, and full transparency stay smooth on light and dark GitHub themes. It animates without embedded scripts or CSS, with subtle eye glances, a curious expression, and single/double blinks over an eight-second loop. The body and cursor geometry are taken from the existing mascot in `src/popup.html`; the README treatment adds a violet-to-indigo gradient.

- [Animated PNG](images/mascot.png) — 480 × 480, displayed at 120 × 120 in the README. Full alpha transparency avoids GIF's hard edge cutoff.
- [Static PNG](images/mascot-still.png) — transparent still for other uses.
- [GIF fallback](images/mascot.gif) — alternative for software without APNG support; GIF transparency has a harder edge.
- [SVG](images/mascot.svg) — scalable, static gradient source geometry.

## Recreate the assets

The extension has no build dependencies. The following tools are only for maintaining its documentation.

### Local sample

```sh
node docs/scripts/serve.mjs
```

Load the extension, open the printed URL, and refresh it. `docs/demo/artwork.svg` is the editable original. `quiet-orbit.webp` is the raster sample used to exercise PNG conversion. Neither asset is downloaded from a stock image service.

### Mascot and screenshot boards

Install [Pillow](https://pillow.readthedocs.io/) in your preferred Python environment, then run:

```sh
python docs/scripts/build_mascot.py
python docs/scripts/build_media.py
python docs/scripts/check_docs.py
```

The first script reads the existing mascot paths from the popup and renders the APNG, static PNG, GIF fallback, and SVG. The second arranges `popup-*.png` captures into `ui-overview.png` and `palettes.png`; it does not redraw or alter the controls. Capture fresh popup images after UI changes before rebuilding the boards. Use the same crop and a settled palette transition for each screenshot.

### Interaction capture

Use an isolated browser with the unpacked extension enabled. Keep private tabs and account details out of the capture.

1. Open the local playground at a **1080 × 780** viewport.
2. Start a screen recording with the pointer visible.
3. Hover over the sample; wait for the **PNG** pill.
4. Drag the grip/format side into the preview target.
5. Hover again and click **↓**; leave the completion card visible briefly.
6. Stop the recording and trim any idle lead-in.

With FFmpeg on your PATH, export both media files in PowerShell:

```powershell
./docs/scripts/build_demo.ps1 -InputVideo ./recording.mp4 -StartSeconds 0 -DurationSeconds 12
```

The script creates `docs/demo.mp4` and an infinitely looping `docs/demo.gif` at 960 px wide and 12 fps. Pass the useful segment's actual start and duration; do not use `docs/demo.mp4` as the input because that is an output path.

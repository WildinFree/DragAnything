# UI gallery and media sources

All popup and page-overlay screenshots were captured from the actual local **3.7.0** extension loaded unpacked in an isolated Chromium session. These captures remain from 3.7.0; 3.8.0 introduced buffering on the first video/audio drag/save attempt; 3.8.1 also requires a 250 ms hold before moving. A second deliberate drag may be needed after readiness. The Windows demo uses MDN CC0 media; the separate browser-preview playground uses original geometric artwork. The popup uses its normal system-font fallback if Google Fonts is unavailable.

## Popup

![Light and dark popup overview](images/ui-overview.png)

| Fig | Dark appearance | Site drawer |
| --- | --- | --- |
| ![Fig popup](images/popup-fig.png) | ![Dark popup](images/popup-dark.png) | ![Site settings drawer for the local sample host](images/site-settings.png) |

## Four palettes

![Actual popup captures in Fig, Sage, Clay, and Tide](images/palettes.png)

Individual full-size captures: [Fig](images/popup-fig.png), [Sage](images/popup-sage.png), [Clay](images/popup-clay.png), [Tide](images/popup-tide.png), [dark](images/popup-dark.png).

## Interaction demo

![Windows split-screen photo and video file drops into File Explorer](demo.gif)

[MP4 version](demo.mp4) · [Windows result screenshot](images/windows-split-screen.png) · [Photo/video sources](demo/SOURCES.md)

The recording shows **Windows split screen**, with Chrome for Testing on the left and File Explorer on the right. The user manually drags the extension's **JPG** grip into the empty **Saved Media** folder, then drags the **MP4** grip into the same folder. Both files appear in Explorer. These are actual native file drops, captured in one continuous take and trimmed to the two gestures.

The saved files have the same SHA-256 hashes as their sources: a **660 × 480 JPEG** and a **960 × 540 H.264 MP4** lasting about five seconds. The demonstration verifies this Windows/browser combination; destination support can vary on other systems.

The GIF loops indefinitely at 1280 px wide. The 1600 × 900 MP4 is included for cleaner, controllable playback. Idle time and the return to chat were trimmed; the browser and File Explorer UI were not replaced with mockups.

Other workflow captures: [WebP hover pill](images/hover-pill.png), [in-page preview](images/transfer-result.png), and [PNG quick-save completion](images/quick-save.png). That separate quick-save was decoded successfully as a **1200 × 899 PNG**.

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

For the Windows file-drop scene, open `/docs/demo/windows.html` on that server. It contains the bundled photo and five-second video documented in [media sources](demo/SOURCES.md).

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

1. Open `/docs/demo/windows.html` in the browser, beside an empty File Explorer folder. Keep both windows visible in Windows split screen.
2. Start a **desktop** recording with the pointer visible, and verify it is writing frames before performing the gestures. Browser-only capture cannot include Explorer.
3. Hover over the photograph and drag the **JPG** grip into the folder.
4. Hover over the mini video, wait for readiness, and drag the **MP4** grip into the same folder.
5. Leave both saved files visible briefly, then stop the recording.
6. Trim idle time and any other windows from the finished clip. Verify the downloaded files against their source bytes.

With FFmpeg on your PATH, export both media files in PowerShell:

```powershell
./docs/scripts/build_demo.ps1 -InputVideo ./recording.mp4 -StartSeconds 0 -DurationSeconds 12
```

The script creates `docs/demo.mp4` and an infinitely looping `docs/demo.gif` at 1280 px wide and 12 fps. Use `-GifWidth` to change the GIF width. Pass the useful segment's actual start and duration; do not use `docs/demo.mp4` as the input because that is an output path.

# Development

## Repository layout

```text
DragAnything/
├── manifest.json           Manifest V3 entry points and permissions
├── icons/                  Browser toolbar/install icons
├── src/
│   ├── background.js       Downloads, request observation, streaming fetches
│   ├── page-bridge.js      Main-world media, Blob, audio, and site metadata bridge
│   ├── content.js          Detection, buffering, PNG conversion, drag and save UI
│   ├── popup.html          Popup structure and original blob mascot
│   ├── popup.css           Material 3 Expressive palettes and motion
│   └── popup.js            Settings, site scope, controls, and mascot blinking
└── docs/
    ├── demo/               Sample media, browser preview, Windows recording page
    ├── images/             Actual UI captures and mascot assets
    ├── demo.gif            Looping browser interaction capture
    └── scripts/            Loopback server, asset generation, and media checks
```

The extension uses plain JavaScript, HTML, CSS, and browser APIs. There is no bundler, npm runtime dependency, or build step. The optional documentation server requires Node.js. Mascot/media tooling requires Python and Pillow; these are not extension runtime dependencies.

## Edit and reload

1. Load the repository root as an unpacked extension.
2. Edit the source files.
3. Select **Reload** in the browser extensions page.
4. Refresh the test webpage. For a background worker, open its **Inspect views / service worker** link from the extension card.

JavaScript parse checks:

```sh
node --check src/background.js
node --check src/content.js
node --check src/page-bridge.js
node --check src/popup.js
node --check docs/scripts/serve.mjs
```

After documentation changes, run `python docs/scripts/check_docs.py` with Pillow installed to check local links, raster asset decoding, and GIF loop metadata.

## Drag-guard regression checks

With the real unpacked extension loaded, start the local server and open its `docs/demo/index.html` page in an active browser tab. Hover over the sample, then evaluate [the browser checks](../tests/drag-guard.browser.js) in that page; the script drives DOM events through the actual content script rather than mocking extension internals. It covers fast/held drags on media and the Shadow DOM grip, stale holds, video buffering/cancellation, and the explicit save button. The last check saves a sample PNG to the browser's download folder.

For an existing isolated agent-browser session named `draganything-test`, select its demo tab, then run in PowerShell:

```powershell
agent-browser --session draganything-test hover '#sample'
Get-Content -Raw tests/drag-guard.browser.js | agent-browser --session draganything-test eval --stdin
```

## Manual verification

Use `node docs/scripts/serve.mjs` and the printed local URL to start with a stable sample you control.

| Check | Expected behavior |
| --- | --- |
| Popup defaults | On, Blob, 60 MB, all four capture chips enabled, Fig palette. |
| Accidental drag | A quick flick on the media or grip is cancelled. Hold the primary mouse button for 250 ms before moving to start a deliberate transfer. |
| Static WebP | Hover shows a pill; prepared conversion shows PNG. Clicking ↓ saves a valid PNG when conversion succeeds. |
| Real drag | Dragging to the playground previews the source URI. Try an external file destination separately to verify the native file drop. |
| Site override | Select Direct on a normal webpage, reopen the popup, and confirm persistence. Clear with the scope tag. |
| Site/global pause | Pause the site or turn power off; the drag UI/actions stop. Restore both before the next check. |
| Appearance | All four palettes render; light/dark follows the browser preference. |
| Other media | Try a direct video/audio file, inline SVG, CSS background, and readable Canvas. |
| Edge cases | Avatar filtering, oversized input, animated WebP/AVIF, tainted Canvas, and unavailable source. |
| Download UI | Normal download UI returns after completion, cancellation, or the safety timeout. |

The committed demo shows native photo and video file drops into File Explorer on Windows with Chrome for Testing. It is not a compatibility certification for every browser, social site, desktop app, or operating system.

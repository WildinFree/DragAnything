<p align="center">
  <img src="docs/images/mascot.png" width="120" height="120" alt="DragAnything's smooth purple gradient blob mascot blinking and looking around in a gentle loop">
</p>
<h1 align="center">DragAnything</h1>
<p align="center"><strong>See it. Drag it. Keep it.</strong></p>
<p align="center">Bring images, video, audio, SVGs, and Canvas artwork out of your browser.</p>
<p align="center"><strong>Chrome &amp; Brave</strong> &nbsp;·&nbsp; Manifest V3 &nbsp;·&nbsp; v3.8.1</p>
<p align="center">
  <a href="#install">Install</a> &nbsp; / &nbsp;
  <a href="#in-action">Demo</a> &nbsp; / &nbsp;
  <a href="docs/README.md">Documentation</a> &nbsp; / &nbsp;
  <a href="https://github.com/WildinFree/DragAnything/issues">Report an issue</a>
</p>

---

Hover over media, grab the floating handle, and drag it to your Desktop, a folder, or an app that accepts file drops. Prefer a click? The **↓** button saves it for you. Static WebP and AVIF images can become PNGs automatically, right in the browser.

## In action

![Windows split-screen demo: drag a JPG photo from the browser into File Explorer, then drag a short MP4 video into the same Saved Media folder](docs/demo.gif)

*Real Windows split-screen recording: a JPG photo and a short MP4 video are dragged from the browser into the same File Explorer folder. Both saved files were verified against the originals. [Watch the MP4](docs/demo.mp4) · [Demo media sources](docs/demo/SOURCES.md).*

## A small handle, a useful set of tools

- **Drag more than pictures.** Accessible images, direct video/audio files, inline SVG, CSS backgrounds, and readable Canvas elements.
- **Keep useful formats.** Convert static WebP/AVIF to PNG when preparation succeeds; preserve detected animation in its original format.
- **Buffer only when needed.** Video/audio buffering starts when you try to drag or save, with a progress card and **Cancel ×**. Images prepare after a short, intentional hover.
- **Choose how to transfer.** Local Blob buffering, direct media URLs, or a Save As workflow, with preferences remembered per site.
- **Find better sources.** Best-effort original/HD resolution for supported page structures, including Instagram/Threads, Pinterest, X, Reddit, and TikTok.
- **Stay out of the way.** Filter small icons, logos, and avatars. Temporarily quiet the download bubble during transfers, then restore it.
- **Make it yours.** Fig, Sage, Clay, and Tide palettes, automatic light/dark appearance, and a blinking blob mascot.

![Actual DragAnything popup in light and dark modes](docs/images/ui-overview.png)

## Install

1. [Download the ZIP](https://github.com/WildinFree/DragAnything/archive/refs/heads/main.zip) and extract it to a permanent folder, or clone it:

   ```sh
   gh repo clone WildinFree/DragAnything
   ```

2. Open `chrome://extensions/` or `brave://extensions/`.
3. Turn on **Developer mode** → **Load unpacked** → select the folder containing `manifest.json`.
4. Pin DragAnything and **refresh your open webpages**.

No build step, account, or API key is required. Keep the unpacked folder where you installed it.

**Updating?** Replace the existing folder's files (or pull the latest Git changes), click **Reload** on the extension card, then refresh your webpages. [Full setup guide →](docs/getting-started.md)

## Use it

1. **Hover** over a supported piece of media. The floating pill shows its format.
2. **Hold for a quarter-second, then drag** the grip/format side to a folder or compatible application. The first video/audio drag starts buffering; wait for readiness and drag again. Use **×** to cancel.
3. Or click **↓** to save. **Shift-click ↓** to request a Save As location.

Open the toolbar popup to pause a site, change the transfer mode, adjust the buffer cap, or choose a palette.

| Transfer mode | Behavior |
| --- | --- |
| **Blob** · default | Buffer video/audio on the first drag or save; prepare images after a 350 ms hover pause. The input cap defaults to **60 MB**, adjustable from **10–150 MB**. |
| **Direct** | Drag the resolved source URL without normal Blob pre-buffering. Enabled image conversion can still prepare an image. |
| **Bypass** | Keep buffering enabled and make the **↓** button request a Save As picker, with a download fallback. |

Modes are remembered per hostname on normal webpages. Bypass changes the save button; it does not open a picker when you drag or override browser policy. [All controls and defaults →](docs/settings.md)

## What works, and where

DragAnything targets **Chrome and Brave** using Chromium's file-drag and extension APIs. Desktop, File Explorer, Finder, and media/design apps can accept transfers when the destination supports them. Other browsers and individual apps need their own testing.

Sources must expose accessible media. **DRM, HLS/DASH segments, and general YouTube/Netflix/Twitch stream downloading are not supported.** Cross-origin restrictions, expiring URLs, site changes, unreadable Canvas elements, and browser/device policies can affect a transfer. HD selection is best effort.

If a drop fails, try the **↓** button or another transfer mode. [Troubleshooting →](docs/troubleshooting.md)

## Privacy at a glance

Media preparation and PNG conversion happen in the browser. The extension has no analytics integration or media-upload backend in this source. It requests broad site access to detect/fetch media, observes media response metadata, and stores preferences with browser sync storage. Some source requests use your existing site session. The popup loads fonts from Google Fonts.

The global and per-site switches pause the drag UI/actions; browser site-access settings or disabling the extension provide broader access control. [Permissions and network details →](docs/privacy.md)

## Explore the project

| Resource | Contents |
| --- | --- |
| [Documentation](docs/README.md) | Setup, settings, troubleshooting, and privacy. |
| [UI gallery & media](docs/media.md) | All palettes, dark mode, screenshots, GIFs, and asset sources. |
| [Development](docs/development.md) | Architecture, reload workflow, and manual verification. |
| [Local playground](docs/demo/index.html) | Original sample artwork and a browser drop preview. Run `node docs/scripts/serve.mjs`, then open the printed URL. |

The extension lives in `src/`; browser entry points and permissions are declared in `manifest.json`. Documentation assets and their generation tools live in `docs/`.

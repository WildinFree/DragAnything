# Getting started

## Install in Chrome or Brave

1. [Download the repository ZIP](https://github.com/WildinFree/DragAnything/archive/refs/heads/main.zip) and extract it to a permanent folder. Alternatively, run `gh repo clone WildinFree/DragAnything`.
2. Open `chrome://extensions/` in Chrome or `brave://extensions/` in Brave.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the folder containing `manifest.json`. Choose the extension root, not `src`, `docs`, or the ZIP itself.
5. Pin DragAnything from the browser's extensions menu.
6. Refresh existing webpages so the media bridge and content script are loaded.

There is no build step, account, API key, or package installation required to use the extension. Keep the unpacked folder in place: the browser loads the extension from it.

## Drag a file

1. Open a normal webpage containing an image, video, or audio clip.
2. Hover over the media until the floating pill appears. Its label shows the detected format; a prepared WebP/AVIF conversion can show **PNG**.
3. Hold the primary mouse button for about **250 ms (a quarter-second) before moving**, then drag the grip/format side of the pill, or the media itself, to the Desktop, File Explorer, Finder, or an application that accepts Chromium file drops.
4. Release over the destination. Support depends on the destination app and operating system.

A quick flick is cancelled and shows “Hold briefly, then drag to save.” Release and try again with the short hold. The **↓** save button still works with a normal click.

For video or audio in Blob/Bypass mode, the first drag starts buffering and shows a progress card. Wait for readiness and drag again. Click **×** on the card to cancel the transfer. Scrolling, watching, or hovering does not start extension video/audio buffering; the site's own player can still download media. The source must expose a downloadable file; DRM and segmented streaming are outside the extension's scope.

![DragAnything's floating format and save pill](images/hover-pill.png)

## Save without dragging

- Click the pill's **↓** button for a quick save. The normal save path uses Downloads or your browser's configured download behavior.
- **Shift-click ↓** to request a Save As location for that save.
- Choose **Bypass** in the popup to make the **↓** button request a Save As picker on that site. If the file picker is unavailable or fails, the code falls back to a download path.

Bypass changes the save button behavior; it does not turn a drag gesture into a Save As dialog. The name refers to an alternate save path, not a way to override browser or device policy.

## Update an unpacked installation

1. Replace the files in the existing extension folder with the latest repository contents. If you used Git, pull the latest changes instead.
2. Select **Reload** on the extension card in the browser's extensions page.
3. Refresh the webpages where you want to use DragAnything.

Reloading the same installed extension normally retains its saved settings. Removing the extension can clear extension storage.

## Try the local playground

From the repository root:

```sh
node docs/scripts/serve.mjs
```

Open the printed loopback URL. The default is `http://127.0.0.1:4173`. If that port is occupied, set the `PORT` environment variable before starting the server. The server listens only on `127.0.0.1`.

Hover over **Quiet orbit**, drag it into the preview target, then hover again and click **↓** to save. The target displays the media URL's preview; the save button performs the actual file download. You can also drag the artwork straight to your Desktop to try your browser/OS combination.

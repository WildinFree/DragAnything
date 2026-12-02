# Troubleshooting

| Symptom | What to try |
| --- | --- |
| No floating pill | Refresh the page after installation/reload. Check global power, the site's pause switch, the **Pill** setting, and browser site access. Try a large image: avatars, circular profile pictures, logos, and small icons are intentionally filtered. |
| Nothing happens on a browser settings page | Try a normal HTTP(S) webpage. Browser internal pages, extension pages, the Chrome Web Store, and other protected pages restrict content scripts. Local file access requires a separate browser extension setting and is not the recommended demo route. |
| A quick drag is cancelled | Hold the primary mouse button for about a quarter-second before moving, then drag. This prevents accidental flicks from starting transfers. You can still click **↓** to save immediately. |
| Video says buffering or resolving | In Blob/Bypass mode, attempt the drag to start buffering, wait for readiness, then drag again. Use **×** to cancel. Try Direct mode if a suitable direct file URL exists. |
| File exceeds the buffer cap | Raise the per-media cap, up to 150 MB, if appropriate. Otherwise try Direct mode or the save button. A file-picker save can still fall back to the browser download path when local buffering cannot complete. |
| Destination receives a link, rejects a drop, or imports nothing | Try Desktop/File Explorer/Finder, or save with **↓** first and import the saved file. File drops depend on the destination app, OS, browser, and source URL. |
| Save location is not requested | Shift-click **↓**, or choose Bypass and click **↓**. A direct file picker is used where available; fallback downloads follow browser behavior. |
| A browser or managed-device policy blocks a download | Use only save methods permitted by that browser/device. Bypass is an alternate save workflow and does not override policy. |
| WebP/AVIF is still the original format | Enable **WebP → PNG**, hover long enough for preparation, and retry. Detected animation is intentionally preserved. Decode failures, unreadable sources, and the conversion size guard can leave the original format. |
| PNG conversion uses a lot of memory | Reduce the buffer cap or disable conversion. Decoded pixels and PNG output can use more memory than the compressed source. The converter refuses images above 36 million pixels. |
| A Canvas cannot be exported | Cross-origin/tainted canvases can reject readback. Try the underlying image or another accessible source. |
| Download bubble remains visible | Suppression depends on the browser's download UI API and is temporary. Normal browser UI is restored after a transfer or a safety timeout. Browser policies and other extensions may affect it. |
| A social site's media no longer resolves | Refresh, open the individual post, and try again. Site APIs, session requirements, signed URLs, and page structures can change. |

## Unsupported media

DragAnything transfers accessible media files; it does not decrypt DRM or assemble HLS/DASH segments. The implementation excludes common segmented URLs such as `.m3u8`, `.mpd`, `.m4s`, and transport-stream chunks. YouTube, Netflix, and Twitch-style streaming is not a supported general video-download workflow. A `blob:` URL may represent an unexportable MediaSource stream rather than a downloadable Blob.

HD extraction is best effort. Browser access, source permissions, login state, and destination support all affect the result.

## Report a reproducible issue

Open a [GitHub issue](https://github.com/WildinFree/DragAnything/issues) with the extension version, browser/version, OS, media type, transfer mode, and steps to reproduce. Include a public sample URL or the local playground result when possible. Remove private media URLs, session tokens, cookies, and account information from screenshots or logs.

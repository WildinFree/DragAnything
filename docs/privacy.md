# Privacy and permissions

This page describes the source in this repository, version **3.8.0**.

## Browser permissions

| Permission | Purpose in the code |
| --- | --- |
| `storage` | Saves preferences, palette, paused hostnames, and per-host transfer modes using `chrome.storage.sync`. Your browser may sync these settings if extension sync is enabled. |
| `downloads` | Starts saves, checks download results, and handles download failures. |
| `downloads.ui` | Temporarily suppresses the browser's download bubble/shelf around DragAnything transfers, then restores it. |
| `webRequest` | Observes eligible media response URLs and headers to discover direct audio/video files. It is not a blocking request permission. |
| `<all_urls>` host access | Runs media detection on eligible pages/frames and lets the background worker fetch media from their source hosts. Browser-protected pages remain restricted. |

The main-world bridge and isolated content script run at `document_start` in matching frames. The bridge observes Blob object URLs, JavaScript audio playback, selected social-site responses, and page metadata. The background worker observes media response metadata across matching URLs.

## Network behavior

- Media preparation and saving make requests to the media's original host. Extension-initiated video/audio buffering starts on a drag/save attempt, rather than scrolling or hovering. The site's own media playback can still make network requests. HEAD probes may be used to determine file information.
- Site-specific resolution may query the current site's own APIs. Some requests use your existing site credentials/session; the background fetch path can retry an unauthorized request with credentials included.
- The popup requests **Bricolage Grotesque** and **Plus Jakarta Sans** from Google Fonts (`fonts.googleapis.com` / `fonts.gstatic.com`). System fonts are used if those resources are unavailable. This is not a fully offline extension.
- The source contains no analytics SDK, advertising integration, or extension-operated media-upload backend. Media is processed in the browser rather than sent to a conversion service.

## Storage and controls

Settings, including hostnames with custom modes or pauses, go into browser extension sync storage. Media blobs, resolved URLs, and probe caches are held in memory rather than written into settings. Files you choose to save are written through the browser's download or file-picker workflow.

Global Off and per-site pause stop the drag interface and actions. They do **not** remove the installed page bridge or unregister the background observer. To restrict page access, use the browser's extension **Site access** controls. Disable or remove the extension to stop its extension-wide activity. Previously injected page hooks remain in a page until that page is reloaded.

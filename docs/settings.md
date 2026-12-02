# Settings reference

Open DragAnything from the browser toolbar. Changes are saved automatically through `chrome.storage.sync`.

## Transfer modes

| Mode | What it does | When to use it |
| --- | --- | --- |
| **Blob** — default | Buffers video/audio into a local Blob URL on the first drag/save attempt. Wait for readiness, then drag again; the progress card's **×** cancels buffering. Images prepare after a 350 ms hover pause. | Start here for normal file transfers. |
| **Direct** | Uses the resolved media URL without normal Blob pre-buffering. Enabled WebP/AVIF conversion can still fetch an image. | Try this if buffering fails or a destination accepts a direct URL more reliably. |
| **Bypass** | Keeps buffering enabled and makes the pill's **↓** button request a Save As picker, with a download fallback. | Use when you want to choose the save location or a drag is rejected. |

On an HTTP(S) tab, selecting a mode creates an override for that exact hostname. The scope tag above the buttons shows the hostname. A custom setting shows **×**; click that tag to clear the override and inherit the global default. The usual global default is Blob. On a tab without an HTTP(S) host, the popup edits the global transfer default.

## Controls and defaults

| Control | Default | Behavior |
| --- | --- | --- |
| **Drag protection** | 250 ms hold | Hold the primary mouse button briefly before moving the grip or media. Quick accidental drags are cancelled; explicit **↓** clicks remain immediate. |
| **On / Off** | On | Enables or pauses the drag UI and actions globally. |
| **Site settings** | Enabled on all hosts | The arrow beside the power button opens a drawer for pausing the current hostname. The hostname in the footer also opens it. |
| **Buffer cap** | 60 MB | Per-media input buffer limit, adjustable from 10 to 150 MB in 10 MB steps. It is not a total browser-memory limit; decoded images and converted PNGs can require additional memory. Dimmed in Direct mode. |
| **HD** | On | Tries higher-quality originals and site-specific metadata where available. It cannot create resolution absent from the source. |
| **Pill** | On | Shows the floating grip, format label, and save button. Turning it off hides the pill; native media dragging can still work. |
| **SVG & BG** | On | Enables extra capture for inline SVG, CSS backgrounds, and readable Canvas elements. |
| **WebP → PNG** | On | Converts decodable static WebP and AVIF images to PNG when buffering/conversion succeeds. Detected animated sources retain their original format. |
| **Palette** | Fig | Choose Fig, Sage, Clay, or Tide. The popup and page overlay follow the selected palette. Light/dark appearance follows the browser/system color preference. |

![Four palette options](images/palettes.png)

## Site settings

![Expanded site drawer](images/site-settings.png)

The screenshot uses the local playground host, `127.0.0.1`. Hostnames are stored exactly: `example.com` and `www.example.com` can have separate settings. Site pause and the global power button are separate controls; turning global power on does not clear a site's pause.

Pausing stops the drag UI and transfer actions. It does not uninstall the page scripts or unregister the background media observer. See [privacy and permissions](privacy.md) for browser-level site access controls.

# Release notes

## 3.8.1 — Accidental-drag protection

- Hold the primary mouse button for 250 ms before moving a floating grip or media item.
- Quick drags are cancelled before video/audio buffering, download registration, or file payload creation.
- Releasing/cancelling the pointer or leaving the window clears the hold, so it cannot authorize a later accidental gesture.
- Explicit **↓** saves keep their normal single-click behavior.

## 3.8.0 — ZIP v13

- Video/audio buffering now begins on a drag or save attempt, rather than proactively while browsing.
- Image preparation waits for a 350 ms hover pause.
- The buffering progress card exposes a working **Cancel ×** action that aborts the fetch.
- In Blob/Bypass mode, attempt the first video/audio drag, wait for readiness, then drag again.
- Existing transfer modes, format conversion, palettes, and download UI suppression remain available.

The site’s own video/audio playback can still use bandwidth. Existing screenshots and the Windows demo document version 3.7.0; their capture provenance is retained in [media documentation](media.md).

// DragAnything v3.8.1 - Content Script (ISOLATED World)
// Pure Chrome extension for dragging HD videos, images, audio clips, SVGs & Canvas directly onto your PC.
(() => {
  'use strict';
  if (window.__DRAG_ANYTHING_CONTENT__) return;
  window.__DRAG_ANYTHING_CONTENT__ = true;

  const HOST = (window.location.hostname || '').toLowerCase();
  const IS_IG = /(^|\.)instagram\.com$/.test(HOST);
  const IS_THREADS = /(^|\.)threads\.(net|com)$/.test(HOST);
  const IS_META = IS_IG || IS_THREADS;
  const IS_PIN = /(^|\.)pinterest\.[a-z.]+$/.test(HOST);
  const IS_X = /(^|\.)(x|twitter)\.com$/.test(HOST);
  const IS_TIKTOK = /(^|\.)tiktok\.com$/.test(HOST);
  const IS_REDDIT = /(^|\.)reddit\.com$/.test(HOST);
  const IS_MSE_ONLY_HOST = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|netflix\.com|twitch\.tv)$/.test(HOST);

  const VALID_TRANSFER_MODES = ['blob', 'direct', 'bypass'];
  const DRAG_HOLD_MS = 250;
  let dragPress = null;

  const DEFAULT_SETTINGS = {
    enabled: true,
    transferMode: 'blob',     // default ('blob' | 'direct' | 'bypass')
    siteTransferModes: {},    // hostname -> 'blob' | 'direct' | 'bypass'
    upgradeHD: true,
    showBadge: true,
    extraMedia: true,
    convertWebp: true,
    maxBufferMB: 60,
    palette: 'fig',           // 'fig' | 'sage' | 'clay' | 'tide'
    disabledHosts: []
  };

  let settings = { ...DEFAULT_SETTINGS };
  let policyBlockDetected = false;

  function normalizeSettings(raw) {
    const s = { ...DEFAULT_SETTINGS, ...(raw || {}) };
    if (!VALID_TRANSFER_MODES.includes(s.transferMode)) {
      if (raw && raw.directSaveBypass) s.transferMode = 'bypass';
      else if (raw && raw.prebufferBlob === false) s.transferMode = 'direct';
      else s.transferMode = 'blob';
    }
    if (!['fig', 'sage', 'clay', 'tide'].includes(s.palette)) s.palette = 'fig';
    if (typeof s.extraMedia !== 'boolean') {
      s.extraMedia = raw && (raw.enableCanvas === false || raw.enableBgImages === false) ? false : true;
    }
    s.convertWebp = s.convertWebp !== false;
    s.maxBufferMB = Math.max(10, Math.min(150, Number(s.maxBufferMB) || 60));
    if (!Array.isArray(s.disabledHosts)) s.disabledHosts = [];
    const cleanMap = {};
    if (s.siteTransferModes && typeof s.siteTransferModes === 'object' && !Array.isArray(s.siteTransferModes)) {
      for (const [k, v] of Object.entries(s.siteTransferModes)) {
        if (typeof k === 'string' && VALID_TRANSFER_MODES.includes(v)) {
          cleanMap[k.toLowerCase()] = v;
        }
      }
    }
    s.siteTransferModes = cleanMap;
    return s;
  }

  function getEffectiveTransferMode() {
    if (HOST && settings.siteTransferModes && VALID_TRANSFER_MODES.includes(settings.siteTransferModes[HOST])) {
      return settings.siteTransferModes[HOST];
    }
    return settings.transferMode || 'blob';
  }

  function shouldPrebuffer() {
    return getEffectiveTransferMode() !== 'direct';
  }

  function shouldDirectBypass() {
    return getEffectiveTransferMode() === 'bypass' || policyBlockDetected;
  }

  function getMaxSingleBlobBytes() {
    return settings.maxBufferMB * 1024 * 1024;
  }

  function isActiveOnThisSite() {
    if (!settings.enabled) return false;
    if (Array.isArray(settings.disabledHosts) && settings.disabledHosts.includes(HOST)) {
      return false;
    }
    return true;
  }

  try {
    chrome.storage.sync.get(null, (items) => {
      settings = normalizeSettings(items);
      applyPaletteToUI();
      if (!isActiveOnThisSite()) {
        disarmCurrent();
        hideBadge();
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      const merged = { ...settings };
      for (const key of Object.keys(changes)) {
        merged[key] = changes[key].newValue;
      }
      settings = normalizeSettings(merged);
      applyPaletteToUI();
      if (!isActiveOnThisSite()) {
        disarmCurrent();
        hideBadge();
      } else if (!settings.showBadge) {
        hideBadge();
      } else if (armedState && armedState.candidate) {
        const refreshed = resolveCandidateSync(armedState.candidate);
        if (refreshed) {
          armedState.resolved = refreshed;
          if (settings.convertWebp && refreshed.url) {
            const cached = getCachedBlob(refreshed.url);
            if (cached && cached.convertible && !cached.pngBlobUrl) {
              ensureEntryPngConverted(refreshed.url, cached);
            }
          }
          updateBadge(armedState.candidate.mediaEl, refreshed);
        }
      }
    });
  } catch (_) {}

  // ---------------- Local Synchronous Media Registry ----------------
  const mediaIndex = {
    byAssetKey: new Map(),
    byCode: new Map(),
    byPk: new Map(),
    byTweetId: new Map(),
    byPinId: new Map(),
    headProbes: new Map(),
    verifiedBlobs: new Map(),
    canvasBlobs: new WeakMap(),
    svgBlobs: new WeakMap(),
    totalIndexed: 0
  };

  let recentTabVideos = [];
  let recentTabAudios = [];
  let recentJsAudios = [];
  let lastTabMediaFetch = 0;

  function refreshTabMediaAsync() {
    const now = Date.now();
    if (now - lastTabMediaFetch < 1000) return;
    lastTabMediaFetch = now;
    try {
      chrome.runtime.sendMessage({ type: 'GET_TAB_MEDIA' }, (res) => {
        if (chrome.runtime.lastError || !res) return;
        if (Array.isArray(res.videos)) recentTabVideos = res.videos;
        if (Array.isArray(res.audios)) recentTabAudios = res.audios;
      });
    } catch (_) {}
  }

  window.addEventListener('draganything:blob', (e) => {
    const d = e && e.detail;
    if (!d || !d.blobUrl) return;
    if (mediaIndex.verifiedBlobs.size > 300) {
      mediaIndex.verifiedBlobs.delete(mediaIndex.verifiedBlobs.keys().next().value);
    }
    mediaIndex.verifiedBlobs.set(d.blobUrl, {
      mime: d.mime || '',
      size: d.size || 0,
      ts: Date.now()
    });
  });

  window.addEventListener('draganything:audio', (e) => {
    const d = e && e.detail;
    if (!d || !d.url) return;
    recentJsAudios = recentJsAudios.filter((x) => x.url !== d.url);
    recentJsAudios.unshift({ url: d.url, ts: Date.now() });
    if (recentJsAudios.length > 15) recentJsAudios.length = 15;
  });

  // ---------------- Same-Origin Local Blob LRU Pre-Buffer ----------------
  const MAX_BLOB_ENTRIES = 8;
  const blobCache = new Map();       // url -> { blob, blobUrl, size, mime, ts }
  const blobInFlight = new Map();        // url -> Promise<entry|null>
  const blobCancelers = new Map();       // url -> () => void (immediately aborts network fetch)
  const blobCancelled = new Set();       // url -> user cancelled
  const blobProgress = new Map();        // url -> number (0..100)
  const blobTooLarge = new Set();        // url -> known larger than maxBufferMB
  const blobFailed = new Map();          // url -> ts
  const notifyWhenReady = new Map();     // url -> filename
  let blobTotalBytes = 0;
  let hoverBufferTimer = null;

  function cancelBlobBuffer(url) {
    if (!url) return;
    blobCancelled.add(url);
    notifyWhenReady.delete(url);
    const fn = blobCancelers.get(url);
    if (typeof fn === 'function') {
      blobCancelers.delete(url);
      try { fn(); } catch (_) {}
    }
    blobProgress.delete(url);
    refreshActivePillLabel();
  }

  function getCachedBlob(key) {
    if (!key) return null;
    const entry = blobCache.get(key);
    if (!entry) return null;
    blobCache.delete(key);
    blobCache.set(key, entry);
    return entry;
  }

  function revokeEntryUrls(entry) {
    if (!entry) return;
    if (entry.blobUrl) {
      try { URL.revokeObjectURL(entry.blobUrl); } catch (_) {}
    }
    if (entry.pngBlobUrl) {
      try { URL.revokeObjectURL(entry.pngBlobUrl); } catch (_) {}
    }
  }

  function isAnimatedWebpBytes(bytes) {
    if (!bytes || bytes.length < 24) return false;
    if (
      bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46 ||
      bytes[8] !== 0x57 || bytes[9] !== 0x45 || bytes[10] !== 0x42 || bytes[11] !== 0x50
    ) {
      return false;
    }
    // VP8X extended WebP: bit 1 (0x02) of byte 20 indicates animation
    if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58) {
      return (bytes[20] & 0x02) !== 0;
    }
    return false;
  }

  async function detectConvertibleImageFormat(blob, mimeHint) {
    if (!blob || !blob.size) return '';
    const m = (mimeHint || blob.type || '').split(';')[0].trim().toLowerCase();
    try {
      const headBuf = await blob.slice(0, 32).arrayBuffer();
      const b = new Uint8Array(headBuf);
      if (b.length >= 12) {
        // WebP: RIFF....WEBP
        if (
          b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
          b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
        ) {
          return isAnimatedWebpBytes(b) ? 'animated' : 'image/webp';
        }
        // ISO BMFF (AVIF / AVIS): ....ftyp<brand>
        if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
          const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
          if (brand === 'avis') return 'animated';
          if (brand === 'avif') return 'image/avif';
          if (brand === 'mif1' && m === 'image/avif') return 'image/avif';
        }
      }
    } catch (_) {}
    if (m === 'image/webp' || m === 'image/avif') return m;
    return '';
  }

  async function convertImageBlobToPng(blob) {
    if (!blob || !blob.size) return null;
    let bmp = null;
    try {
      if (typeof createImageBitmap === 'function') {
        bmp = await createImageBitmap(blob);
      }
    } catch (_) {
      bmp = null;
    }

    if (bmp) {
      try {
        const w = bmp.width;
        const h = bmp.height;
        if (!w || !h || w * h > 36000000) return null;
        if (typeof OffscreenCanvas === 'function') {
          const oc = new OffscreenCanvas(w, h);
          const ctx = oc.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(bmp, 0, 0);
          const png = await oc.convertToBlob({ type: 'image/png' });
          return png && png.size ? png : null;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(bmp, 0, 0);
        return await new Promise((resolve) => canvas.toBlob((b) => resolve(b && b.size ? b : null), 'image/png'));
      } finally {
        try { bmp.close(); } catch (_) {}
      }
    }

    return await new Promise((resolve) => {
      const objUrl = URL.createObjectURL(blob);
      const im = new Image();
      im.onload = () => {
        try {
          const w = im.naturalWidth;
          const h = im.naturalHeight;
          if (!w || !h || w * h > 36000000) {
            resolve(null);
            return;
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(im, 0, 0);
          canvas.toBlob((b) => resolve(b && b.size ? b : null), 'image/png');
        } catch (_) {
          resolve(null);
        } finally {
          URL.revokeObjectURL(objUrl);
        }
      };
      im.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      im.src = objUrl;
    });
  }

  const pngConvertInFlight = new Map();

  async function ensureEntryPngConverted(key, entry) {
    if (!entry || !entry.blob) return entry;
    if (entry.pngBlobUrl) return entry;
    if (entry.animated) return entry;
    if (pngConvertInFlight.has(key)) return pngConvertInFlight.get(key);

    const p = (async () => {
      const fmt = entry.detectedConvertible !== undefined
        ? entry.detectedConvertible
        : await detectConvertibleImageFormat(entry.blob, entry.mime);
      entry.detectedConvertible = fmt;

      if (fmt === 'animated') {
        entry.animated = true;
        entry.convertible = false;
        return entry;
      }
      if (fmt !== 'image/webp' && fmt !== 'image/avif') {
        entry.convertible = false;
        return entry;
      }

      entry.convertible = true;
      entry.mime = fmt;
      if (!settings.convertWebp) return entry;

      const pngBlob = await convertImageBlobToPng(entry.blob);
      if (pngBlob && pngBlob.size > 0) {
        if (entry.pngBlobUrl) {
          try { URL.revokeObjectURL(entry.pngBlobUrl); } catch (_) {}
        }
        entry.pngBlob = pngBlob;
        entry.pngBlobUrl = URL.createObjectURL(pngBlob);
        entry.pngSize = pngBlob.size;
        if (armedState && armedState.resolved && armedState.resolved.url === key) {
          refreshActivePillLabel();
        }
      }
      return entry;
    })().finally(() => {
      pngConvertInFlight.delete(key);
    });

    pngConvertInFlight.set(key, p);
    return p;
  }

  function getActiveBlobPayload(entry) {
    if (!entry) return null;
    if (settings.convertWebp && entry.pngBlob && entry.pngBlobUrl) {
      return {
        blob: entry.pngBlob,
        blobUrl: entry.pngBlobUrl,
        mime: 'image/png',
        ext: 'png',
        converted: true
      };
    }
    const ext = MIME_TO_EXT[entry.mime] || '';
    return {
      blob: entry.blob,
      blobUrl: entry.blobUrl,
      mime: entry.mime,
      ext,
      converted: false
    };
  }

  function putCachedBlob(key, blob, mime) {
    const maxSingle = getMaxSingleBlobBytes();
    const maxTotal = Math.max(90 * 1024 * 1024, maxSingle + 35 * 1024 * 1024);
    if (!key || !blob || !blob.size) return null;
    if (blob.size > maxSingle) {
      blobTooLarge.add(key);
      return null;
    }
    blobTooLarge.delete(key);

    if (blobCache.has(key)) {
      const old = blobCache.get(key);
      blobTotalBytes -= old.size;
      revokeEntryUrls(old);
      blobCache.delete(key);
    }

    while (
      blobCache.size > 0 &&
      (blobCache.size >= MAX_BLOB_ENTRIES || blobTotalBytes + blob.size > maxTotal)
    ) {
      const oldestKey = blobCache.keys().next().value;
      const oldest = blobCache.get(oldestKey);
      blobCache.delete(oldestKey);
      if (oldest) {
        blobTotalBytes -= oldest.size;
        revokeEntryUrls(oldest);
      }
    }

    const cleanMime = (mime && mime !== 'application/octet-stream')
      ? mime
      : (blob.type && blob.type !== 'application/octet-stream')
        ? blob.type
        : 'application/octet-stream';

    const typedBlob = blob.type === cleanMime ? blob : new Blob([blob], { type: cleanMime });
    const blobUrl = URL.createObjectURL(typedBlob);
    const entry = {
      blob: typedBlob,
      blobUrl,
      size: typedBlob.size,
      mime: cleanMime,
      pngBlob: null,
      pngBlobUrl: '',
      pngSize: 0,
      convertible: false,
      animated: false,
      ts: Date.now()
    };
    blobCache.set(key, entry);
    blobTotalBytes += entry.size;
    return entry;
  }

  function clearAllCachedBlobs() {
    for (const entry of blobCache.values()) {
      revokeEntryUrls(entry);
    }
    blobCache.clear();
    blobTotalBytes = 0;
  }

  window.addEventListener('pagehide', clearAllCachedBlobs);

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      arr[i] = bin.charCodeAt(i);
    }
    return arr;
  }

  function refreshActivePillLabel() {
    if (!badgeBoundState || !badgeBoundState.resolved || !pillLabelEl) return;
    const r = badgeBoundState.resolved;
    if (r.url && blobInFlight.has(r.url) && r.isVideo) {
      const p = blobProgress.get(r.url);
      if (p && p > 0 && p < 100) {
        pillLabelEl.textContent = `${r.label} · ${p}%`;
        return;
      }
    }
    if (settings.convertWebp && !r.isVideo && !r.isAudio && r.url) {
      const cached = getCachedBlob(r.url);
      if (cached && cached.pngBlobUrl) {
        pillLabelEl.textContent = 'PNG';
        return;
      }
    }
    pillLabelEl.textContent = r.label || (r.ready ? 'MEDIA' : '…');
  }

  function fetchMediaViaBackgroundPort(fetchUrl, fallbackMime) {
    return new Promise((resolve) => {
      let port;
      try {
        port = chrome.runtime.connect({ name: 'da-fetch-stream' });
      } catch (_) {
        resolve(null);
        return;
      }

      const chunks = [];
      let detectedMime = fallbackMime || '';
      let finished = false;

      const finish = (val) => {
        if (finished) return;
        finished = true;
        blobCancelers.delete(fetchUrl);
        blobProgress.delete(fetchUrl);
        try { port.disconnect(); } catch (_) {}
        resolve(val);
      };

      blobCancelers.set(fetchUrl, () => finish(null));

      port.onMessage.addListener((msg) => {
        if (!msg || !msg.type) return;
        if (msg.type === 'META') {
          if (msg.contentType && msg.contentType !== 'application/octet-stream') {
            detectedMime = msg.contentType;
          }
        } else if (msg.type === 'PROGRESS') {
          if (msg.total > 0 && msg.received > 0) {
            const pct = Math.min(99, Math.round((msg.received / msg.total) * 100));
            blobProgress.set(fetchUrl, pct);
            refreshActivePillLabel();
            if (notifyWhenReady.has(fetchUrl)) {
              const fname = notifyWhenReady.get(fetchUrl);
              showProgressCard({
                mode: 'active',
                title: fname,
                subtitle: `Buffering for drag… ${pct}%`,
                percent: pct,
                onCancel: () => {
                  cancelBlobBuffer(fetchUrl);
                  showProgressCard({
                    mode: 'error',
                    title: fname,
                    subtitle: 'Buffering cancelled',
                    percent: -1,
                    autoHideMs: 2200
                  });
                }
              });
            }
          }
        } else if (msg.type === 'CHUNK' && msg.b64) {
          try {
            chunks.push(base64ToUint8(msg.b64));
          } catch (_) {
            finish(null);
          }
        } else if (msg.type === 'DONE') {
          if (chunks.length === 0) {
            finish(null);
            return;
          }
          const finalMime = detectedMime || fallbackMime || 'application/octet-stream';
          const blob = new Blob(chunks, { type: finalMime });
          finish(putCachedBlob(fetchUrl, blob, finalMime));
        } else if (msg.type === 'TOO_LARGE') {
          blobTooLarge.add(fetchUrl);
          finish(null);
        } else if (msg.type === 'ERROR') {
          finish(null);
        }
      });

      port.onDisconnect.addListener(() => finish(null));

      try {
        port.postMessage({
          type: 'FETCH_MEDIA',
          url: fetchUrl,
          maxBytes: getMaxSingleBlobBytes(),
          includeCredentials: false
        });
      } catch (_) {
        finish(null);
      }
    });
  }

  function shouldSkipInPageFetch(url) {
    return (
      url.includes('video.twimg.com') ||
      url.includes('cdninstagram.com') ||
      url.includes('fbcdn.net')
    );
  }

  async function ensureBlobBuffered(url, fallbackMime) {
    if (!url || !/^(https?:|blob:|data:)/i.test(url)) return null;

    const cached = getCachedBlob(url);
    if (cached) {
      if (settings.convertWebp && !cached.pngBlobUrl && !cached.animated && cached.detectedConvertible !== '') {
        await ensureEntryPngConverted(url, cached);
      }
      return cached;
    }
    if (blobTooLarge.has(url)) return null;

    blobCancelled.delete(url);
    const failedTs = blobFailed.get(url);
    if (failedTs && Date.now() - failedTs < 15000) return null;

    if (blobInFlight.has(url)) {
      return blobInFlight.get(url);
    }

    const maxSingle = getMaxSingleBlobBytes();

    const promise = (async () => {
      let entry = null;

      if (url.startsWith('blob:') || url.startsWith('data:')) {
        try {
          const res = await fetch(url);
          const blob = await res.blob();
          if (blob && blob.size > 0 && blob.size <= maxSingle) {
            entry = putCachedBlob(url, blob, blob.type || fallbackMime);
          }
        } catch (_) {}
      } else {
        if (!shouldSkipInPageFetch(url)) {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 12000);
            blobCancelers.set(url, () => {
              clearTimeout(timer);
              try { controller.abort(); } catch (_) {}
            });
            const res = await fetch(url, {
              method: 'GET',
              mode: 'cors',
              credentials: 'omit',
              signal: controller.signal
            });
            clearTimeout(timer);
            blobCancelers.delete(url);

            if (res.ok) {
              const cl = parseInt(res.headers.get('content-length') || '0', 10);
              if (!Number.isNaN(cl) && cl > maxSingle) {
                blobTooLarge.add(url);
                return null;
              }
              const blob = await res.blob();
              if (blob && blob.size > 0 && blob.size <= maxSingle) {
                const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
                entry = putCachedBlob(url, blob, (ct && ct !== 'application/octet-stream') ? ct : fallbackMime);
              }
            }
          } catch (_) {}
        }

        if (!entry && !blobCancelled.has(url)) {
          entry = await fetchMediaViaBackgroundPort(url, fallbackMime);
          if (!entry && !blobTooLarge.has(url) && !blobCancelled.has(url)) {
            blobFailed.set(url, Date.now());
          }
        }
      }

      if (entry && settings.convertWebp && !String(fallbackMime || '').startsWith('video/') && !String(fallbackMime || '').startsWith('audio/')) {
        await ensureEntryPngConverted(url, entry);
      }
      return entry;
    })()
      .finally(() => {
        blobInFlight.delete(url);
        blobCancelers.delete(url);
        blobProgress.delete(url);
        const wasCancelled = blobCancelled.has(url);
        blobCancelled.delete(url);
        refreshActivePillLabel();
        if (notifyWhenReady.has(url)) {
          const fname = notifyWhenReady.get(url);
          notifyWhenReady.delete(url);
          if (wasCancelled) {
            return;
          }
          if (getCachedBlob(url)) {
            showProgressCard({
              mode: 'done',
              title: fname,
              subtitle: 'Ready — drag into any folder',
              percent: 100,
              autoHideMs: 5000
            });
          } else if (blobTooLarge.has(url)) {
            showProgressCard({
              mode: 'error',
              title: fname,
              subtitle: `Over ${settings.maxBufferMB} MB cap — click ↓ to save`,
              percent: -1,
              autoHideMs: 6000
            });
          } else {
            showProgressCard({
              mode: 'error',
              title: fname,
              subtitle: 'Could not buffer — click ↓ to save',
              percent: -1,
              autoHideMs: 5000
            });
          }
        }
      });

    blobInFlight.set(url, promise);
    return promise;
  }

  function isImageCandidateForConvert(resolved) {
    if (!settings.convertWebp || !resolved || resolved.isVideo || resolved.isAudio) return false;
    if (resolved.kind !== 'image' && resolved.kind !== 'bg') return false;
    return true;
  }

  // Bandwidth-friendly policy:
  // - Videos & Audio: ZERO background downloading on scroll, play, or hover.
  //   Buffering ONLY triggers when the user actually attempts to drag (or clicks ↓).
  // - Images: Only pre-buffer/convert after an intentional 350ms pause on a photo
  //   so sweeping the cursor across a feed wastes zero bandwidth.
  function scheduleHoverPrebuffer(resolved) {
    clearTimeout(hoverBufferTimer);
    if (!resolved || !resolved.ready || !resolved.url) return;
    if (resolved.isVideo || resolved.isAudio) return;

    const wantConvert = isImageCandidateForConvert(resolved);
    if (!shouldPrebuffer() && !wantConvert) return;

    const existing = getCachedBlob(resolved.url);
    if (existing) {
      if (wantConvert && !existing.pngBlobUrl && !existing.animated && existing.detectedConvertible !== '') {
        ensureEntryPngConverted(resolved.url, existing);
      }
      return;
    }

    if (blobInFlight.has(resolved.url)) return;
    if (!resolved.url.startsWith('http')) {
      if (wantConvert && (resolved.mime === 'image/webp' || resolved.mime === 'image/avif')) {
        ensureBlobBuffered(resolved.url, resolved.mime);
      }
      return;
    }

    hoverBufferTimer = setTimeout(() => {
      if (!armedState || !armedState.resolved || armedState.resolved.url !== resolved.url) return;
      ensureBlobBuffered(resolved.url, resolved.mime);
    }, 350);
  }

  // Receive indexed records from MAIN world page-bridge.js
  window.addEventListener('draganything:index', (e) => {
    const rec = e && e.detail;
    if (!rec || !rec.url) return;
    mediaIndex.totalIndexed++;

    if (Array.isArray(rec.assetKeys)) {
      for (const k of rec.assetKeys) {
        const prev = mediaIndex.byAssetKey.get(k);
        if (!prev || (rec.isVideo && !prev.isVideo)) {
          mediaIndex.byAssetKey.set(k, rec);
        }
      }
    }

    if (rec.code) {
      const code = String(rec.code);
      let arr = mediaIndex.byCode.get(code);
      if (!arr) {
        arr = [];
        mediaIndex.byCode.set(code, arr);
      }
      if (!arr.some((x) => x.url === rec.url)) {
        arr.push(rec);
      }
    }

    if (rec.pk) {
      const pk = String(rec.pk);
      let arr = mediaIndex.byPk.get(pk);
      if (!arr) {
        arr = [];
        mediaIndex.byPk.set(pk, arr);
      }
      if (!arr.some((x) => x.url === rec.url)) {
        arr.push(rec);
      }
    }

    if (rec.tweetId) {
      const tid = String(rec.tweetId);
      let arr = mediaIndex.byTweetId.get(tid);
      if (!arr) {
        arr = [];
        mediaIndex.byTweetId.set(tid, arr);
      }
      if (!arr.some((x) => x.url === rec.url)) {
        arr.push(rec);
      }
    }

    if (rec.pinId) {
      const pinId = String(rec.pinId);
      const prev = mediaIndex.byPinId.get(pinId);
      if (!prev || (rec.isVideo && !prev.isVideo)) {
        mediaIndex.byPinId.set(pinId, rec);
      }
    }

    if (armedState && armedState.candidate) {
      const updated = resolveCandidateSync(armedState.candidate);
      if (updated && updated.ready && (!armedState.resolved || !armedState.resolved.ready || armedState.resolved.url !== updated.url)) {
        armedState.resolved = updated;
        updateBadge(armedState.candidate.mediaEl, updated);
        scheduleHoverPrebuffer(updated);
      }
    }
  });

  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || !msg.type) return false;

      if (msg.type === 'DOWNLOAD_BLOCKED_BY_POLICY') {
        policyBlockDetected = true;
        showPolicyRecoveryToast({
          filename: msg.filename || 'media_file',
          url: msg.url || '',
          mime: msg.mime || 'application/octet-stream',
          ext: msg.ext || ''
        });
        return false;
      }

      return false;
    });
  } catch (_) {}

  // ---------------- URL, MIME & Filename Helpers ----------------
  function extractAssetKeysFromUrl(url) {
    const keys = [];
    if (!url || typeof url !== 'string' || !url.startsWith('http')) return keys;
    try {
      const u = new URL(url, window.location.href);
      const host = u.hostname.toLowerCase();
      const seg = u.pathname.split('/').pop() || '';
      const stem = seg.replace(/\.[a-z0-9]+$/i, '');

      if (host.includes('cdninstagram.com') || host.includes('fbcdn.net') || IS_META) {
        if (seg.length >= 8) keys.push('ig:' + seg.toLowerCase());
        if (stem.length >= 8) keys.push('ig:' + stem.toLowerCase());
      }
      if (host.includes('pinimg.com') || IS_PIN) {
        const m = u.pathname.match(/\/(?:originals|\d+x(?:\d+)?|736x|564x|474x|236x|1200x|600x315|videos\/thumbnails\/originals)\/(.+?)(?:\.[a-z0-9]+)?$/i);
        if (m && m[1]) keys.push('pin:' + m[1].toLowerCase());
        if (stem.length >= 12) keys.push('pinf:' + stem.toLowerCase());
      }
      if (host.includes('twimg.com') || IS_X) {
        if (stem.length >= 6) keys.push('x:' + stem.toLowerCase());
        const vm = u.pathname.match(/(?:ext_tw_video_thumb|ext_tw_video|amplify_video_thumb|amplify_video|tweet_video_thumb|tweet_video)\/(\d+)/);
        if (vm && vm[1]) keys.push('xvid:' + vm[1]);
      }
      if (stem.length >= 10) {
        keys.push('g:' + stem.toLowerCase());
      }
    } catch (_) {}
    return keys;
  }

  const EXT_TO_MIME = {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg', mkv: 'video/x-matroska',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac',
    m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/opus', weba: 'audio/webm', aiff: 'audio/aiff', aif: 'audio/aiff', mid: 'audio/midi', midi: 'audio/midi',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif'
  };

  const MIME_TO_EXT = {
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/ogg': 'ogv', 'video/x-m4v': 'mp4', 'video/x-matroska': 'mkv',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
    'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
    'audio/aac': 'aac', 'audio/aacp': 'aac', 'audio/webm': 'weba', 'audio/opus': 'opus', 'audio/aiff': 'aiff', 'audio/x-aiff': 'aiff', 'audio/midi': 'mid', 'audio/x-midi': 'mid',
    'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
    'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/x-icon': 'ico', 'image/tiff': 'tif', 'image/heic': 'heic', 'image/heif': 'heif'
  };

  const SAFE_PICKER_MIMES = new Set([
    'video/mp4', 'video/webm', 'video/quicktime',
    'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/mp4', 'audio/aac', 'audio/webm',
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml', 'image/avif'
  ]);

  const AUDIO_EXT_RE = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|weba|aiff|aif|mid|midi)(\?|$)/i;

  function detectMimeAndExt(url, mediaKind, hintMime) {
    const buffered = url && url.startsWith('http') ? getCachedBlob(url) : null;
    if (buffered && buffered.mime && MIME_TO_EXT[buffered.mime]) {
      return { mime: buffered.mime, ext: MIME_TO_EXT[buffered.mime] };
    }
    if (hintMime && MIME_TO_EXT[hintMime.toLowerCase()]) {
      const m = hintMime.toLowerCase();
      return { mime: m, ext: MIME_TO_EXT[m] };
    }
    if (url.startsWith('blob:')) {
      const vb = mediaIndex.verifiedBlobs.get(url);
      if (vb && vb.mime && MIME_TO_EXT[vb.mime]) {
        return { mime: vb.mime, ext: MIME_TO_EXT[vb.mime] };
      }
    }
    if (url.startsWith('data:')) {
      const dm = url.match(/^data:([a-z0-9.+/-]+)(?:;|\s|,)/i);
      if (dm && dm[1]) {
        const m = dm[1].toLowerCase();
        return {
          mime: m,
          ext: MIME_TO_EXT[m] || (mediaKind === 'video' ? 'mp4' : mediaKind === 'audio' ? 'mp3' : 'png')
        };
      }
    }

    const probed = mediaIndex.headProbes.get(url);
    if (probed && probed.contentType && MIME_TO_EXT[probed.contentType]) {
      return { mime: probed.contentType, ext: MIME_TO_EXT[probed.contentType] };
    }

    try {
      const u = new URL(url, window.location.href);
      const fmt = (u.searchParams.get('format') || u.searchParams.get('fm') || '').toLowerCase();
      if (fmt && EXT_TO_MIME[fmt]) {
        return { mime: EXT_TO_MIME[fmt], ext: fmt === 'jpeg' ? 'jpg' : fmt };
      }
      const pathMatch = u.pathname.match(/\.([a-z0-9]{2,5})$/i);
      if (pathMatch) {
        const e = pathMatch[1].toLowerCase();
        if (EXT_TO_MIME[e]) {
          return { mime: EXT_TO_MIME[e], ext: e === 'jpeg' ? 'jpg' : e };
        }
      }
      const stp = (u.searchParams.get('stp') || '').toLowerCase();
      if (stp.includes('webp')) return { mime: 'image/webp', ext: 'webp' };
      if (stp.includes('png')) return { mime: 'image/png', ext: 'png' };
    } catch (_) {}

    if (mediaKind === 'video') return { mime: 'video/mp4', ext: 'mp4' };
    if (mediaKind === 'audio') return { mime: 'audio/mpeg', ext: 'mp3' };
    return { mime: 'image/jpeg', ext: 'jpg' };
  }

  function sanitizeFilename(name, fallbackExt) {
    let clean = String(name || '')
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[._-]+|[._-]+$/g, '');

    if (!clean) clean = `dragged_${Date.now()}`;
    const ext = (fallbackExt || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
    const dotIdx = clean.lastIndexOf('.');
    let base = clean;
    if (dotIdx > 0) {
      const maybeExt = clean.slice(dotIdx + 1).toLowerCase();
      if (EXT_TO_MIME[maybeExt]) {
        base = clean.slice(0, dotIdx);
      }
    }
    if (base.length > 72) base = base.slice(0, 72);
    return `${base}.${ext}`;
  }

  function buildFilename({ url, ext, siteMeta, mediaEl, mediaKind }) {
    if (siteMeta) {
      if (siteMeta.site === 'instagram' || siteMeta.site === 'threads') {
        const parts = [siteMeta.site === 'threads' ? 'threads' : 'ig'];
        if (siteMeta.username) parts.push(siteMeta.username);
        if (siteMeta.code) parts.push(siteMeta.code);
        else if (siteMeta.pk) parts.push(siteMeta.pk);
        else parts.push(String(Date.now()).slice(-6));
        return sanitizeFilename(parts.join('_'), ext);
      }
      if (siteMeta.site === 'pinterest') {
        return sanitizeFilename(['pin', siteMeta.pinId || String(Date.now()).slice(-6)].join('_'), ext);
      }
      if (siteMeta.site === 'x') {
        const parts = ['x'];
        if (siteMeta.username) parts.push(siteMeta.username);
        parts.push(siteMeta.tweetId || siteMeta.pk || String(Date.now()).slice(-6));
        return sanitizeFilename(parts.join('_'), ext);
      }
      if (siteMeta.site === 'tiktok') {
        const parts = ['tiktok'];
        if (siteMeta.username) parts.push(siteMeta.username);
        parts.push(siteMeta.pk || String(Date.now()).slice(-6));
        return sanitizeFilename(parts.join('_'), ext);
      }
    }

    if (url && url.startsWith('http')) {
      try {
        const u = new URL(url);
        let seg = decodeURIComponent(u.pathname.split('/').pop() || '');
        seg = seg.replace(/\.[a-z0-9]{2,5}$/i, '');
        if (seg && seg.length >= 3 && seg.length <= 64 && !/^(index|image|img|media|video|audio|track|sound|file|default|photo|asset)$/i.test(seg)) {
          return sanitizeFilename(seg, ext);
        }
      } catch (_) {}
    }

    const label =
      (mediaEl && typeof mediaEl.alt === 'string' && mediaEl.alt.trim()) ||
      (mediaEl && mediaEl.getAttribute && (mediaEl.getAttribute('title') || mediaEl.getAttribute('aria-label') || '').trim()) ||
      '';
    const siteTag = HOST.replace(/^www\./, '').split('.')[0] || 'web';
    if (label && label.length >= 3) {
      return sanitizeFilename(`${siteTag}_${label.slice(0, 40)}`, ext);
    }
    const kindWord = mediaKind === 'video' ? 'video' : mediaKind === 'audio' ? 'audio' : 'image';
    return sanitizeFilename(`${siteTag}_${kindWord}_${String(Date.now()).slice(-6)}`, ext);
  }

  // ---------------- Save Actions (File Picker, Same-Origin Blob, Chrome Downloads) ----------------
  function downloadViaChromeApi(item, filename, saveAs = false) {
    try {
      chrome.runtime.sendMessage(
        {
          type: 'DOWNLOAD_MEDIA',
          url: item.url,
          dragUrl: item.url,
          filename,
          mime: item.mime,
          ext: item.ext,
          saveAs
        },
        (res) => {
          if (chrome.runtime.lastError || !res || !res.ok) {
            showProgressCard({
              mode: 'error',
              title: filename,
              subtitle: (res && res.error) || 'Could not start download',
              percent: -1,
              autoHideMs: 6000
            });
          } else {
            showToast(`Saving ${filename}`);
          }
        }
      );
    } catch (_) {}
  }

  async function saveDirectlyViaFilePicker(item) {
    if (!item || !item.url) return false;

    const filename = sanitizeFilename(item.filename, item.ext || 'mp4');
    const mime = item.mime || 'application/octet-stream';
    const ext = (item.ext || filename.split('.').pop() || '').toLowerCase();

    // Check if we already converted this WebP/AVIF to PNG so Save As suggests .png!
    const preEntry = getCachedBlob(item.url);
    const prePayload = getActiveBlobPayload(preEntry);
    const expectPng = Boolean(
      (prePayload && prePayload.converted) ||
      (settings.convertWebp && (mime === 'image/webp' || mime === 'image/avif'))
    );
    const pickerMime = expectPng ? 'image/png' : mime;
    const pickerExt = expectPng ? 'png' : ext;
    const pickerFilename = expectPng ? sanitizeFilename(item.filename, 'png') : filename;

    if (typeof window.showSaveFilePicker === 'function') {
      let fileHandle = null;
      let aborted = false;
      try {
        const pickerOpts = { suggestedName: pickerFilename };
        if (SAFE_PICKER_MIMES.has(pickerMime) && pickerExt) {
          pickerOpts.types = [
            {
              description: pickerMime.startsWith('video/') ? 'Video' : pickerMime.startsWith('audio/') ? 'Audio' : 'Image',
              accept: { [pickerMime]: [`.${pickerExt}`] }
            }
          ];
        }
        fileHandle = await window.showSaveFilePicker(pickerOpts);
      } catch (err) {
        if (err && err.name === 'AbortError') aborted = true;
      }

      if (aborted) return false;

      if (fileHandle) {
        try {
          showProgressCard({ mode: 'active', title: pickerFilename, subtitle: 'Downloading…', percent: -1 });
          let blob = null;
          const progTimer = setInterval(() => {
            const p = blobProgress.get(item.url);
            if (typeof p === 'number' && p > 0) {
              showProgressCard({ mode: 'active', title: pickerFilename, subtitle: `Downloading… ${p}%`, percent: p });
            }
          }, 180);
          const entry = await ensureBlobBuffered(item.url, mime);
          clearInterval(progTimer);
          const payload = getActiveBlobPayload(entry);
          if (payload && payload.blob) {
            blob = payload.blob;
          } else if (item.url.startsWith('blob:') || item.url.startsWith('data:')) {
            const r = await fetch(item.url);
            blob = await r.blob();
          }

          if (blob) {
            const writable = await fileHandle.createWritable();
            await writable.write(blob);
            await writable.close();
            showProgressCard({ mode: 'done', title: pickerFilename, subtitle: 'Saved to disk', percent: 100, autoHideMs: 4200 });
            return true;
          }
        } catch (_) {
          // Fall through cleanly to real download below
        }
      }
    }

    return saveViaAnchorOrBackground(item, true);
  }

  async function saveViaAnchorOrBackground(item, forceSaveAsFallback = false) {
    if (!item || !item.url) return false;
    const filename = sanitizeFilename(item.filename, item.ext || 'mp4');
    const wantConvert = isImageCandidateForConvert(item);

    if ((item.url.startsWith('blob:') || item.url.startsWith('data:')) && !(wantConvert && (item.mime === 'image/webp' || item.mime === 'image/avif'))) {
      registerIntentThen(
        { filename, url: item.url, dragUrl: item.url, mime: item.mime, ext: item.ext },
        () => triggerAnchorDownload(item.url, filename)
      );
      showToast(`Saving ${filename}`);
      return true;
    }

    let entry = getCachedBlob(item.url);
    if (entry && wantConvert && !entry.pngBlobUrl && !entry.animated && entry.detectedConvertible !== '') {
      entry = await ensureEntryPngConverted(item.url, entry);
    }

    if (!entry && (shouldPrebuffer() || wantConvert) && !blobTooLarge.has(item.url)) {
      showProgressCard({ mode: 'active', title: filename, subtitle: 'Downloading…', percent: -1 });
      const progTimer = setInterval(() => {
        const p = blobProgress.get(item.url);
        if (typeof p === 'number' && p > 0) {
          showProgressCard({ mode: 'active', title: filename, subtitle: `Downloading… ${p}%`, percent: p });
        }
      }, 180);
      entry = await ensureBlobBuffered(item.url, item.mime);
      clearInterval(progTimer);
    }

    const payload = getActiveBlobPayload(entry);
    if (payload && payload.blobUrl) {
      const outMime = payload.mime || item.mime;
      const outExt = payload.ext || item.ext || 'png';
      const outName = sanitizeFilename(item.filename, outExt);
      registerIntentThen(
        { filename: outName, url: item.url, dragUrl: payload.blobUrl, mime: outMime, ext: outExt },
        () => triggerAnchorDownload(payload.blobUrl, outName)
      );
      const doneNote = payload.converted ? 'Converted to PNG · Saved to Downloads' : 'Saved to Downloads';
      showProgressCard({ mode: 'done', title: outName, subtitle: doneNote, percent: 100, autoHideMs: 3600 });
      return true;
    }

    hideProgressCard();
    downloadViaChromeApi(item, filename, forceSaveAsFallback);
    return true;
  }

  function registerIntentThen(payload, fn) {
    let ran = false;
    const go = () => {
      if (ran) return;
      ran = true;
      clearTimeout(guard);
      fn();
    };
    const guard = setTimeout(go, 120);
    try {
      chrome.runtime.sendMessage({ type: 'REGISTER_DRAG_INTENT', ...payload }, () => {
        void chrome.runtime.lastError;
        go();
      });
    } catch (_) {
      go();
    }
  }

  function triggerAnchorDownload(href, filename) {
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { a.remove(); } catch (_) {}
    }, 100);
  }

  // ---------------- DOM, Srcset, Inline SVG & HD Upgrade Helpers ----------------
  function parseBestSrcsetUrl(srcset) {
    if (!srcset || typeof srcset !== 'string') return '';
    const parts = srcset.trim().split(/,\s+(?=https?:\/\/|\/\/|\/|data:)/);
    let bestUrl = '';
    let bestScore = -1;
    for (const part of parts) {
      const tokens = part.trim().split(/\s+/);
      const rawUrl = tokens[0];
      if (!rawUrl) continue;
      let score = 1;
      if (tokens[1]) {
        const wm = tokens[1].match(/^(\d+(?:\.\d+)?)w$/i);
        const xm = tokens[1].match(/^(\d+(?:\.\d+)?)x$/i);
        if (wm) score = parseFloat(wm[1]);
        else if (xm) score = parseFloat(xm[1]) * 1000;
      }
      if (score >= bestScore) {
        bestScore = score;
        bestUrl = rawUrl;
      }
    }
    if (!bestUrl) return '';
    try {
      return new URL(bestUrl, window.location.href).href;
    } catch (_) {
      return bestUrl;
    }
  }

  function extractBestImageUrlFromElement(img) {
    if (!img) return '';
    const candidates = [];

    if (img.parentElement && img.parentElement.tagName === 'PICTURE') {
      const sources = img.parentElement.querySelectorAll('source[srcset]');
      for (const s of sources) {
        const u = parseBestSrcsetUrl(s.getAttribute('srcset'));
        if (u) candidates.push(u);
      }
    }

    for (const attr of ['srcset', 'data-srcset', 'data-lazy-srcset']) {
      const srcsetUrl = parseBestSrcsetUrl(img.getAttribute(attr));
      if (srcsetUrl) candidates.push(srcsetUrl);
    }

    for (const attr of [
      'data-original', 'data-full-src', 'data-highres', 'data-zoom-image',
      'data-large-file', 'data-lazy-src', 'data-src'
    ]) {
      const v = img.getAttribute(attr);
      if (v && !v.startsWith('data:image/svg') && !v.startsWith('data:image/gif;base64,R0lGOD')) {
        try {
          candidates.push(new URL(v, window.location.href).href);
        } catch (_) {}
      }
    }

    if (img.currentSrc) candidates.push(img.currentSrc);
    if (img.src) candidates.push(img.src);

    for (const u of candidates) {
      if (!u) continue;
      if (u.startsWith('data:image/gif;base64,R0lGODlhAQAB')) continue;
      if (u.startsWith('about:')) continue;
      return u;
    }
    return '';
  }

  function extractCssBgImageUrl(el) {
    if (!el || el.nodeType !== 1) return '';
    try {
      const bg = window.getComputedStyle(el).backgroundImage;
      if (!bg || bg === 'none') return '';
      const matches = bg.matchAll(/url\((['"]?)(.*?)\1\)/gi);
      for (const m of matches) {
        const raw = (m[2] || '').trim();
        if (!raw || raw.startsWith('data:image/svg+xml')) continue;
        try {
          return new URL(raw, window.location.href).href;
        } catch (_) {}
      }
    } catch (_) {}
    return '';
  }

  function serializeSvgToBlobUrl(svgEl) {
    if (!svgEl) return '';
    const cached = mediaIndex.svgBlobs.get(svgEl);
    if (cached && cached.url && Date.now() - cached.ts < 8000) {
      return cached.url;
    }
    try {
      const clone = svgEl.cloneNode(true);
      if (!clone.getAttribute('xmlns')) {
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      }
      const rect = svgEl.getBoundingClientRect();
      if (!clone.getAttribute('width') && rect.width > 0) {
        clone.setAttribute('width', String(Math.round(rect.width)));
      }
      if (!clone.getAttribute('height') && rect.height > 0) {
        clone.setAttribute('height', String(Math.round(rect.height)));
      }
      const markup = new XMLSerializer().serializeToString(clone);
      if (!markup || markup.length < 32) return '';
      const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      if (cached && cached.url) {
        try { URL.revokeObjectURL(cached.url); } catch (_) {}
      }
      mediaIndex.svgBlobs.set(svgEl, { url: blobUrl, ts: Date.now() });
      return blobUrl;
    } catch (_) {
      return '';
    }
  }

  function upgradeImageUrlHD(url) {
    if (!settings.upgradeHD || !url || !url.startsWith('http')) return url;

    const cached = mediaIndex.headProbes.get('UPGRADE:' + url);
    if (cached && cached.ok && cached.finalUrl) {
      return cached.finalUrl;
    }

    try {
      const u = new URL(url);
      const h = u.hostname.toLowerCase();

      if (h === 'pbs.twimg.com' && u.pathname.startsWith('/media/')) {
        u.searchParams.set('name', 'orig');
        return u.href;
      }
      if (h === 'cdn.bsky.app' && u.pathname.includes('/feed_thumbnail/')) {
        u.pathname = u.pathname.replace('/feed_thumbnail/', '/feed_fullsize/');
        return u.href;
      }
      if (h === 'images.unsplash.com' && u.searchParams.has('w')) {
        const w = parseInt(u.searchParams.get('w'), 10);
        if (!Number.isNaN(w) && w < 1600) {
          u.searchParams.set('w', '2000');
          return u.href;
        }
      }
    } catch (_) {}

    return url;
  }

  function maybeProbeHeadUpgrade(url, candidateUrl) {
    if (!settings.upgradeHD || !url || !candidateUrl || candidateUrl === url) return;
    const cacheKey = 'UPGRADE:' + url;
    if (mediaIndex.headProbes.has(cacheKey)) return;

    mediaIndex.headProbes.set(cacheKey, { ok: false, pending: true });
    try {
      chrome.runtime.sendMessage({ type: 'PROBE_HEAD', url: candidateUrl }, (res) => {
        if (chrome.runtime.lastError) return;
        if (res && res.ok) {
          mediaIndex.headProbes.set(cacheKey, {
            ok: true,
            finalUrl: res.finalUrl || candidateUrl,
            contentType: res.contentType || ''
          });
          if (res.contentType) {
            mediaIndex.headProbes.set(candidateUrl, res);
          }
          if (armedState && armedState.candidate) {
            const refreshed = resolveCandidateSync(armedState.candidate);
            if (refreshed && refreshed.ready) {
              armedState.resolved = refreshed;
              updateBadge(armedState.candidate.mediaEl, refreshed);
              scheduleHoverPrebuffer(refreshed);
            }
          }
        } else {
          mediaIndex.headProbes.set(cacheKey, { ok: false });
        }
      });
    } catch (_) {}
  }

  function maybeProbeImageUpgrades(url) {
    if (!settings.upgradeHD || !url || !url.startsWith('http')) return;
    if (url.includes('pinimg.com') && !url.includes('/originals/')) {
      const orig = url.replace(/\/(?:\d+x(?:\d+)?|736x|564x|474x|236x|1200x)\//i, '/originals/');
      maybeProbeHeadUpgrade(url, orig);
    } else if (url.includes('preview.redd.it/')) {
      try {
        const u = new URL(url);
        maybeProbeHeadUpgrade(url, `https://i.redd.it${u.pathname}`);
      } catch (_) {}
    } else if (url.includes('upload.wikimedia.org/wikipedia/') && url.includes('/thumb/')) {
      const m = url.match(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/[^/]+)\/thumb\/([^/]+\/[^/]+\/[^/]+)\/\d+px-.+$/);
      if (m) maybeProbeHeadUpgrade(url, `${m[1]}/${m[2]}`);
    }
  }

  // ---------------- Site Context Helpers (Instagram & X) ----------------
  function findNearbyInstagramContext(mediaEl) {
    const ctx = { shortcode: '', storyPk: '', posterUrls: [], isStory: false };
    const path = window.location.pathname || '';
    const pm = path.match(/\/(p|tv|reel|reels)\/([A-Za-z0-9_-]+)/);
    if (pm && pm[2]) ctx.shortcode = pm[2];
    const sm = path.match(/\/stories\/[^/]+\/(\d+)/);
    if (sm && sm[1]) {
      ctx.storyPk = sm[1];
      ctx.isStory = true;
    } else if (/\/stories\//.test(path)) {
      ctx.isStory = true;
    }

    if (mediaEl.tagName === 'VIDEO' && mediaEl.poster) {
      ctx.posterUrls.push(mediaEl.poster);
    }

    const mRect = mediaEl.getBoundingClientRect();
    let cur = mediaEl.parentElement;
    for (let depth = 0; depth < 6 && cur; depth++) {
      if (depth < 4 && mediaEl.tagName === 'VIDEO') {
        const imgs = cur.querySelectorAll('img');
        for (const img of imgs) {
          const r = img.getBoundingClientRect();
          if (r.width < 80 || r.height < 80) continue;
          const overlapX = Math.max(0, Math.min(r.right, mRect.right) - Math.max(r.left, mRect.left));
          const overlapY = Math.max(0, Math.min(r.bottom, mRect.bottom) - Math.max(r.top, mRect.top));
          const overlapArea = overlapX * overlapY;
          const mArea = Math.max(1, mRect.width * mRect.height);
          if (overlapArea / mArea > 0.35) {
            const u = img.currentSrc || img.src;
            if (u) ctx.posterUrls.push(u);
          }
        }
      }

      if (!ctx.shortcode) {
        const link = cur.querySelector('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], a[href*="/tv/"]');
        if (link) {
          const href = link.getAttribute('href') || '';
          const lm = href.match(/\/(p|tv|reel|reels)\/([A-Za-z0-9_-]+)/);
          if (lm && lm[2]) ctx.shortcode = lm[2];
        }
      }
      if (cur.tagName === 'ARTICLE') break;
      cur = cur.parentElement;
    }

    return ctx;
  }

  function findNearbyXContext(mediaEl) {
    const ctx = { tweetId: '', posterUrls: [] };
    if (mediaEl.tagName === 'VIDEO' && mediaEl.poster) {
      ctx.posterUrls.push(mediaEl.poster);
    }

    const playerBox = mediaEl.closest ? mediaEl.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="tweetPhoto"]') : null;
    if (playerBox) {
      const imgs = playerBox.querySelectorAll('img');
      for (const im of imgs) {
        const u = im.currentSrc || im.src;
        if (u && u.includes('twimg.com')) ctx.posterUrls.push(u);
      }
    }

    const article = mediaEl.closest ? mediaEl.closest('article[data-testid="tweet"], article') : null;
    if (article) {
      const links = article.querySelectorAll('a[href*="/status/"]');
      for (const a of links) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/\/([^/]+)\/status\/(\d+)/);
        if (m && m[2]) {
          ctx.tweetId = m[2];
          break;
        }
      }
    }

    if (!ctx.tweetId) {
      const pm = (window.location.pathname || '').match(/\/([^/]+)\/status\/(\d+)/);
      if (pm && pm[2]) ctx.tweetId = pm[2];
    }

    return ctx;
  }

  function findNearbyPinId(mediaEl) {
    let cur = mediaEl;
    for (let i = 0; i < 8 && cur; i++) {
      const attrId = cur.getAttribute && (cur.getAttribute('data-test-pin-id') || cur.getAttribute('data-pin-id'));
      if (attrId && /^\d{6,}$/.test(attrId)) return attrId;
      if (cur.tagName === 'A' && cur.getAttribute('href')) {
        const m = cur.getAttribute('href').match(/\/pin\/(\d{6,})/);
        if (m && m[1]) return m[1];
      }
      cur = cur.parentElement;
    }
    const pm = (window.location.pathname || '').match(/\/pin\/(\d{6,})/);
    return pm && pm[1] ? pm[1] : '';
  }

  function extractRedditPlayerVideo(mediaEl) {
    let cur = mediaEl;
    for (let i = 0; i < 8 && cur; i++) {
      const tag = (cur.tagName || '').toLowerCase();
      if (tag === 'shreddit-player' || tag === 'shreddit-player-2') {
        const src = cur.getAttribute('src') || '';
        if (src && /^https?:\/\/.+\.mp4/i.test(src)) return src;
        const pkg = cur.getAttribute('packaged-media-json');
        if (pkg) {
          try {
            const data = JSON.parse(pkg);
            const mp4s = data && data.playbackMp4s && data.playbackMp4s.permutations;
            if (Array.isArray(mp4s) && mp4s.length > 0) {
              const best = mp4s[mp4s.length - 1];
              const url = best && best.source && best.source.url;
              if (url && url.startsWith('http')) return url;
            }
          } catch (_) {}
        }
      }
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
    }
    return '';
  }

  function extractAudioUrlFromElement(el) {
    if (!el) return '';
    if (el.tagName === 'AUDIO') {
      const srcs = [el.currentSrc, el.src];
      const sources = el.querySelectorAll('source[src]');
      for (const s of sources) srcs.push(s.src);
      for (const s of srcs) {
        if (!s || typeof s !== 'string') continue;
        if (/^https?:\/\//i.test(s) && !/\.m3u8(\?|$)|\.mpd(\?|$)/i.test(s)) return s;
        if (s.startsWith('blob:') && mediaIndex.verifiedBlobs.has(s)) return s;
        if (s.startsWith('data:audio/')) return s;
      }
    }
    if (el.tagName === 'A' && el.href && AUDIO_EXT_RE.test(el.href)) {
      return el.href;
    }
    if (el.getAttribute) {
      for (const attr of ['data-audio-src', 'data-audio', 'data-mp3', 'data-track-url', 'data-src', 'data-url']) {
        const v = el.getAttribute(attr);
        if (v && (/^(https?:|blob:)/i.test(v)) && (AUDIO_EXT_RE.test(v) || attr.includes('audio') || attr.includes('mp3') || attr.includes('track'))) {
          try {
            return new URL(v, window.location.href).href;
          } catch (_) {}
        }
      }
    }
    return '';
  }

  // ---------------- Core Synchronous Resolver ----------------
  function resolveCandidateSync(candidate) {
    if (!candidate || !candidate.mediaEl) return null;
    const { mediaEl, kind } = candidate;

    // 1. VIDEO
    if (kind === 'video') {
      // Skip MSE-only streaming hosts (e.g. YouTube, Netflix, Twitch) so no useless "..." pill appears
      if (IS_MSE_ONLY_HOST) return null;

      let resolvedRec = null;
      let directUrl = '';
      let hintMime = '';

      const posterCandidates = [];
      if (mediaEl.poster) posterCandidates.push(mediaEl.poster);
      let igCtx = null;
      let xCtx = null;

      if (IS_META) {
        igCtx = findNearbyInstagramContext(mediaEl);
        for (const p of igCtx.posterUrls) posterCandidates.push(p);
      } else if (IS_X) {
        xCtx = findNearbyXContext(mediaEl);
        for (const p of xCtx.posterUrls) posterCandidates.push(p);
      }

      for (const pUrl of posterCandidates) {
        const keys = extractAssetKeysFromUrl(pUrl);
        for (const k of keys) {
          const hit = mediaIndex.byAssetKey.get(k);
          if (hit && hit.isVideo && hit.url) {
            resolvedRec = hit;
            break;
          }
        }
        if (resolvedRec) break;
      }

      if (!resolvedRec && IS_X && xCtx && xCtx.tweetId) {
        const items = mediaIndex.byTweetId.get(xCtx.tweetId);
        if (items && items.length > 0) {
          const v = items.find((it) => it.isVideo && it.url);
          if (v) resolvedRec = v;
        }
      }

      if (!resolvedRec && IS_META && igCtx && igCtx.storyPk) {
        const items = mediaIndex.byPk.get(igCtx.storyPk);
        if (items && items.length > 0) {
          const v = items.find((it) => it.isVideo && it.url);
          if (v) resolvedRec = v;
        }
      }

      if (!resolvedRec && IS_META && igCtx && igCtx.shortcode) {
        const items = mediaIndex.byCode.get(igCtx.shortcode);
        if (items && items.length > 0) {
          const videos = items.filter((it) => it.isVideo && it.url);
          if (videos.length > 0) resolvedRec = videos[0];
        }
      }

      if (!resolvedRec && IS_PIN) {
        const pinId = findNearbyPinId(mediaEl);
        if (pinId) {
          const hit = mediaIndex.byPinId.get(pinId);
          if (hit && hit.isVideo && hit.url) resolvedRec = hit;
        }
      }

      if (!resolvedRec && IS_REDDIT) {
        const rUrl = extractRedditPlayerVideo(mediaEl);
        if (rUrl) directUrl = rUrl;
      }

      if (!resolvedRec && !directUrl) {
        const rawSources = [mediaEl.currentSrc, mediaEl.src];
        const sourceNodes = mediaEl.querySelectorAll('source[src]');
        for (const sn of sourceNodes) rawSources.push(sn.src);

        for (let s of rawSources) {
          if (!s || typeof s !== 'string') continue;
          if (/\.gifv(\?|$)/i.test(s)) s = s.replace(/\.gifv(\?|$)/i, '.mp4$1');
          if (/^https?:\/\//i.test(s) && !/\.m3u8(\?|$)|\.mpd(\?|$)|bytestart=/i.test(s)) {
            directUrl = s;
            break;
          }
          if (s.startsWith('blob:') && mediaIndex.verifiedBlobs.has(s)) {
            directUrl = s;
            hintMime = mediaIndex.verifiedBlobs.get(s).mime || 'video/mp4';
            break;
          }
        }
      }

      if (!resolvedRec && !directUrl && !IS_META && !IS_PIN && !IS_X) {
        if (recentTabVideos.length > 0) {
          directUrl = recentTabVideos[0].url;
          hintMime = recentTabVideos[0].mime || '';
        }
      }

      const finalUrl = (resolvedRec && resolvedRec.url) || directUrl;
      if (finalUrl) {
        const { mime, ext } = detectMimeAndExt(finalUrl, 'video', (resolvedRec && resolvedRec.mime) || hintMime);
        const filename = buildFilename({ url: finalUrl, ext, siteMeta: resolvedRec, mediaEl, mediaKind: 'video' });
        return {
          ready: true,
          pending: false,
          isVideo: true,
          isAudio: false,
          kind: 'video',
          url: finalUrl,
          mime,
          ext,
          label: ext.toUpperCase(),
          filename
        };
      }

      return {
        ready: false,
        pending: true,
        isVideo: true,
        isAudio: false,
        kind: 'video',
        label: '…'
      };
    }

    // 2. AUDIO
    if (kind === 'audio') {
      let audioUrl = extractAudioUrlFromElement(mediaEl);
      let hintMime = '';

      if (!audioUrl && recentJsAudios.length > 0 && Date.now() - recentJsAudios[0].ts < 120000) {
        audioUrl = recentJsAudios[0].url;
      }
      if (!audioUrl && recentTabAudios.length > 0) {
        audioUrl = recentTabAudios[0].url;
        hintMime = recentTabAudios[0].mime || '';
      }

      if (audioUrl) {
        const { mime, ext } = detectMimeAndExt(audioUrl, 'audio', hintMime);
        const filename = buildFilename({ url: audioUrl, ext, mediaEl, mediaKind: 'audio' });
        return {
          ready: true,
          pending: false,
          isVideo: false,
          isAudio: true,
          kind: 'audio',
          url: audioUrl,
          mime,
          ext,
          label: ext.toUpperCase(),
          filename
        };
      }

      return {
        ready: false,
        pending: true,
        isVideo: false,
        isAudio: true,
        kind: 'audio',
        label: '…'
      };
    }

    // 3. IMAGE or CSS BACKGROUND IMAGE
    if (kind === 'image' || kind === 'bg') {
      let rawUrl = kind === 'image' ? extractBestImageUrlFromElement(mediaEl) : extractCssBgImageUrl(mediaEl);
      if (!rawUrl) return null;

      let siteMeta = null;
      let isVideoOverride = false;

      const assetKeys = extractAssetKeysFromUrl(rawUrl);
      if (settings.upgradeHD) {
        for (const k of assetKeys) {
          const hit = mediaIndex.byAssetKey.get(k);
          if (hit && hit.url) {
            if (!hit.isVideo) {
              rawUrl = hit.url;
              siteMeta = hit;
              break;
            } else if (IS_PIN) {
              rawUrl = hit.url;
              siteMeta = hit;
              isVideoOverride = true;
              break;
            }
          }
        }
      }

      if (!siteMeta && IS_PIN) {
        const pinId = findNearbyPinId(mediaEl);
        if (pinId) {
          const hit = mediaIndex.byPinId.get(pinId);
          if (hit && hit.url) {
            rawUrl = hit.url;
            siteMeta = hit;
            isVideoOverride = Boolean(hit.isVideo);
          } else {
            siteMeta = { site: 'pinterest', pinId };
          }
        }
      }

      if (!isVideoOverride) {
        rawUrl = upgradeImageUrlHD(rawUrl);
      }

      const mKind = isVideoOverride ? 'video' : 'image';
      const { mime, ext } = detectMimeAndExt(rawUrl, mKind, siteMeta && siteMeta.mime);
      const filename = buildFilename({ url: rawUrl, ext, siteMeta, mediaEl, mediaKind: mKind });

      return {
        ready: true,
        pending: false,
        isVideo: isVideoOverride,
        isAudio: false,
        kind: isVideoOverride ? 'video' : kind,
        url: rawUrl,
        mime,
        ext,
        label: ext.toUpperCase(),
        filename
      };
    }

    // 4. INLINE SVG
    if (kind === 'svg') {
      const blobUrl = serializeSvgToBlobUrl(mediaEl);
      if (!blobUrl) return null;
      const filename = buildFilename({ url: '', ext: 'svg', mediaEl, mediaKind: 'image' });
      return {
        ready: true,
        pending: false,
        isVideo: false,
        isAudio: false,
        kind: 'svg',
        url: blobUrl,
        mime: 'image/svg+xml',
        ext: 'svg',
        label: 'SVG',
        filename
      };
    }

    // 5. CANVAS
    if (kind === 'canvas') {
      const cached = mediaIndex.canvasBlobs.get(mediaEl);
      if (cached && cached.url && Date.now() - cached.ts < 4000) {
        const filename = buildFilename({ url: '', ext: 'png', mediaEl, mediaKind: 'image' });
        return {
          ready: true,
          pending: false,
          isVideo: false,
          isAudio: false,
          kind: 'canvas',
          url: cached.url,
          mime: 'image/png',
          ext: 'png',
          label: 'PNG',
          filename
        };
      }
      try {
        if (mediaEl.width > 0 && mediaEl.height > 0 && mediaEl.width * mediaEl.height <= 4000000) {
          const dataUrl = mediaEl.toDataURL('image/png');
          if (dataUrl && dataUrl.length < 3000000) {
            const filename = buildFilename({ url: '', ext: 'png', mediaEl, mediaKind: 'image' });
            return {
              ready: true,
              pending: false,
              isVideo: false,
              isAudio: false,
              kind: 'canvas',
              url: dataUrl,
              mime: 'image/png',
              ext: 'png',
              label: 'PNG',
              filename
            };
          }
        }
      } catch (_) {
        return null;
      }
    }

    return null;
  }

  let probeCounter = 1;
  const lastProbedWeak = new WeakMap();

  function enrichCandidateAsync(candidate, resolved) {
    if (!candidate || !candidate.mediaEl) return;
    const { mediaEl, kind } = candidate;

    if (resolved && resolved.ready) {
      scheduleHoverPrebuffer(resolved);
    }

    if (kind === 'video' || kind === 'audio') {
      if (IS_MSE_ONLY_HOST) return;

      if (kind === 'audio' || (!IS_META && !IS_PIN && !IS_X)) {
        refreshTabMediaAsync();
      }
      if (!resolved || !resolved.ready) {
        const lastTs = lastProbedWeak.get(mediaEl) || 0;
        if (Date.now() - lastTs > 900) {
          lastProbedWeak.set(mediaEl, Date.now());
          const pid = String(probeCounter++);
          mediaEl.setAttribute('data-da-probe', pid);
          const detail = { probeId: pid };
          if (IS_IG) {
            const ctx = findNearbyInstagramContext(mediaEl);
            if (ctx.shortcode) detail.shortcode = ctx.shortcode;
            if (ctx.isStory) detail.isStory = true;
          }
          window.dispatchEvent(new CustomEvent('draganything:probe', { detail }));
          setTimeout(() => {
            try { mediaEl.removeAttribute('data-da-probe'); } catch (_) {}
          }, 150);
        }
      }
    } else if (kind === 'image') {
      if (resolved && resolved.url) {
        maybeProbeImageUpgrades(resolved.url);
      }
      if (IS_PIN && resolved && resolved.url && resolved.url.includes('pinimg.com') && !resolved.url.includes('/originals/')) {
        const lastTs = lastProbedWeak.get(mediaEl) || 0;
        if (Date.now() - lastTs > 3000) {
          lastProbedWeak.set(mediaEl, Date.now());
          const pid = String(probeCounter++);
          mediaEl.setAttribute('data-da-probe', pid);
          window.dispatchEvent(new CustomEvent('draganything:probe', { detail: { probeId: pid } }));
          setTimeout(() => {
            try { mediaEl.removeAttribute('data-da-probe'); } catch (_) {}
          }, 150);
        }
      }
    } else if (kind === 'canvas') {
      const existing = mediaIndex.canvasBlobs.get(mediaEl);
      if (!existing || Date.now() - existing.ts > 3000) {
        try {
          mediaEl.toBlob((blob) => {
            if (!blob) return;
            const prev = mediaIndex.canvasBlobs.get(mediaEl);
            if (prev && prev.url && prev.url.startsWith('blob:')) {
              try { URL.revokeObjectURL(prev.url); } catch (_) {}
            }
            const blobUrl = URL.createObjectURL(blob);
            mediaIndex.canvasBlobs.set(mediaEl, { url: blobUrl, ts: Date.now() });
          }, 'image/png');
        } catch (_) {}
      }
    }
  }

  // ---------------- Deep Hit-Testing & Overlay Piercing ----------------
  function deepElementsFromPoint(x, y) {
    const result = [];
    const seen = new Set();

    function collect(root) {
      if (!root || typeof root.elementsFromPoint !== 'function') return;
      let list;
      try {
        list = root.elementsFromPoint(x, y);
      } catch (_) {
        return;
      }
      for (const el of list) {
        if (!el || seen.has(el)) continue;
        seen.add(el);
        result.push(el);
        if (el.shadowRoot && el !== uiHost) {
          collect(el.shadowRoot);
        }
      }
    }

    collect(document);
    return result;
  }

  const INTERACTIVE_TAGS = new Set([
    'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'LABEL', 'SUMMARY', 'DETAILS'
  ]);

  const INTERACTIVE_ROLES = new Set([
    'slider', 'textbox', 'combobox', 'listbox', 'menu', 'menuitem',
    'tab', 'switch', 'checkbox', 'radio', 'progressbar', 'scrollbar'
  ]);

  const CONTROL_ARIA_RE = /\b(like|unlike|dislike|comment|share|send|save|unsave|bookmark|mute|unmute|audio|volume|sound|close|dismiss|next|previous|prev|back|more|options|menu|settings|fullscreen|follow|unfollow|subscribe|remix|search|reply|repost|retweet|favorite)\b/i;

  function isTextDirectlyUnderCursor(el, x, y) {
    if (!el || el.nodeType !== 1) return false;
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && child.textContent && child.textContent.trim().length > 0) {
        try {
          const range = document.createRange();
          range.selectNodeContents(child);
          const rects = range.getClientRects();
          for (const r of rects) {
            if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) {
              return true;
            }
          }
        } catch (_) {}
      }
    }
    return false;
  }

  function isInteractiveControl(topEl, x, y) {
    if (!topEl || topEl === uiHost) return true;
    if (topEl.isContentEditable) return true;
    if (INTERACTIVE_TAGS.has(topEl.tagName)) return true;
    if (topEl.tagName === 'AUDIO') return false;
    if (topEl.tagName === 'A' && topEl.href && AUDIO_EXT_RE.test(topEl.href)) return false;
    if (isTextDirectlyUnderCursor(topEl, x, y)) return true;

    let cur = topEl;
    for (let i = 0; i < 4 && cur && cur !== document.body; i++) {
      const tag = cur.tagName;
      const role = (cur.getAttribute && cur.getAttribute('role')) || '';
      if (INTERACTIVE_TAGS.has(tag) || INTERACTIVE_ROLES.has(role)) return true;

      if (tag === 'BUTTON' || role === 'button') {
        const rect = cur.getBoundingClientRect();
        const aria = (cur.getAttribute && cur.getAttribute('aria-label')) || '';
        if (rect.width < 130 || rect.height < 130) return true;
        if (tag === 'BUTTON' && rect.width < 180 && rect.height < 180) return true;
        if (CONTROL_ARIA_RE.test(aria) && (rect.width < 180 || rect.height < 180)) return true;
      }
      if (tag === 'svg' || tag === 'SVG') {
        const rect = cur.getBoundingClientRect();
        if (rect.width < 96 || rect.height < 96) return true;
      }
      cur = cur.parentElement;
    }

    return false;
  }

  const TRIVIAL_META_RE = /profile\s*(pic|picture|photo|image)|user[-_\s]?avatar|channel[-_\s]?(icon|avatar|thumbnail)|story[-_\s]?ring|\bavatar\b|\bpfp\b|brand[-_\s]?logo|site[-_\s]?logo|\blogo\b|\bemoji\b|\bsticker\b|\bbadge\b/i;
  const TRIVIAL_URL_RE = /\/profile_images\/|\/avatars?\/|gravatar\.com\/avatar|twemoji|\/emoji|favicon|gstatic\.com\/images\/branding|\/sprites?\//i;

  function isCircularBox(el, rect) {
    try {
      const st = window.getComputedStyle(el);
      const rad = st.borderTopLeftRadius || st.borderRadius || '';
      if (!rad || rad === '0px') return false;
      const minSide = Math.min(rect.width, rect.height);
      if (rad.includes('%')) {
        const pct = parseFloat(rad);
        if (!Number.isNaN(pct) && pct >= 45) return true;
      } else {
        const px = parseFloat(rad);
        if (!Number.isNaN(px) && px >= minSide * 0.45) return true;
      }
    } catch (_) {}
    return false;
  }

  function isTrivialMediaElement(el, kind) {
    if (!el || kind === 'video' || kind === 'audio') return false;
    if (document.contentType && document.contentType.startsWith('image/')) return false;

    const r = el.getBoundingClientRect();
    const maxSide = Math.max(r.width, r.height);
    const area = r.width * r.height;

    if (kind === 'svg' || kind === 'bg') {
      if (r.width < 140 || r.height < 140 || area < 22000) return true;
    } else {
      if (r.width < 110 || r.height < 110 || area < 16000) return true;
    }

    if (kind === 'image') {
      const src = el.currentSrc || el.src || '';
      if (src && TRIVIAL_URL_RE.test(src)) return true;
    }

    let cur = el;
    for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
      if (cur.getAttribute) {
        const alt = cur.getAttribute('alt') || '';
        const aria = cur.getAttribute('aria-label') || '';
        const title = cur.getAttribute('title') || '';
        const testid = cur.getAttribute('data-testid') || '';
        const id = cur.id || '';
        const tagLower = (cur.tagName || '').toLowerCase();

        if (
          (alt && TRIVIAL_META_RE.test(alt)) ||
          (aria && TRIVIAL_META_RE.test(aria)) ||
          (title && TRIVIAL_META_RE.test(title)) ||
          (testid && /avatar|profile|logo|icon|badge|emoji/i.test(testid)) ||
          (id && /^(avatar|channel-thumbnail|logo|brand-logo)$/i.test(id)) ||
          tagLower.includes('avatar')
        ) {
          return true;
        }
      }
      cur = cur.parentElement;
    }

    const aspect = r.width / Math.max(1, r.height);
    if (maxSide <= 220 && aspect >= 0.8 && aspect <= 1.25) {
      if (isCircularBox(el, r)) return true;
      let p = el.parentElement;
      for (let d = 0; d < 2 && p && p !== document.body; d++) {
        const pr = p.getBoundingClientRect();
        if (Math.abs(pr.width - r.width) <= 18 && Math.abs(pr.height - r.height) <= 18) {
          if (isCircularBox(p, pr)) return true;
        }
        p = p.parentElement;
      }
    }

    if (maxSide <= 220 && el.closest && el.closest('header, nav, footer, [role="navigation"], [role="banner"]')) {
      return true;
    }

    if (kind === 'svg' && el.closest && el.closest('a, button, [role="button"]')) {
      return true;
    }

    if (IS_META && maxSide <= 170 && aspect >= 0.85 && aspect <= 1.15 && el.closest && el.closest('[role="menu"], [role="listitem"] button, header')) {
      return true;
    }

    return false;
  }

  function isRectVisibleAndContains(el, x, y, minW, minH) {
    const r = el.getBoundingClientRect();
    if (r.width < minW || r.height < minH) return false;
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
    try {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) {
        return false;
      }
    } catch (_) {}
    return true;
  }

  function detectMediaAtPoint(x, y) {
    const stack = deepElementsFromPoint(x, y);
    if (!stack.length) return null;

    const topEl = stack[0];
    if (topEl === uiHost) return null;
    if (isInteractiveControl(topEl, x, y)) return null;

    let videoEl = null;
    let audioEl = null;
    let imgEl = null;
    let svgEl = null;
    let canvasEl = null;
    let bgEl = null;

    for (const el of stack) {
      if (el === uiHost) continue;
      const tag = el.tagName;

      if (tag === 'VIDEO' && !videoEl) {
        if (isRectVisibleAndContains(el, x, y, 80, 80)) {
          if (el.controls) {
            const r = el.getBoundingClientRect();
            if (y > r.bottom - 52) return null;
          }
          videoEl = el;
          break;
        }
      } else if (tag === 'AUDIO' && !audioEl) {
        if (isRectVisibleAndContains(el, x, y, 60, 24)) {
          audioEl = el;
          break;
        }
      } else if (tag === 'A' && !audioEl && el.href && AUDIO_EXT_RE.test(el.href)) {
        audioEl = el;
      } else if (!audioEl && el.getAttribute && (el.getAttribute('data-audio-src') || el.getAttribute('data-mp3') || el.getAttribute('data-track-url'))) {
        if (isRectVisibleAndContains(el, x, y, 40, 24)) {
          audioEl = el;
        }
      } else if (tag === 'IMG' && !imgEl) {
        if (isRectVisibleAndContains(el, x, y, 110, 110) && !isTrivialMediaElement(el, 'image')) {
          imgEl = el;
        }
      } else if ((tag === 'svg' || tag === 'SVG') && !svgEl && settings.extraMedia) {
        if (isRectVisibleAndContains(el, x, y, 140, 140) && !isTrivialMediaElement(el, 'svg')) {
          svgEl = el;
        }
      } else if (tag === 'CANVAS' && !canvasEl && settings.extraMedia) {
        if (isRectVisibleAndContains(el, x, y, 110, 110) && !isTrivialMediaElement(el, 'canvas')) {
          canvasEl = el;
        }
      } else if (!bgEl && settings.extraMedia && tag !== 'HTML' && tag !== 'BODY') {
        if (isRectVisibleAndContains(el, x, y, 140, 140) && !isTrivialMediaElement(el, 'bg')) {
          const bgUrl = extractCssBgImageUrl(el);
          if (bgUrl) bgEl = el;
        }
      }
    }

    if (!videoEl && !audioEl && !imgEl) {
      const containersToCheck = stack.slice(0, 4);
      if (topEl.parentElement && !containersToCheck.includes(topEl.parentElement)) {
        containersToCheck.push(topEl.parentElement);
      }
      for (const container of containersToCheck) {
        if (!container || container === document.body || container === document.documentElement) continue;
        const vids = container.querySelectorAll('video');
        for (const v of vids) {
          if (isRectVisibleAndContains(v, x, y, 80, 80)) {
            if (v.controls && y > v.getBoundingClientRect().bottom - 52) return null;
            videoEl = v;
            break;
          }
        }
        if (videoEl) break;

        const auds = container.querySelectorAll('audio');
        for (const a of auds) {
          if (a.currentSrc || a.src || a.querySelector('source[src]')) {
            audioEl = a;
            break;
          }
        }
        if (audioEl) break;

        const imgs = container.querySelectorAll('img');
        for (const im of imgs) {
          if (isRectVisibleAndContains(im, x, y, 110, 110) && !isTrivialMediaElement(im, 'image')) {
            imgEl = im;
            break;
          }
        }
        if (imgEl) break;
      }
    }

    if (videoEl) return { hitEl: topEl, mediaEl: videoEl, kind: 'video' };
    if (audioEl) return { hitEl: topEl, mediaEl: audioEl, kind: 'audio' };
    if (imgEl) return { hitEl: topEl, mediaEl: imgEl, kind: 'image' };
    if (svgEl) return { hitEl: topEl, mediaEl: svgEl, kind: 'svg' };
    if (canvasEl) return { hitEl: topEl, mediaEl: canvasEl, kind: 'canvas' };
    if (bgEl) return { hitEl: topEl, mediaEl: bgEl, kind: 'bg' };
    return null;
  }

  // ---------------- Arming / Disarming Elements ----------------
  let armedState = null;

  function saveAndArmElement(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.tagName === 'AUDIO' && el.controls) return null;
    const saved = {
      el,
      hadDraggable: el.hasAttribute('draggable'),
      draggableVal: el.getAttribute('draggable'),
      webkitUserDrag: el.style.getPropertyValue('-webkit-user-drag'),
      webkitUserDragPrio: el.style.getPropertyPriority('-webkit-user-drag')
    };
    el.setAttribute('draggable', 'true');
    el.style.setProperty('-webkit-user-drag', 'element', 'important');
    return saved;
  }

  function restoreArmedElement(saved) {
    if (!saved || !saved.el) return;
    const el = saved.el;
    try {
      if (saved.hadDraggable) {
        el.setAttribute('draggable', saved.draggableVal);
      } else {
        el.removeAttribute('draggable');
      }
      if (saved.webkitUserDrag) {
        el.style.setProperty('-webkit-user-drag', saved.webkitUserDrag, saved.webkitUserDragPrio);
      } else {
        el.style.removeProperty('-webkit-user-drag');
      }
    } catch (_) {}
  }

  function disarmCurrent() {
    clearTimeout(hoverBufferTimer);
    if (!armedState) return;
    restoreArmedElement(armedState.savedHit);
    if (armedState.savedMedia) restoreArmedElement(armedState.savedMedia);
    armedState = null;
  }

  function armCandidate(candidate) {
    if (!candidate) {
      disarmCurrent();
      hideBadge();
      return;
    }

    const resolved = resolveCandidateSync(candidate);
    if (!resolved) {
      disarmCurrent();
      hideBadge();
      return;
    }

    const sameTarget =
      armedState &&
      armedState.hitEl === candidate.hitEl &&
      armedState.mediaEl === candidate.mediaEl;

    if (!sameTarget) {
      disarmCurrent();
      const savedHit = saveAndArmElement(candidate.hitEl);
      const savedMedia =
        candidate.mediaEl && candidate.mediaEl !== candidate.hitEl
          ? saveAndArmElement(candidate.mediaEl)
          : null;
      armedState = {
        hitEl: candidate.hitEl,
        mediaEl: candidate.mediaEl,
        candidate,
        resolved,
        savedHit,
        savedMedia
      };
    } else {
      armedState.candidate = candidate;
      armedState.resolved = resolved;
    }

    enrichCandidateAsync(candidate, resolved);
    updateBadge(candidate.mediaEl, resolved);
  }

  // ---------------- Material 3 Expressive In-Page Shadow DOM UI ----------------
  const GHOST_THEMES = {
    fig:  { bg: '#2B2240', fg: '#EADDFF', chipBg: '#6750A4', chipFg: '#FFFFFF' },
    sage: { bg: '#1D291A', fg: '#B8F397', chipBg: '#386A20', chipFg: '#FFFFFF' },
    clay: { bg: '#2F1D18', fg: '#FFDBCE', chipBg: '#9A4523', chipFg: '#FFFFFF' },
    tide: { bg: '#15272B', fg: '#A1EFFF', chipBg: '#006876', chipFg: '#FFFFFF' }
  };

  let uiHost = null;
  let uiShadow = null;
  let uiRoot = null;
  let splitPillEl = null;
  let pillDragBtn = null;
  let pillLabelEl = null;
  let pillSaveBtn = null;
  let progEl = null;
  let progTitleEl = null;
  let progSubEl = null;
  let progTrackEl = null;
  let progFillEl = null;
  let progCloseBtn = null;
  let progHideTimer = null;
  let progHovering = false;
  let progCancelFn = null;
  let toastEl = null;
  let toastTimer = null;
  let recoveryEl = null;
  let recoveryTitleEl = null;
  let recoverySaveBtn = null;
  let recoveryAltBtn = null;
  let recoveryCloseBtn = null;
  let recoveryTimer = null;
  let recoveryItem = null;
  let badgeHideTimer = null;
  let badgeHovering = false;
  let badgeBoundState = null;

  function applyPaletteToUI() {
    if (uiRoot) {
      uiRoot.setAttribute('data-palette', settings.palette || 'fig');
    }
  }

  function ensureUI() {
    if (uiHost || !document.body) return;
    uiHost = document.createElement('div');
    uiHost.id = 'draganything-ui-host';
    uiHost.style.cssText =
      'position:fixed !important;inset:0 !important;pointer-events:none !important;z-index:2147483646 !important;margin:0 !important;padding:0 !important;border:0 !important;';

    uiShadow = uiHost.attachShadow({ mode: 'open' });
    uiShadow.innerHTML = `
      <style>
        :host {
          --spring-fast: linear(0.000, 0.106, 0.334, 0.585, 0.801, 0.955, 1.048, 1.088, 1.094, 1.078, 1.055, 1.032, 1.013, 1.001, 0.994, 0.991, 0.991, 0.993, 0.996, 0.998, 0.999, 1.000);
          --spring-effects: linear(0.000, 0.118, 0.328, 0.525, 0.680, 0.791, 0.866, 0.916, 0.948, 0.968, 0.981, 0.988, 0.993, 0.996, 0.998, 1.000);
          --da-font: "Segoe UI Variable", ui-rounded, -apple-system, BlinkMacSystemFont, sans-serif;
        }

        .da-root[data-palette="fig"] {
          --md-primary: #6750A4;
          --md-on-primary: #FFFFFF;
          --md-primary-container: #EADDFF;
          --md-on-primary-container: #21005D;
          --md-secondary-container: #E8DEF8;
          --md-surface: #FEF7FF;
          --md-surface-hi: #E6E0E9;
          --md-on-surface: #1D1B20;
          --md-on-surface-var: #49454F;
          --md-tertiary-container: #FFD8E4;
          --md-on-tertiary-container: #31111D;
        }
        .da-root[data-palette="sage"] {
          --md-primary: #386A20;
          --md-on-primary: #FFFFFF;
          --md-primary-container: #B8F397;
          --md-on-primary-container: #072100;
          --md-secondary-container: #D9E7CB;
          --md-surface: #F7FBF1;
          --md-surface-hi: #DFE4DA;
          --md-on-surface: #181D17;
          --md-on-surface-var: #43483E;
          --md-tertiary-container: #BCEBEF;
          --md-on-tertiary-container: #002022;
        }
        .da-root[data-palette="clay"] {
          --md-primary: #9A4523;
          --md-on-primary: #FFFFFF;
          --md-primary-container: #FFDBCE;
          --md-on-primary-container: #370E00;
          --md-secondary-container: #F5DDD4;
          --md-surface: #FFF8F6;
          --md-surface-hi: #F0DFD9;
          --md-on-surface: #231916;
          --md-on-surface-var: #53433E;
          --md-tertiary-container: #F2E2A9;
          --md-on-tertiary-container: #221B00;
        }
        .da-root[data-palette="tide"] {
          --md-primary: #006876;
          --md-on-primary: #FFFFFF;
          --md-primary-container: #A1EFFF;
          --md-on-primary-container: #001F25;
          --md-secondary-container: #CDE7EC;
          --md-surface: #F4FAFB;
          --md-surface-hi: #DCE4E5;
          --md-on-surface: #161D1E;
          --md-on-surface-var: #3F484A;
          --md-tertiary-container: #D8E2FF;
          --md-on-tertiary-container: #0B1B36;
        }

        @media (prefers-color-scheme: dark) {
          .da-root[data-palette="fig"] {
            --md-primary: #D0BCFF;
            --md-on-primary: #381E72;
            --md-primary-container: #4F378B;
            --md-on-primary-container: #EADDFF;
            --md-secondary-container: #4A4458;
            --md-surface: #1D1B20;
            --md-surface-hi: #322F37;
            --md-on-surface: #E6E0E9;
            --md-on-surface-var: #CAC4D0;
            --md-tertiary-container: #633B48;
            --md-on-tertiary-container: #FFD8E4;
          }
          .da-root[data-palette="sage"] {
            --md-primary: #9DD67E;
            --md-on-primary: #103800;
            --md-primary-container: #205107;
            --md-on-primary-container: #B8F397;
            --md-secondary-container: #3E4A36;
            --md-surface: #181D17;
            --md-surface-hi: #2D322B;
            --md-on-surface: #E0E4DA;
            --md-on-surface-var: #C3C8BC;
            --md-tertiary-container: #1F4E52;
            --md-on-tertiary-container: #BCEBEF;
          }
          .da-root[data-palette="clay"] {
            --md-primary: #FFB59A;
            --md-on-primary: #5B1C00;
            --md-primary-container: #7B2E0D;
            --md-on-primary-container: #FFDBCE;
            --md-secondary-container: #5D4036;
            --md-surface: #231916;
            --md-surface-hi: #382C29;
            --md-on-surface: #F0DFD9;
            --md-on-surface-var: #D8C2BB;
            --md-tertiary-container: #51461A;
            --md-on-tertiary-container: #F2E2A9;
          }
          .da-root[data-palette="tide"] {
            --md-primary: #5AD5E8;
            --md-on-primary: #00363E;
            --md-primary-container: #004E59;
            --md-on-primary-container: #A1EFFF;
            --md-secondary-container: #334B4F;
            --md-surface: #161D1E;
            --md-surface-hi: #2A3234;
            --md-on-surface: #DCE4E5;
            --md-on-surface-var: #BFC8CA;
            --md-tertiary-container: #394664;
            --md-on-tertiary-container: #D8E2FF;
          }
        }

        /* M3 Expressive Split Hover Pill */
        .da-split-wrap {
          position: fixed;
          top: 0;
          left: 0;
          display: inline-flex;
          align-items: center;
          gap: 2px;
          filter: drop-shadow(0 4px 14px rgba(0, 0, 0, 0.28));
          pointer-events: none;
          visibility: hidden;
          user-select: none;
          -webkit-user-select: none;
          opacity: 0;
          transform-origin: top left;
          transform: scale(0.84) translateY(-3px);
          transition:
            opacity 0.16s var(--spring-effects),
            transform 0.3s var(--spring-fast),
            visibility 0s linear 0.18s;
        }
        .da-split-wrap.visible {
          opacity: 1;
          visibility: visible;
          pointer-events: auto;
          transform: scale(1) translateY(0);
          transition:
            opacity 0.16s var(--spring-effects),
            transform 0.3s var(--spring-fast),
            visibility 0s linear 0s;
        }

        .da-seg-drag {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          height: 30px;
          padding: 0 11px 0 8px;
          border-radius: 15px 4px 4px 15px;
          background: var(--md-primary-container);
          color: var(--md-on-primary-container);
          font: 700 11px/1 var(--da-font);
          font-variant-numeric: tabular-nums;
          letter-spacing: 0.03em;
          cursor: grab;
          -webkit-user-drag: element;
          transition: border-radius 0.28s var(--spring-fast), background 0.18s var(--spring-effects), color 0.18s var(--spring-effects), transform 0.28s var(--spring-fast);
        }
        .da-seg-drag:hover {
          background: var(--md-primary);
          color: var(--md-on-primary);
          border-radius: 10px 4px 4px 10px;
        }
        .da-seg-drag:active {
          cursor: grabbing;
          border-radius: 8px;
          transform: scale(0.95);
        }

        .da-seg-save {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 30px;
          height: 30px;
          border: none;
          padding: 0;
          border-radius: 4px 15px 15px 4px;
          background: var(--md-surface);
          color: var(--md-on-surface);
          cursor: pointer;
          transition: border-radius 0.28s var(--spring-fast), background 0.18s var(--spring-effects), color 0.18s var(--spring-effects), transform 0.28s var(--spring-fast);
        }
        .da-seg-save:hover {
          background: var(--md-primary);
          color: var(--md-on-primary);
          border-radius: 15px;
        }
        .da-seg-save:active {
          border-radius: 8px;
          transform: scale(0.92);
        }

        .da-ms {
          width: 15px;
          height: 15px;
          fill: currentColor;
          flex-shrink: 0;
          display: block;
        }

        /* M3 Expressive Live Download Progress Card */
        .da-progress {
          position: fixed;
          bottom: 20px;
          right: 20px;
          display: none;
          flex-direction: column;
          gap: 10px;
          width: 296px;
          padding: 13px 14px;
          border-radius: 22px;
          background: var(--md-surface);
          color: var(--md-on-surface);
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.34);
          font: 500 12px/1.35 var(--da-font);
          pointer-events: auto;
          transform-origin: bottom right;
          animation: da-pop-in 0.36s var(--spring-fast);
        }
        .da-progress.show { display: flex; }
        .da-prog-head { display: flex; align-items: center; gap: 10px; }
        .da-prog-ico {
          width: 32px;
          height: 32px;
          border-radius: 12px;
          background: var(--md-primary-container);
          color: var(--md-on-primary-container);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          transition: background 0.2s ease, color 0.2s ease, border-radius 0.32s var(--spring-fast);
        }
        .da-progress.is-done .da-prog-ico {
          background: var(--md-primary);
          color: var(--md-on-primary);
          border-radius: 16px;
        }
        .da-progress.is-error .da-prog-ico {
          background: var(--md-tertiary-container);
          color: var(--md-on-tertiary-container);
        }
        .da-prog-ico .da-ms { width: 18px; height: 18px; display: none; }
        .da-progress.is-active .da-prog-ico .p-ico-dl { display: block; }
        .da-progress.is-done   .da-prog-ico .p-ico-ok { display: block; }
        .da-progress.is-error  .da-prog-ico .p-ico-err { display: block; }
        .da-prog-copy { flex: 1; min-width: 0; }
        .da-prog-title {
          font-weight: 700;
          font-size: 12.5px;
          color: var(--md-on-surface);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .da-prog-sub {
          font-size: 11.5px;
          color: var(--md-on-surface-var);
          font-variant-numeric: tabular-nums;
          margin-top: 2px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .da-prog-close {
          background: none;
          border: none;
          width: 26px;
          height: 26px;
          border-radius: 99px;
          color: var(--md-on-surface-var);
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          transition: background 0.16s ease, color 0.16s ease;
        }
        .da-prog-close:hover { background: var(--md-surface-hi); color: var(--md-on-surface); }
        .da-prog-track {
          position: relative;
          width: 100%;
          height: 6px;
          border-radius: 999px;
          background: var(--md-secondary-container);
          overflow: hidden;
        }
        .da-progress.is-done .da-prog-track,
        .da-progress.is-error .da-prog-track { display: none; }
        .da-prog-fill {
          position: absolute;
          top: 0;
          left: 0;
          height: 100%;
          width: 0%;
          border-radius: 999px;
          background: var(--md-primary);
          transition: width 0.22s ease;
        }
        .da-prog-track.indeterminate .da-prog-fill {
          width: 38%;
          transition: none;
          animation: da-indet 1.25s cubic-bezier(0.4, 0, 0.2, 1) infinite;
        }
        @keyframes da-indet {
          0%   { transform: translateX(-110%); }
          100% { transform: translateX(300%); }
        }

        /* M3 Expressive Tonal Snackbar Toast */
        .da-toast {
          position: fixed;
          bottom: 20px;
          right: 20px;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 10px 16px;
          border-radius: 16px;
          background: var(--md-surface);
          color: var(--md-on-surface);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
          font: 600 12.5px/1.3 var(--da-font);
          pointer-events: none;
          opacity: 0;
          transform: translateY(10px) scale(0.94);
          transition: opacity 0.2s var(--spring-effects), transform 0.34s var(--spring-fast);
        }
        .da-toast.show { opacity: 1; transform: translateY(0) scale(1); }

        /* M3 Expressive Policy-Block Recovery Sheet */
        .da-recovery {
          position: fixed;
          bottom: 20px;
          right: 20px;
          display: none;
          flex-direction: column;
          gap: 10px;
          width: 296px;
          padding: 14px 16px;
          border-radius: 22px;
          background: var(--md-surface);
          color: var(--md-on-surface);
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.32);
          font: 500 12px/1.4 var(--da-font);
          pointer-events: auto;
          transform-origin: bottom right;
          animation: da-pop-in 0.38s var(--spring-fast);
        }
        .da-recovery.show { display: flex; }
        @keyframes da-pop-in {
          from { opacity: 0; transform: translateY(12px) scale(0.9); }
          to   { opacity: 1; transform: translateY(0) scale(1); }
        }
        .da-rec-head { display: flex; align-items: flex-start; gap: 10px; }
        .da-rec-icon {
          width: 32px;
          height: 32px;
          border-radius: 12px;
          background: var(--md-tertiary-container);
          color: var(--md-on-tertiary-container);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .da-rec-copy { flex: 1; min-width: 0; }
        .da-rec-title {
          font-weight: 700;
          font-size: 13px;
          color: var(--md-on-surface);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .da-rec-sub {
          font-size: 11.5px;
          color: var(--md-on-surface-var);
          margin-top: 2px;
        }
        .da-rec-close {
          background: none;
          border: none;
          width: 24px;
          height: 24px;
          border-radius: 99px;
          color: var(--md-on-surface-var);
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          transition: background 0.16s ease;
        }
        .da-rec-close:hover { background: var(--md-surface-hi); }
        .da-rec-actions { display: flex; gap: 6px; }
        .da-btn {
          flex: 1;
          height: 34px;
          padding: 0 12px;
          border-radius: 999px;
          border: none;
          font: 600 12px/1 var(--da-font);
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          transition: border-radius 0.28s var(--spring-fast), transform 0.25s var(--spring-fast), opacity 0.15s ease;
        }
        .da-btn:active { border-radius: 10px; transform: scale(0.96); }
        .da-btn-primary { background: var(--md-primary); color: var(--md-on-primary); }
        .da-btn-secondary { background: var(--md-surface-hi); color: var(--md-on-surface); }
      </style>
      <div class="da-root" data-palette="${settings.palette || 'fig'}">
        <div class="da-split-wrap">
          <div class="da-seg-drag" draggable="true" title="Hold briefly (250 ms), then drag onto your PC">
            <svg class="da-ms" viewBox="0 -960 960 960" aria-hidden="true">
              <path d="M360-160q-33 0-56.5-23.5T280-240q0-33 23.5-56.5T360-320q33 0 56.5 23.5T440-240q0 33-23.5 56.5T360-160Zm240 0q-33 0-56.5-23.5T520-240q0-33 23.5-56.5T600-320q33 0 56.5 23.5T680-240q0 33-23.5 56.5T600-160ZM360-400q-33 0-56.5-23.5T280-480q0-33 23.5-56.5T360-560q33 0 56.5 23.5T440-480q0 33-23.5 56.5T360-400Zm240 0q-33 0-56.5-23.5T520-480q0-33 23.5-56.5T600-560q33 0 56.5 23.5T680-480q0 33-23.5 56.5T600-400ZM360-640q-33 0-56.5-23.5T280-720q0-33 23.5-56.5T360-800q33 0 56.5 23.5T440-720q0 33-23.5 56.5T360-640Zm240 0q-33 0-56.5-23.5T520-720q0-33 23.5-56.5T600-800q33 0 56.5 23.5T680-720q0 33-23.5 56.5T600-640Z"/>
            </svg>
            <span class="da-label">IMG</span>
          </div>
          <button class="da-seg-save" type="button" draggable="false" title="Quick save">
            <svg class="da-ms" viewBox="0 -960 960 960" aria-hidden="true">
              <path d="M480-320 280-520l56-58 104 104v-326h80v326l104-104 56 58-200 200ZM240-160q-33 0-56.5-23.5T160-240v-120h80v120h480v-120h80v120q0 33-23.5 56.5T720-160H240Z"/>
            </svg>
          </button>
        </div>

        <div class="da-progress is-active">
          <div class="da-prog-head">
            <div class="da-prog-ico">
              <svg class="da-ms p-ico-dl" viewBox="0 -960 960 960" aria-hidden="true"><path d="M480-320 280-520l56-58 104 104v-326h80v326l104-104 56 58-200 200ZM240-160q-33 0-56.5-23.5T160-240v-120h80v120h480v-120h80v120q0 33-23.5 56.5T720-160H240Z"/></svg>
              <svg class="da-ms p-ico-ok" viewBox="0 -960 960 960" aria-hidden="true"><path d="M382-240 154-468l57-57 171 171 367-367 57 57-424 424Z"/></svg>
              <svg class="da-ms p-ico-err" viewBox="0 -960 960 960" aria-hidden="true"><path d="M480-280q17 0 28.5-11.5T520-320q0-17-11.5-28.5T480-360q-17 0-28.5 11.5T440-320q0 17 11.5 28.5T480-280Zm-40-160h80v-240h-80v240Zm40 360q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Z"/></svg>
            </div>
            <div class="da-prog-copy">
              <div class="da-prog-title">Downloading…</div>
              <div class="da-prog-sub">Working…</div>
            </div>
            <button class="da-prog-close" type="button" title="Dismiss">
              <svg class="da-ms" viewBox="0 -960 960 960"><path d="m256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z"/></svg>
            </button>
          </div>
          <div class="da-prog-track indeterminate">
            <div class="da-prog-fill"></div>
          </div>
        </div>

        <div class="da-toast"></div>

        <div class="da-recovery">
          <div class="da-rec-head">
            <div class="da-rec-icon">
              <svg class="da-ms" style="width:18px;height:18px" viewBox="0 -960 960 960" aria-hidden="true">
                <path d="M480-80q-139-35-229.5-159.5T160-516v-244l320-120 320 120v244q0 152-90.5 276.5T480-80Zm0-84q104-33 172-132t68-220v-189l-240-90-240 90v189q0 121 68 220t172 132Zm0-316Zm-40 120h80v-200h-80v200Zm40-260q17 0 28.5-11.5T520-660q0-17-11.5-28.5T480-700q-17 0-28.5 11.5T440-660q0 17 11.5 28.5T480-620Z"/>
              </svg>
            </div>
            <div class="da-rec-copy">
              <div class="da-rec-title">Blocked by Chrome policy</div>
              <div class="da-rec-sub">Write straight to disk instead</div>
            </div>
            <button class="da-rec-close" type="button" title="Dismiss">
              <svg class="da-ms" viewBox="0 -960 960 960"><path d="m256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z"/></svg>
            </button>
          </div>
          <div class="da-rec-actions">
            <button class="da-btn da-btn-primary" type="button">Save directly</button>
            <button class="da-btn da-btn-secondary" type="button">Open tab</button>
          </div>
        </div>
      </div>
    `;

    uiRoot = uiShadow.querySelector('.da-root');
    splitPillEl = uiShadow.querySelector('.da-split-wrap');
    pillDragBtn = uiShadow.querySelector('.da-seg-drag');
    pillLabelEl = uiShadow.querySelector('.da-label');
    pillSaveBtn = uiShadow.querySelector('.da-seg-save');
    progEl = uiShadow.querySelector('.da-progress');
    progTitleEl = uiShadow.querySelector('.da-prog-title');
    progSubEl = uiShadow.querySelector('.da-prog-sub');
    progTrackEl = uiShadow.querySelector('.da-prog-track');
    progFillEl = uiShadow.querySelector('.da-prog-fill');
    progCloseBtn = uiShadow.querySelector('.da-prog-close');
    toastEl = uiShadow.querySelector('.da-toast');
    recoveryEl = uiShadow.querySelector('.da-recovery');
    recoveryTitleEl = uiShadow.querySelector('.da-rec-title');
    recoverySaveBtn = uiShadow.querySelector('.da-btn-primary');
    recoveryAltBtn = uiShadow.querySelector('.da-btn-secondary');
    recoveryCloseBtn = uiShadow.querySelector('.da-rec-close');

    splitPillEl.addEventListener('pointerenter', () => {
      badgeHovering = true;
      clearTimeout(badgeHideTimer);
    });
    splitPillEl.addEventListener('pointerleave', () => {
      badgeHovering = false;
      scheduleHideBadge();
    });

    progEl.addEventListener('pointerenter', () => {
      progHovering = true;
      clearTimeout(progHideTimer);
    });
    progEl.addEventListener('pointerleave', () => {
      progHovering = false;
      if (progEl && !progEl.classList.contains('is-active')) {
        progHideTimer = setTimeout(hideProgressCard, 3500);
      }
    });
    progCloseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof progCancelFn === 'function') {
        const fn = progCancelFn;
        progCancelFn = null;
        fn();
      } else {
        hideProgressCard();
      }
    });

    pillDragBtn.addEventListener('dragstart', (e) => {
      if (!badgeBoundState || !badgeBoundState.resolved) return;
      applyDragTransfer(e, badgeBoundState.resolved, badgeBoundState.mediaEl);
    });

    pillSaveBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!badgeBoundState || !badgeBoundState.resolved) return;
      const item = badgeBoundState.resolved;
      if (!item.ready) {
        showToast('Resolving HD media…');
        return;
      }
      if (e.shiftKey || shouldDirectBypass()) {
        saveDirectlyViaFilePicker(item);
      } else {
        saveViaAnchorOrBackground(item);
      }
    });

    recoverySaveBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const item = recoveryItem;
      hideRecovery();
      if (item) saveDirectlyViaFilePicker(item);
    });

    recoveryAltBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const item = recoveryItem;
      hideRecovery();
      if (item && item.url) window.open(item.url, '_blank', 'noopener');
    });

    recoveryCloseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideRecovery();
    });

    document.body.appendChild(uiHost);
  }

  function updateBadge(mediaEl, resolved) {
    if (!settings.showBadge || !isActiveOnThisSite() || !mediaEl || !resolved) {
      hideBadge();
      return;
    }
    ensureUI();
    if (!splitPillEl) return;

    const r = mediaEl.getBoundingClientRect();
    const minH = resolved.isAudio ? 24 : 56;
    if (r.width < 56 || r.height < minH || r.bottom < 0 || r.top > window.innerHeight) {
      hideBadge();
      return;
    }

    clearTimeout(badgeHideTimer);
    const wasVisible = splitPillEl.classList.contains('visible');
    const changedEl = !badgeBoundState || badgeBoundState.mediaEl !== mediaEl;
    badgeBoundState = { mediaEl, resolved };

    const left = Math.max(8, Math.min(window.innerWidth - 130, Math.round(r.left + 12)));
    const top = Math.max(
      8,
      Math.min(window.innerHeight - 42, Math.round(resolved.isAudio && r.height < 48 ? r.top - 34 : r.top + 12))
    );

    refreshActivePillLabel();

    splitPillEl.style.left = `${left}px`;
    splitPillEl.style.top = `${top}px`;

    if (!wasVisible) {
      void splitPillEl.offsetWidth;
      splitPillEl.classList.add('visible');
    } else if (changedEl) {
      splitPillEl.classList.remove('visible');
      void splitPillEl.offsetWidth;
      splitPillEl.classList.add('visible');
    }
  }

  function hideBadge() {
    if (!splitPillEl) return;
    splitPillEl.classList.remove('visible');
    badgeBoundState = null;
  }

  function scheduleHideBadge() {
    clearTimeout(badgeHideTimer);
    badgeHideTimer = setTimeout(() => {
      if (!badgeHovering) hideBadge();
    }, 200);
  }

  function showProgressCard({ mode = 'active', title = '', subtitle = '', percent = -1, onCancel, autoHideMs = 0 }) {
    ensureUI();
    if (!progEl) return;
    hideRecovery();
    if (toastEl) toastEl.classList.remove('show');
    clearTimeout(progHideTimer);

    progEl.classList.remove('is-active', 'is-done', 'is-error');
    progEl.classList.add(mode === 'done' ? 'is-done' : mode === 'error' ? 'is-error' : 'is-active');
    progEl.classList.add('show');

    if (title) progTitleEl.textContent = title;
    if (subtitle !== undefined) progSubEl.textContent = subtitle;

    if (mode === 'active') {
      if (typeof onCancel === 'function') progCancelFn = onCancel;
      if (typeof percent === 'number' && percent >= 0) {
        progTrackEl.classList.remove('indeterminate');
        progFillEl.style.width = `${Math.max(2, Math.min(100, percent))}%`;
      } else {
        progTrackEl.classList.add('indeterminate');
        progFillEl.style.width = '';
      }
    } else {
      progCancelFn = null;
      if (autoHideMs > 0 && !progHovering) {
        progHideTimer = setTimeout(hideProgressCard, autoHideMs);
      }
    }
  }

  function hideProgressCard() {
    clearTimeout(progHideTimer);
    progCancelFn = null;
    if (progEl) progEl.classList.remove('show');
  }

  function showToast(msg) {
    ensureUI();
    if (!toastEl) return;
    hideRecovery();
    hideProgressCard();
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.remove('show');
    }, 3000);
  }

  function showPolicyRecoveryToast(item) {
    ensureUI();
    if (!recoveryEl) return;
    recoveryItem = item;
    hideProgressCard();
    if (toastEl) toastEl.classList.remove('show');
    const shortName = item.filename && item.filename.length > 26
      ? item.filename.slice(0, 23) + '…'
      : item.filename || 'file';
    recoveryTitleEl.textContent = `Policy blocked ${shortName}`;
    recoveryEl.classList.add('show');
    clearTimeout(recoveryTimer);
    recoveryTimer = setTimeout(hideRecovery, 16000);
  }

  function hideRecovery() {
    clearTimeout(recoveryTimer);
    if (recoveryEl) recoveryEl.classList.remove('show');
    recoveryItem = null;
  }

  // ---------------- M3 Expressive Tonal Drag Ghost & DownloadURL Engine ----------------
  function createDragGhost(resolved) {
    if (!document.body) return null;
    const theme = GHOST_THEMES[settings.palette] || GHOST_THEMES.fig;
    const ghost = document.createElement('div');
    ghost.style.cssText = [
      'position:fixed',
      'top:-1000px',
      'left:-1000px',
      'z-index:-1',
      'display:inline-flex',
      'align-items:center',
      'gap:8px',
      'padding:6px 12px 6px 8px',
      'border-radius:16px',
      `background:${theme.bg}`,
      `color:${theme.fg}`,
      'box-shadow:0 8px 24px rgba(0,0,0,0.34)',
      'font:600 12px/1.2 "Segoe UI Variable",-apple-system,BlinkMacSystemFont,sans-serif',
      'max-width:260px',
      'pointer-events:none'
    ].join(';');

    const tag = document.createElement('span');
    tag.textContent = resolved.label || (resolved.isVideo ? 'MP4' : resolved.isAudio ? 'MP3' : 'IMG');
    tag.style.cssText = [
      'padding:4px 8px',
      'border-radius:10px',
      'font-size:10px',
      'font-weight:700',
      'letter-spacing:0.05em',
      `background:${theme.chipBg}`,
      `color:${theme.chipFg}`,
      'flex-shrink:0'
    ].join(';');

    const nameSpan = document.createElement('span');
    const shortName =
      resolved.filename.length > 24
        ? resolved.filename.slice(0, 21) + '…'
        : resolved.filename;
    nameSpan.textContent = shortName;
    nameSpan.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

    ghost.appendChild(tag);
    ghost.appendChild(nameSpan);
    document.body.appendChild(ghost);
    return ghost;
  }

  function allowDeliberateDrag(e, mediaEl) {
    const press = dragPress;
    dragPress = null;
    if (
      isActiveOnThisSite() &&
      press && press.mediaEl === mediaEl &&
      performance.now() - press.startedAt >= DRAG_HOLD_MS
    ) {
      return true;
    }

    // Cancel the native drag too, so the browser cannot fall back to dragging
    // the original image/URL. DownloadURL must be supplied during dragstart;
    // waiting until later in an OS drag cannot safely add the file payload.
    e.preventDefault();
    e.stopImmediatePropagation();
    try { e.dataTransfer.clearData(); } catch (_) {}
    if (isActiveOnThisSite()) showToast('Hold briefly, then drag to save');
    return false;
  }

  function applyDragTransfer(e, resolved, mediaEl) {
    if (!e || !e.dataTransfer || !resolved || !resolved.ready || !resolved.url) {
      return false;
    }
    if (!allowDeliberateDrag(e, mediaEl)) return false;

    const wantConvert = isImageCandidateForConvert(resolved);
    const cachedEntry = (shouldPrebuffer() || wantConvert) ? getCachedBlob(resolved.url) : null;
    const activePayload = getActiveBlobPayload(cachedEntry);
    const usingLocalBlob = Boolean(activePayload && activePayload.blobUrl);

    if (
      shouldPrebuffer() &&
      !usingLocalBlob &&
      (resolved.isVideo || resolved.isAudio) &&
      resolved.url.startsWith('http') &&
      !blobTooLarge.has(resolved.url)
    ) {
      e.preventDefault();
      notifyWhenReady.set(resolved.url, resolved.filename);
      ensureBlobBuffered(resolved.url, resolved.mime);
      const pct = blobProgress.get(resolved.url);
      showProgressCard({
        mode: 'active',
        title: resolved.filename,
        subtitle: pct && pct > 0 ? `Buffering for drag… ${pct}%` : 'Buffering for drag…',
        percent: pct && pct > 0 ? pct : -1,
        onCancel: () => {
          cancelBlobBuffer(resolved.url);
          showProgressCard({
            mode: 'error',
            title: resolved.filename,
            subtitle: 'Buffering cancelled',
            percent: -1,
            autoHideMs: 2200
          });
        }
      });
      return false;
    }

    const dragUrl = usingLocalBlob ? activePayload.blobUrl : resolved.url;
    const safeUrl = dragUrl.replace(/ /g, '%20');

    let mime = resolved.mime;
    let ext = resolved.ext;
    let ghostLabel = resolved.label;
    if (activePayload && activePayload.mime && MIME_TO_EXT[activePayload.mime]) {
      mime = activePayload.mime;
      ext = MIME_TO_EXT[activePayload.mime];
      if (activePayload.converted) ghostLabel = 'PNG';
    }

    const safeName = sanitizeFilename(resolved.filename, ext);
    const downloadUrlPayload = `${mime}:${safeName}:${safeUrl}`;

    try {
      chrome.runtime.sendMessage({
        type: 'REGISTER_DRAG_INTENT',
        filename: safeName,
        url: resolved.url,
        dragUrl: safeUrl,
        mime,
        ext
      });
    } catch (_) {}

    if ((shouldPrebuffer() || wantConvert) && !usingLocalBlob && resolved.url.startsWith('http') && !blobTooLarge.has(resolved.url)) {
      ensureBlobBuffered(resolved.url, mime);
    }

    try { e.dataTransfer.clearData(); } catch (_) {}
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', downloadUrlPayload);
    e.dataTransfer.setData('text/uri-list', resolved.url);
    e.dataTransfer.setData('text/plain', resolved.url);

    try {
      const ghost = createDragGhost({ ...resolved, label: ghostLabel, filename: safeName });
      if (ghost) {
        e.dataTransfer.setDragImage(ghost, 22, 18);
        setTimeout(() => { try { ghost.remove(); } catch (_) {} }, 80);
      }
    } catch (_) {}

    e.stopImmediatePropagation();
    return true;
  }

  // ---------------- Pointer & Drag Event Listeners ----------------
  let lastMoveTs = 0;

  window.addEventListener(
    'pointermove',
    (e) => {
      if (!isActiveOnThisSite()) return;
      if (e.buttons !== 0) return;
      const now = performance.now();
      if (now - lastMoveTs < 45) return;
      lastMoveTs = now;

      if (e.target === uiHost) return;
      const candidate = detectMediaAtPoint(e.clientX, e.clientY);
      if (candidate) {
        armCandidate(candidate);
      } else if (!badgeHovering) {
        disarmCurrent();
        scheduleHideBadge();
      }
    },
    { capture: true, passive: true }
  );

  window.addEventListener(
    'pointerdown',
    (e) => {
      dragPress = null;
      if (!isActiveOnThisSite()) return;
      if (e.button !== 0 || e.isPrimary === false) return;
      if (e.target === uiHost) {
        if (e.composedPath().includes(pillDragBtn) && badgeBoundState) {
          dragPress = { mediaEl: badgeBoundState.mediaEl, startedAt: performance.now(), pointerId: e.pointerId };
        }
        return;
      }
      const candidate = detectMediaAtPoint(e.clientX, e.clientY);
      if (candidate) {
        armCandidate(candidate);
        dragPress = { mediaEl: candidate.mediaEl, startedAt: performance.now(), pointerId: e.pointerId };
      }
    },
    { capture: true, passive: true }
  );

  const clearDragPress = (e) => {
    if (dragPress && dragPress.pointerId === e.pointerId) dragPress = null;
  };
  window.addEventListener('pointerup', clearDragPress, true);
  window.addEventListener('pointercancel', clearDragPress, true);
  window.addEventListener('blur', (e) => {
    if (e.target === window) dragPress = null;
  }, true);

  window.addEventListener(
    'scroll',
    () => {
      if (!badgeHovering) hideBadge();
    },
    { capture: true, passive: true }
  );

  window.addEventListener(
    'dragstart',
    (e) => {
      if (!isActiveOnThisSite()) return;
      if (e.target === uiHost) return;

      try {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
          const anchor = sel.anchorNode;
          if (anchor && anchor.nodeType === 3) {
            return;
          }
        }
      } catch (_) {}

      let candidate = null;
      let resolved = null;

      if (
        armedState &&
        (e.target === armedState.hitEl ||
          e.target === armedState.mediaEl ||
          armedState.hitEl.contains(e.target) ||
          (e.target && e.target.contains && e.target.contains(armedState.hitEl)))
      ) {
        candidate = armedState.candidate;
        resolved = resolveCandidateSync(candidate) || armedState.resolved;
      }

      if (!candidate && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
        candidate = detectMediaAtPoint(e.clientX, e.clientY);
        if (candidate) {
          resolved = resolveCandidateSync(candidate);
        }
      }

      if (!candidate || !resolved) return;

      if (resolved.ready) {
        applyDragTransfer(e, resolved, candidate.mediaEl);
      } else if (resolved.pending) {
        if (!allowDeliberateDrag(e, candidate.mediaEl)) return;
        e.preventDefault();
        enrichCandidateAsync(candidate, resolved);
        showToast('Resolving HD media… drag again in a second');
      }
    },
    true
  );

  window.addEventListener(
    'dragend',
    () => {
      dragPress = null;
      disarmCurrent();
    },
    true
  );
})();

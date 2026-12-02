// DragAnything v3.7.0 - Background Service Worker (MV3)
'use strict';

const DEFAULT_SETTINGS = {
  enabled: true,
  transferMode: 'blob',     // global default ('blob' | 'direct' | 'bypass')
  siteTransferModes: {},    // hostname -> 'blob' | 'direct' | 'bypass'
  upgradeHD: true,
  showBadge: true,
  extraMedia: true,
  convertWebp: true,
  maxBufferMB: 60,
  palette: 'fig',           // 'fig' | 'sage' | 'clay' | 'tide'
  disabledHosts: []
};

const STREAM_CHUNK_BYTES = 2 * 1024 * 1024;
let maxPrebufferBytes = DEFAULT_SETTINGS.maxBufferMB * 1024 * 1024;

// Passive per-tab direct video & audio URL ring buffers
const tabVideoMap = new Map();
const tabAudioMap = new Map();
const MAX_MEDIA_PER_TAB = 25;

// LRU cache for HEAD probes
const headCache = new Map();
const MAX_HEAD_CACHE = 400;

// Recent drag/save intents for FILE_BLOCKED policy recovery
const recentIntents = [];
const MAX_INTENTS = 40;
const notifiedDownloadIds = new Set();

// Smart Download Panel / Bubble suppression (Chrome & Brave) during DragAnything transfers
const suppressedDownloadIds = new Set();
let downloadUiSuppressed = false;
let downloadUiRestoreTimer = null;

function setDownloadUiEnabled(enabled, cb) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (typeof cb === 'function') cb();
  };

  if (chrome.downloads && typeof chrome.downloads.setUiOptions === 'function') {
    try {
      chrome.downloads.setUiOptions({ enabled: Boolean(enabled) }, () => {
        void chrome.runtime.lastError;
        finish();
      });
      return;
    } catch (_) {}
  } else if (chrome.downloads && typeof chrome.downloads.setShelfEnabled === 'function') {
    try {
      chrome.downloads.setShelfEnabled(Boolean(enabled));
    } catch (_) {}
  }
  finish();
}

function scheduleDownloadUiRestore(delayMs = 2500) {
  clearTimeout(downloadUiRestoreTimer);
  downloadUiRestoreTimer = setTimeout(() => {
    downloadUiRestoreTimer = null;
    if (suppressedDownloadIds.size > 0) return;
    if (downloadUiSuppressed) {
      downloadUiSuppressed = false;
      setDownloadUiEnabled(true);
    }
  }, delayMs);
}

function suppressDownloadUiForTransfer(cb) {
  clearTimeout(downloadUiRestoreTimer);
  // Safety auto-restore if user cancels the drag without dropping
  downloadUiRestoreTimer = setTimeout(() => {
    downloadUiRestoreTimer = null;
    if (suppressedDownloadIds.size === 0 && downloadUiSuppressed) {
      downloadUiSuppressed = false;
      setDownloadUiEnabled(true);
    }
  }, 15000);

  if (downloadUiSuppressed) {
    if (typeof cb === 'function') cb();
    return;
  }
  downloadUiSuppressed = true;
  setDownloadUiEnabled(false, cb);
}

chrome.runtime.onStartup.addListener(() => {
  suppressedDownloadIds.clear();
  downloadUiSuppressed = false;
  setDownloadUiEnabled(true);
});

function syncBufferCap(mb) {
  const clamped = Math.max(10, Math.min(150, Number(mb) || 60));
  maxPrebufferBytes = clamped * 1024 * 1024;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(null, (existing) => {
    const merged = { ...DEFAULT_SETTINGS, ...existing };
    if (!existing.transferMode) {
      if (existing.directSaveBypass) merged.transferMode = 'bypass';
      else if (existing.prebufferBlob === false) merged.transferMode = 'direct';
      else merged.transferMode = 'blob';
    }
    if (typeof existing.extraMedia !== 'boolean' && (existing.enableCanvas === false || existing.enableBgImages === false)) {
      merged.extraMedia = Boolean(existing.enableCanvas && existing.enableBgImages);
    }
    syncBufferCap(merged.maxBufferMB);
    chrome.storage.sync.set(merged);
  });
});

chrome.storage.sync.get({ maxBufferMB: DEFAULT_SETTINGS.maxBufferMB }, (items) => {
  syncBufferCap(items.maxBufferMB);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.maxBufferMB) {
    syncBufferCap(changes.maxBufferMB.newValue);
  }
});

// ---------------- Passive Direct Video & Audio WebRequest Observer ----------------
function isSegmentedOrStreamUrl(url) {
  const lower = url.toLowerCase();
  return (
    lower.includes('bytestart=') ||
    lower.includes('byteend=') ||
    lower.includes('.m4s') ||
    lower.includes('.ts?') ||
    lower.endsWith('.ts') ||
    lower.includes('.m3u8') ||
    lower.includes('.mpd') ||
    lower.includes('init.mp4') ||
    lower.includes('/videoplayback?') ||
    lower.includes('seg-') ||
    lower.includes('chunk-')
  );
}

function getHeaderValue(headers, name) {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const h of headers) {
    if (h.name && h.name.toLowerCase() === target) {
      return h.value || '';
    }
  }
  return '';
}

function recordTabMedia(map, tabId, url, mime) {
  if (tabId < 0 || !url || !url.startsWith('http')) return;
  let list = map.get(tabId);
  if (!list) {
    list = [];
    map.set(tabId, list);
  }
  const existingIdx = list.findIndex((item) => item.url === url);
  if (existingIdx !== -1) list.splice(existingIdx, 1);
  list.unshift({ url, mime, ts: Date.now() });
  if (list.length > MAX_MEDIA_PER_TAB) list.length = MAX_MEDIA_PER_TAB;
}

const VIDEO_MIMES = new Set([
  'video/mp4', 'video/webm', 'video/quicktime',
  'video/x-m4v', 'video/ogg', 'video/x-matroska'
]);

const AUDIO_MIMES = new Set([
  'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave',
  'audio/ogg', 'audio/flac', 'audio/x-flac', 'audio/mp4', 'audio/x-m4a',
  'audio/m4a', 'audio/aac', 'audio/aacp', 'audio/webm', 'audio/opus',
  'audio/aiff', 'audio/x-aiff', 'audio/midi', 'audio/x-midi'
]);

function inferAudioMimeFromUrl(url) {
  const m = url.toLowerCase().match(/\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|weba|aiff|aif|mid|midi)(\?|$)/i);
  if (!m) return 'audio/mpeg';
  const map = {
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
    flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/opus',
    weba: 'audio/webm', aiff: 'audio/aiff', aif: 'audio/aiff', mid: 'audio/midi', midi: 'audio/midi'
  };
  return map[m[1]] || 'audio/mpeg';
}

function parseTotalSizeFromHeaders(headers, statusCode) {
  const cr = getHeaderValue(headers, 'content-range');
  if (statusCode === 206 && cr) {
    const m = cr.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
    if (m && m[3] !== '*') {
      const total = parseInt(m[3], 10);
      if (!Number.isNaN(total)) return total;
    }
  }
  const cl = parseInt(getHeaderValue(headers, 'content-length') || '', 10);
  return Number.isNaN(cl) ? -1 : cl;
}

chrome.webRequest.onResponseStarted.addListener(
  (details) => {
    if (details.tabId < 0) return;
    if (details.statusCode !== 200 && details.statusCode !== 206) return;

    const url = details.url || '';
    if (!url.startsWith('http') || isSegmentedOrStreamUrl(url)) return;

    const contentType = getHeaderValue(details.responseHeaders, 'content-type')
      .split(';')[0]
      .trim()
      .toLowerCase();

    const totalSize = parseTotalSizeFromHeaders(details.responseHeaders, details.statusCode);

    const isAudioMime = AUDIO_MIMES.has(contentType);
    const looksLikeAudioUrl = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|weba|aiff|aif|mid|midi)(\?|$)/i.test(url);
    if ((isAudioMime || looksLikeAudioUrl) && !VIDEO_MIMES.has(contentType)) {
      if (totalSize > 0 && totalSize < 12000) return;
      const mime = isAudioMime ? contentType : inferAudioMimeFromUrl(url);
      recordTabMedia(tabAudioMap, details.tabId, url, mime);
      return;
    }

    const isVideoMime = VIDEO_MIMES.has(contentType);
    const looksLikeVideoUrl = /\.(mp4|webm|mov|m4v|ogv|mkv)(\?|$)/i.test(url);
    if (!isVideoMime && !looksLikeVideoUrl) return;
    if (url.toLowerCase().includes('mime=audio')) return;
    if (totalSize > 0 && totalSize < 30000) return;

    const mime = isVideoMime
      ? contentType
      : url.toLowerCase().includes('.webm')
        ? 'video/webm'
        : url.toLowerCase().includes('.mov')
          ? 'video/quicktime'
          : url.toLowerCase().includes('.mkv')
            ? 'video/x-matroska'
            : 'video/mp4';

    recordTabMedia(tabVideoMap, details.tabId, url, mime);
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);

chrome.tabs.onRemoved.addListener((tabId) => {
  tabVideoMap.delete(tabId);
  tabAudioMap.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabVideoMap.delete(tabId);
    tabAudioMap.delete(tabId);
  }
});

// ---------------- Chrome Policy Block Detection (FILE_BLOCKED) ----------------
function recordIntent(tabId, intent) {
  if (!intent || (!intent.filename && !intent.url)) return;
  const now = Date.now();
  recentIntents.unshift({
    tabId,
    filename: String(intent.filename || ''),
    dragUrl: String(intent.dragUrl || intent.url || ''),
    remoteUrl: String(intent.url || ''),
    mime: String(intent.mime || ''),
    ext: String(intent.ext || ''),
    ts: now
  });
  while (
    recentIntents.length > MAX_INTENTS ||
    (recentIntents.length && now - recentIntents[recentIntents.length - 1].ts > 90000)
  ) {
    recentIntents.pop();
  }
}

function findMatchingIntent(downloadItem) {
  if (!downloadItem) return null;
  const now = Date.now();
  const dlName = (downloadItem.filename || '').split(/[\\/]/).pop() || '';
  const dlUrl = downloadItem.url || '';
  const dlFinal = downloadItem.finalUrl || '';

  for (const intent of recentIntents) {
    if (now - intent.ts > 60000) continue;
    if (
      (dlUrl && (dlUrl === intent.dragUrl || dlUrl === intent.remoteUrl)) ||
      (dlFinal && (dlFinal === intent.dragUrl || dlFinal === intent.remoteUrl))
    ) {
      return intent;
    }
  }

  if (dlName && !dlName.toLowerCase().startsWith('unconfirmed')) {
    const cleanDl = dlName.replace(/\.crdownload$/i, '');
    for (const intent of recentIntents) {
      if (now - intent.ts > 60000) continue;
      if (!intent.filename) continue;
      const stem = intent.filename.replace(/\.[^.]+$/, '');
      if (cleanDl === intent.filename || (stem.length >= 4 && cleanDl.includes(stem))) {
        return intent;
      }
    }
  }

  for (const intent of recentIntents) {
    if (now - intent.ts <= 20000 && intent.tabId >= 0) {
      return intent;
    }
  }

  return null;
}

const BLOCK_ERRORS = new Set([
  'FILE_BLOCKED',
  'FILE_SECURITY_CHECK_FAILED',
  'FILE_ACCESS_DENIED',
  'FILE_VIRUS_INFECTED'
]);

function handlePotentialPolicyBlock(downloadItem, errCode) {
  if (!downloadItem || !BLOCK_ERRORS.has(errCode)) return;
  if (notifiedDownloadIds.has(downloadItem.id)) return;
  notifiedDownloadIds.add(downloadItem.id);
  if (notifiedDownloadIds.size > 100) {
    notifiedDownloadIds.delete(notifiedDownloadIds.values().next().value);
  }

  const intent = findMatchingIntent(downloadItem);
  if (!intent || intent.tabId < 0) return;

  chrome.tabs.sendMessage(
    intent.tabId,
    {
      type: 'DOWNLOAD_BLOCKED_BY_POLICY',
      error: errCode,
      filename: intent.filename,
      url: intent.remoteUrl || intent.dragUrl,
      mime: intent.mime,
      ext: intent.ext
    },
    () => {
      void chrome.runtime.lastError;
    }
  );
}

chrome.downloads.onCreated.addListener((item) => {
  if (!item) return;

  const matchedIntent = findMatchingIntent(item);
  if (matchedIntent || downloadUiSuppressed) {
    if (item.state === 'complete' || item.state === 'interrupted') {
      if (suppressedDownloadIds.size === 0) scheduleDownloadUiRestore(2500);
    } else if (typeof item.id === 'number') {
      suppressedDownloadIds.add(item.id);
      if (!downloadUiSuppressed) {
        downloadUiSuppressed = true;
        setDownloadUiEnabled(false);
      }
      clearTimeout(downloadUiRestoreTimer);
      // Max safety guard in case a very large download stalls
      downloadUiRestoreTimer = setTimeout(() => {
        suppressedDownloadIds.clear();
        downloadUiSuppressed = false;
        setDownloadUiEnabled(true);
      }, 120000);
    }
  }

  if (item.error && BLOCK_ERRORS.has(item.error)) {
    handlePotentialPolicyBlock(item, item.error);
  }
});

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta) return;

  if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
    if (suppressedDownloadIds.has(delta.id)) {
      suppressedDownloadIds.delete(delta.id);
      if (suppressedDownloadIds.size === 0) {
        scheduleDownloadUiRestore(2500);
      }
    }
  }

  if (!delta.error || !delta.error.current) return;
  const err = delta.error.current;
  if (!BLOCK_ERRORS.has(err)) return;

  chrome.downloads.search({ id: delta.id }, (items) => {
    if (chrome.runtime.lastError || !items || !items.length) return;
    handlePotentialPolicyBlock(items[0], err);
  });
});

// ---------------- HEAD Probe ----------------
async function probeHead(url) {
  if (!url || !url.startsWith('http')) {
    return { ok: false, contentType: '', finalUrl: url };
  }
  if (headCache.has(url)) {
    return headCache.get(url);
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal
    });
    clearTimeout(timer);
    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const result = {
      ok: res.ok,
      status: res.status,
      contentType,
      finalUrl: res.url || url
    };
    if (headCache.size >= MAX_HEAD_CACHE) {
      headCache.delete(headCache.keys().next().value);
    }
    headCache.set(url, result);
    return result;
  } catch (_) {
    const result = { ok: false, contentType: '', finalUrl: url };
    if (headCache.size >= MAX_HEAD_CACHE) {
      headCache.delete(headCache.keys().next().value);
    }
    headCache.set(url, result);
    return result;
  }
}

// ---------------- CORS-Free Streaming Media Fetch over Port ----------------
function uint8ToBase64(bytes) {
  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const sub = bytes.subarray(i, Math.min(i + sliceSize, bytes.length));
    binary += String.fromCharCode.apply(null, sub);
  }
  return btoa(binary);
}

chrome.runtime.onConnect.addListener((port) => {
  if (!port || port.name !== 'da-fetch-stream') return;

  let controller = null;
  let disconnected = false;

  port.onDisconnect.addListener(() => {
    disconnected = true;
    if (controller) {
      try { controller.abort(); } catch (_) {}
    }
  });

  port.onMessage.addListener(async (msg) => {
    if (!msg || msg.type !== 'FETCH_MEDIA' || !msg.url) return;
    if (!/^https?:\/\//i.test(msg.url)) {
      if (!disconnected) port.postMessage({ type: 'ERROR', error: 'Invalid URL' });
      return;
    }

    const capBytes = msg.maxBytes
      ? Math.max(10 * 1024 * 1024, Math.min(150 * 1024 * 1024, Number(msg.maxBytes)))
      : maxPrebufferBytes;

    controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 45000);

    try {
      let res = await fetch(msg.url, {
        method: 'GET',
        redirect: 'follow',
        credentials: msg.includeCredentials ? 'include' : 'omit',
        signal: controller.signal
      });

      if (!res.ok && (res.status === 401 || res.status === 403) && !msg.includeCredentials) {
        res = await fetch(msg.url, {
          method: 'GET',
          redirect: 'follow',
          credentials: 'include',
          signal: controller.signal
        });
      }

      if (!res.ok) {
        if (!disconnected) port.postMessage({ type: 'ERROR', error: `HTTP ${res.status}` });
        return;
      }

      const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const contentLen = parseInt(res.headers.get('content-length') || '0', 10);
      if (!Number.isNaN(contentLen) && contentLen > capBytes) {
        if (!disconnected) port.postMessage({ type: 'TOO_LARGE', size: contentLen });
        return;
      }

      if (!res.body || typeof res.body.getReader !== 'function') {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > capBytes) {
          if (!disconnected) port.postMessage({ type: 'TOO_LARGE', size: buf.byteLength });
          return;
        }
        if (!disconnected) {
          port.postMessage({ type: 'META', contentType, totalSize: buf.byteLength });
          for (let offset = 0; offset < buf.byteLength && !disconnected; offset += STREAM_CHUNK_BYTES) {
            const chunk = buf.subarray(offset, Math.min(offset + STREAM_CHUNK_BYTES, buf.byteLength));
            port.postMessage({ type: 'CHUNK', b64: uint8ToBase64(chunk) });
          }
          if (!disconnected) port.postMessage({ type: 'DONE', totalSize: buf.byteLength });
        }
        return;
      }

      if (!disconnected) {
        port.postMessage({ type: 'META', contentType, totalSize: contentLen || 0 });
      }

      const reader = res.body.getReader();
      let totalReceived = 0;
      let pending = new Uint8Array(STREAM_CHUNK_BYTES);
      let pendingLen = 0;

      while (!disconnected) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.byteLength) continue;

        totalReceived += value.byteLength;
        if (totalReceived > capBytes) {
          try { reader.cancel(); } catch (_) {}
          if (!disconnected) port.postMessage({ type: 'TOO_LARGE', size: totalReceived });
          return;
        }

        let offset = 0;
        while (offset < value.byteLength && !disconnected) {
          const space = STREAM_CHUNK_BYTES - pendingLen;
          const toCopy = Math.min(space, value.byteLength - offset);
          pending.set(value.subarray(offset, offset + toCopy), pendingLen);
          pendingLen += toCopy;
          offset += toCopy;

          if (pendingLen === STREAM_CHUNK_BYTES) {
            port.postMessage({ type: 'CHUNK', b64: uint8ToBase64(pending) });
            port.postMessage({ type: 'PROGRESS', received: totalReceived, total: contentLen || 0 });
            pendingLen = 0;
          }
        }
      }

      if (!disconnected && pendingLen > 0) {
        port.postMessage({ type: 'CHUNK', b64: uint8ToBase64(pending.subarray(0, pendingLen)) });
      }
      if (!disconnected) {
        port.postMessage({ type: 'DONE', totalSize: totalReceived });
      }
    } catch (err) {
      if (!disconnected) {
        port.postMessage({ type: 'ERROR', error: String((err && err.message) || err || 'Fetch failed') });
      }
    } finally {
      clearTimeout(timeoutId);
    }
  });
});

// ---------------- Message Router ----------------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'GET_TAB_MEDIA' || message.type === 'GET_TAB_VIDEOS') {
    const tabId = sender.tab ? sender.tab.id : -1;
    sendResponse({
      videos: tabVideoMap.get(tabId) || [],
      audios: tabAudioMap.get(tabId) || []
    });
    return false;
  }

  if (message.type === 'PROBE_HEAD') {
    probeHead(message.url).then(sendResponse);
    return true;
  }

  if (message.type === 'REGISTER_DRAG_INTENT') {
    const tabId = sender.tab ? sender.tab.id : -1;
    recordIntent(tabId, message);
    suppressDownloadUiForTransfer(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'DOWNLOAD_MEDIA') {
    const { url, dragUrl, filename, mime, ext, saveAs } = message;
    if (!url) {
      sendResponse({ ok: false, error: 'Missing URL' });
      return false;
    }
    const tabId = sender.tab ? sender.tab.id : -1;
    recordIntent(tabId, { filename, url, dragUrl: dragUrl || url, mime, ext });
    suppressDownloadUiForTransfer(() => {
      chrome.downloads.download(
        {
          url,
          filename: filename || undefined,
          saveAs: Boolean(saveAs),
          conflictAction: 'uniquify'
        },
        (downloadId) => {
          if (chrome.runtime.lastError) {
            if (suppressedDownloadIds.size === 0) scheduleDownloadUiRestore(1000);
            sendResponse({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            if (typeof downloadId === 'number') suppressedDownloadIds.add(downloadId);
            sendResponse({ ok: true, downloadId });
          }
        }
      );
    });
    return true;
  }

  return false;
});

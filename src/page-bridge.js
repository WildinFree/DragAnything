// DragAnything v3.8.0 - MAIN World Media Bridge & Universal Sniffer
// Runs at document_start to passively capture HD video/image/audio URLs, real Blob objectURLs,
// JS Audio playback, and inspect React Fiber on demand.
(() => {
  'use strict';
  if (window.__DRAG_ANYTHING_BRIDGE__) return;
  window.__DRAG_ANYTHING_BRIDGE__ = true;

  const HOST = (window.location.hostname || '').toLowerCase();
  const IS_IG = /(^|\.)instagram\.com$/.test(HOST);
  const IS_THREADS = /(^|\.)threads\.(net|com)$/.test(HOST);
  const IS_META = IS_IG || IS_THREADS;
  const IS_PIN = /(^|\.)pinterest\.[a-z.]+$/.test(HOST);
  const IS_X = /(^|\.)(x|twitter)\.com$/.test(HOST);
  const IS_TIKTOK = /(^|\.)tiktok\.com$/.test(HOST);
  const IS_BSKY = /(^|\.)bsky\.app$/.test(HOST);

  const IG_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const IG_POST_RE = /\/(p|tv|reel|reels)\/([A-Za-z0-9_-]+)/;
  const IG_STORY_RE = /\/stories\/([^/]+)\/?(\d*)/;
  const IG_HIGHLIGHT_RE = /\/stories\/highlights\/(\d+)/;

  const emittedSignatures = new Set();
  const knownCodes = new Set();
  const knownPks = new Set();
  const inFlightFetches = new Set();
  const userIdCache = new Map();

  // ---------------- 1. Real Blob ObjectURL Tracker (All Sites!) ----------------
  // Distinguishes genuine downloadable Blob/File objectURLs (WhatsApp, Telegram, Discord,
  // Suno, ElevenLabs, editors) from un-downloadable MSE MediaSource blob: streams!
  try {
    const origCreateObjectURL = URL.createObjectURL;
    if (typeof origCreateObjectURL === 'function') {
      URL.createObjectURL = function (obj) {
        const url = origCreateObjectURL.apply(this, arguments);
        try {
          if (typeof url === 'string' && url.startsWith('blob:') && obj instanceof Blob) {
            const type = (obj.type || '').split(';')[0].trim().toLowerCase();
            const size = Number(obj.size) || 0;
            const isMediaType =
              type.startsWith('video/') ||
              type.startsWith('audio/') ||
              type.startsWith('image/');
            if ((isMediaType && size >= 1024) || (size >= 16384 && (!type || type === 'application/octet-stream'))) {
              window.dispatchEvent(
                new CustomEvent('draganything:blob', {
                  detail: { blobUrl: url, mime: type, size }
                })
              );
            }
          }
        } catch (_) {}
        return url;
      };
    }
  } catch (_) {}

  // ---------------- 2. JS Audio & Detached Media Sniffer (All Sites!) ----------------
  function emitActiveAudio(src) {
    if (!src || typeof src !== 'string') return;
    if (!/^(https?:|blob:|data:audio)/i.test(src)) return;
    if (/\.m3u8(\?|$)|\.mpd(\?|$)/i.test(src)) return;
    try {
      window.dispatchEvent(
        new CustomEvent('draganything:audio', {
          detail: { url: src, ts: Date.now() }
        })
      );
    } catch (_) {}
  }

  try {
    const OrigAudio = window.Audio;
    if (typeof OrigAudio === 'function') {
      const WrappedAudio = function (src) {
        const inst = new OrigAudio(src);
        if (typeof src === 'string' && src) emitActiveAudio(src);
        try {
          inst.addEventListener('play', () => {
            emitActiveAudio(inst.currentSrc || inst.src);
          });
        } catch (_) {}
        return inst;
      };
      WrappedAudio.prototype = OrigAudio.prototype;
      Object.setPrototypeOf(WrappedAudio, OrigAudio);
      window.Audio = WrappedAudio;
    }

    const origPlay = HTMLMediaElement.prototype.play;
    if (typeof origPlay === 'function') {
      HTMLMediaElement.prototype.play = function () {
        try {
          if (this.tagName === 'AUDIO') {
            const s = this.currentSrc || this.src;
            if (s) emitActiveAudio(s);
          }
        } catch (_) {}
        return origPlay.apply(this, arguments);
      };
    }
  } catch (_) {}

  // ---------------- Asset Key Extractors ----------------
  function extractIgAssetKeys(url) {
    const keys = [];
    if (!url || typeof url !== 'string') return keys;
    try {
      const u = new URL(url, window.location.href);
      const seg = u.pathname.split('/').pop() || '';
      if (seg && seg.length >= 8) {
        keys.push('ig:' + seg.toLowerCase());
        const stem = seg.replace(/\.[a-z0-9]+$/i, '');
        if (stem && stem !== seg && stem.length >= 8) {
          keys.push('ig:' + stem.toLowerCase());
        }
      }
    } catch (_) {}
    return keys;
  }

  function extractPinAssetKeys(url) {
    const keys = [];
    if (!url || typeof url !== 'string') return keys;
    try {
      const u = new URL(url, window.location.href);
      if (!/pinimg\.com$/i.test(u.hostname)) return keys;
      const m = u.pathname.match(/\/(?:originals|\d+x(?:\d+)?|736x|564x|474x|236x|1200x|600x315|videos\/thumbnails\/originals)\/(.+?)(?:\.[a-z0-9]+)?$/i);
      if (m && m[1]) {
        keys.push('pin:' + m[1].toLowerCase());
      }
      const fname = (u.pathname.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '');
      if (fname && fname.length >= 12) {
        keys.push('pinf:' + fname.toLowerCase());
      }
    } catch (_) {}
    return keys;
  }

  function extractXAssetKeys(url) {
    const keys = [];
    if (!url || typeof url !== 'string') return keys;
    try {
      const u = new URL(url, window.location.href);
      const fname = (u.pathname.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '');
      if (fname && fname.length >= 6) {
        keys.push('x:' + fname.toLowerCase());
      }
      const vm = u.pathname.match(/(?:ext_tw_video_thumb|ext_tw_video|amplify_video_thumb|amplify_video|tweet_video_thumb|tweet_video)\/(\d+)/);
      if (vm && vm[1]) {
        keys.push('xvid:' + vm[1]);
      }
    } catch (_) {}
    return keys;
  }

  function extractGenericAssetKeys(url) {
    const keys = [];
    if (!url || typeof url !== 'string') return keys;
    try {
      const u = new URL(url, window.location.href);
      const seg = (u.pathname.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '');
      if (seg && seg.length >= 10) {
        keys.push('g:' + seg.toLowerCase());
      }
    } catch (_) {}
    return keys;
  }

  function emitMediaRecord(record) {
    if (!record || !record.url || typeof record.url !== 'string') return;
    if (!/^https?:\/\//i.test(record.url)) return;
    if (/\.m3u8(\?|$)|\.mpd(\?|$)/i.test(record.url)) return;

    const sig = `${record.isVideo ? 'V' : record.isAudio ? 'A' : 'I'}|${record.code || ''}|${record.pk || ''}|${record.pinId || ''}|${record.url.slice(0, 140)}`;
    if (emittedSignatures.has(sig)) return;
    if (emittedSignatures.size > 4000) emittedSignatures.clear();
    emittedSignatures.add(sig);

    if (record.code) knownCodes.add(String(record.code));
    if (record.pk) knownPks.add(String(record.pk));

    try {
      window.dispatchEvent(new CustomEvent('draganything:index', { detail: record }));
    } catch (_) {}
  }

  // ---------------- Instagram & Threads Extractors ----------------
  function pickBestCandidate(list) {
    if (!Array.isArray(list) || list.length === 0) return null;
    let best = null;
    let bestScore = -1;
    for (const item of list) {
      if (!item || typeof item.url !== 'string' || !item.url.startsWith('http')) continue;
      if (/\.m3u8(\?|$)|\.mpd(\?|$)/i.test(item.url)) continue;
      const w = Number(item.width) || 0;
      const h = Number(item.height) || 0;
      const score = w && h ? w * h : w || h || 1;
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }
    return best;
  }

  function extractIgItem(item, parentMeta = {}) {
    if (!item || typeof item !== 'object') return;

    const rawPk = item.pk || item.id || parentMeta.pk || '';
    const pk = String(rawPk).split('_')[0];
    const code = item.code || item.shortcode || parentMeta.code || '';
    const username =
      (item.user && item.user.username) ||
      (item.owner && item.owner.username) ||
      parentMeta.username ||
      '';

    if (Array.isArray(item.carousel_media) && item.carousel_media.length > 0) {
      for (let i = 0; i < item.carousel_media.length; i++) {
        extractIgItem(item.carousel_media[i], { pk, code, username, slideIndex: i });
      }
    }
    if (item.edge_sidecar_to_children && Array.isArray(item.edge_sidecar_to_children.edges)) {
      item.edge_sidecar_to_children.edges.forEach((edge, i) => {
        if (edge && edge.node) {
          extractIgItem(edge.node, { pk, code, username, slideIndex: i });
        }
      });
    }

    const assetKeys = new Set();
    const imgCandidates = item.image_versions2 && Array.isArray(item.image_versions2.candidates)
      ? item.image_versions2.candidates
      : [];
    for (const c of imgCandidates) {
      if (c && c.url) {
        for (const k of extractIgAssetKeys(c.url)) assetKeys.add(k);
      }
    }
    if (typeof item.display_url === 'string') {
      for (const k of extractIgAssetKeys(item.display_url)) assetKeys.add(k);
    }
    if (typeof item.thumbnail_src === 'string') {
      for (const k of extractIgAssetKeys(item.thumbnail_src)) assetKeys.add(k);
    }
    if (Array.isArray(item.display_resources)) {
      for (const r of item.display_resources) {
        if (r && r.src) {
          for (const k of extractIgAssetKeys(r.src)) assetKeys.add(k);
        }
      }
    }

    let videoUrl = '';
    const bestVid = pickBestCandidate(item.video_versions);
    if (bestVid) {
      videoUrl = bestVid.url;
    } else if (typeof item.playable_url_quality_hd === 'string' && item.playable_url_quality_hd.startsWith('http')) {
      videoUrl = item.playable_url_quality_hd;
    } else if (typeof item.playable_url === 'string' && item.playable_url.startsWith('http')) {
      videoUrl = item.playable_url;
    } else if (typeof item.video_url === 'string' && item.video_url.startsWith('http')) {
      videoUrl = item.video_url;
    }

    const bestImg = pickBestCandidate(imgCandidates);
    let imageUrl = (bestImg && bestImg.url) || item.display_url || '';
    if (!imageUrl && Array.isArray(item.display_resources) && item.display_resources.length > 0) {
      const sorted = [...item.display_resources].sort((a, b) => (b.config_width || 0) - (a.config_width || 0));
      imageUrl = (sorted[0] && sorted[0].src) || '';
    }

    const siteName = IS_THREADS ? 'threads' : 'instagram';

    if (videoUrl) {
      for (const k of extractIgAssetKeys(videoUrl)) assetKeys.add(k);
      emitMediaRecord({
        site: siteName,
        isVideo: true,
        url: videoUrl,
        posterUrl: imageUrl || '',
        mime: 'video/mp4',
        code,
        pk,
        username,
        slideIndex: parentMeta.slideIndex,
        assetKeys: Array.from(assetKeys)
      });
    } else if (imageUrl) {
      emitMediaRecord({
        site: siteName,
        isVideo: false,
        url: imageUrl,
        posterUrl: imageUrl,
        mime: '',
        code,
        pk,
        username,
        slideIndex: parentMeta.slideIndex,
        assetKeys: Array.from(assetKeys)
      });
    }
  }

  function scanInstagramJson(root) {
    if (!root || typeof root !== 'object') return;
    const stack = [root];
    const visited = new Set();
    let steps = 0;
    const MAX_STEPS = 12000;

    while (stack.length && steps < MAX_STEPS) {
      const node = stack.pop();
      steps++;
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const el = node[i];
          if (el && typeof el === 'object') stack.push(el);
        }
        continue;
      }

      if (
        node.video_versions ||
        node.image_versions2 ||
        node.carousel_media ||
        node.playable_url_quality_hd ||
        node.playable_url ||
        node.video_url ||
        (node.display_url && (node.shortcode || node.id))
      ) {
        extractIgItem(node);
      }

      for (const key in node) {
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        const val = node[key];
        if (val && typeof val === 'object') {
          stack.push(val);
        }
      }
    }
  }

  // ---------------- Pinterest Extractors ----------------
  function pickBestPinVideo(videoList) {
    if (!videoList || typeof videoList !== 'object') return '';
    const priority = ['V_720P', 'V_EXP7', 'V_EXP6', 'V_480P', 'V_360P'];
    for (const key of priority) {
      const entry = videoList[key];
      if (entry && typeof entry.url === 'string' && /\.mp4(\?|$)/i.test(entry.url)) {
        return entry.url;
      }
    }
    let bestUrl = '';
    let bestWidth = -1;
    for (const key of Object.keys(videoList)) {
      const entry = videoList[key];
      if (!entry || typeof entry.url !== 'string') continue;
      if (!/\.mp4(\?|$)/i.test(entry.url)) continue;
      const w = Number(entry.width) || 0;
      if (w > bestWidth) {
        bestWidth = w;
        bestUrl = entry.url;
      }
    }
    return bestUrl;
  }

  function scanPinterestJson(root) {
    if (!root || typeof root !== 'object') return;
    const stack = [root];
    const visited = new Set();
    let steps = 0;
    const MAX_STEPS = 12000;

    while (stack.length && steps < MAX_STEPS) {
      const node = stack.pop();
      steps++;
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          if (node[i] && typeof node[i] === 'object') stack.push(node[i]);
        }
        continue;
      }

      const pinId = node.id && /^\d{6,}$/.test(String(node.id)) ? String(node.id) : '';

      const vList = (node.videos && node.videos.video_list) || node.video_list || null;
      if (vList && typeof vList === 'object') {
        const mp4Url = pickBestPinVideo(vList);
        if (mp4Url) {
          const assetKeys = new Set();
          if (node.images && typeof node.images === 'object') {
            for (const sz of Object.values(node.images)) {
              if (sz && sz.url) {
                for (const k of extractPinAssetKeys(sz.url)) assetKeys.add(k);
              }
            }
          }
          for (const entry of Object.values(vList)) {
            if (entry && entry.thumbnail) {
              for (const k of extractPinAssetKeys(entry.thumbnail)) assetKeys.add(k);
            }
          }
          emitMediaRecord({
            site: 'pinterest',
            isVideo: true,
            url: mp4Url,
            posterUrl: (node.images && node.images.orig && node.images.orig.url) || '',
            mime: 'video/mp4',
            pinId,
            assetKeys: Array.from(assetKeys)
          });
        }
      }

      if (node.images && node.images.orig && typeof node.images.orig.url === 'string') {
        const origUrl = node.images.orig.url;
        const assetKeys = new Set();
        for (const sz of Object.values(node.images)) {
          if (sz && sz.url) {
            for (const k of extractPinAssetKeys(sz.url)) assetKeys.add(k);
          }
        }
        emitMediaRecord({
          site: 'pinterest',
          isVideo: false,
          url: origUrl,
          posterUrl: origUrl,
          mime: '',
          pinId,
          assetKeys: Array.from(assetKeys)
        });
      }

      for (const key in node) {
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        const val = node[key];
        if (val && typeof val === 'object') stack.push(val);
      }
    }
  }

  // ---------------- X / Twitter Extractor ----------------
  function scanXJson(root) {
    if (!root || typeof root !== 'object') return;
    const stack = [{ obj: root, tweetId: '', username: '' }];
    const visited = new Set();
    let steps = 0;

    while (stack.length && steps < 14000) {
      const frame = stack.pop();
      const node = frame.obj;
      steps++;
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          if (node[i] && typeof node[i] === 'object') {
            stack.push({ obj: node[i], tweetId: frame.tweetId, username: frame.username });
          }
        }
        continue;
      }

      let curTweetId = frame.tweetId;
      let curUser = frame.username;

      if (typeof node.rest_id === 'string' && /^\d{10,}$/.test(node.rest_id) && (node.legacy || node.core)) {
        curTweetId = node.rest_id;
      } else if (typeof node.id_str === 'string' && /^\d{10,}$/.test(node.id_str) && (node.extended_entities || node.full_text !== undefined)) {
        curTweetId = node.id_str;
      }
      if (node.core && node.core.user_results && node.core.user_results.result && node.core.user_results.result.legacy && node.core.user_results.result.legacy.screen_name) {
        curUser = node.core.user_results.result.legacy.screen_name;
      }

      if (node.video_info && Array.isArray(node.video_info.variants)) {
        const mp4s = node.video_info.variants
          .filter((v) => v && v.content_type === 'video/mp4' && typeof v.url === 'string' && v.url.startsWith('http'))
          .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
        if (mp4s.length > 0) {
          const assetKeys = new Set();
          if (node.media_url_https) {
            for (const k of extractXAssetKeys(node.media_url_https)) assetKeys.add(k);
          }
          for (const k of extractXAssetKeys(mp4s[0].url)) assetKeys.add(k);

          let tweetId = curTweetId;
          let username = curUser;
          const expUrl = node.expanded_url || '';
          if (typeof expUrl === 'string') {
            const sm = expUrl.match(/(?:x|twitter)\.com\/([^/]+)\/status\/(\d+)/i);
            if (sm) {
              if (!username) username = sm[1];
              if (!tweetId) tweetId = sm[2];
            }
          }
          if (!tweetId && typeof node.source_status_id_str === 'string') {
            tweetId = node.source_status_id_str;
          }

          emitMediaRecord({
            site: 'x',
            isVideo: true,
            url: mp4s[0].url,
            posterUrl: node.media_url_https || '',
            mime: 'video/mp4',
            pk: String(node.id_str || ''),
            tweetId: String(tweetId || ''),
            username: String(username || ''),
            assetKeys: Array.from(assetKeys)
          });
        }
      }

      for (const key in node) {
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        const val = node[key];
        if (val && typeof val === 'object') {
          stack.push({ obj: val, tweetId: curTweetId, username: curUser });
        }
      }
    }
  }

  // ---------------- TikTok Extractor ----------------
  function scanTikTokJson(root) {
    if (!root || typeof root !== 'object') return;
    const stack = [root];
    const visited = new Set();
    let steps = 0;

    while (stack.length && steps < 10000) {
      const node = stack.pop();
      steps++;
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          if (node[i] && typeof node[i] === 'object') stack.push(node[i]);
        }
        continue;
      }

      if (node.video && (node.video.downloadAddr || node.video.playAddr)) {
        const vUrl = node.video.downloadAddr || node.video.playAddr;
        if (typeof vUrl === 'string' && vUrl.startsWith('http')) {
          const assetKeys = new Set();
          if (node.video.cover) {
            for (const k of extractGenericAssetKeys(node.video.cover)) assetKeys.add(k);
          }
          if (node.video.originCover) {
            for (const k of extractGenericAssetKeys(node.video.originCover)) assetKeys.add(k);
          }
          emitMediaRecord({
            site: 'tiktok',
            isVideo: true,
            url: vUrl,
            posterUrl: node.video.cover || '',
            mime: 'video/mp4',
            pk: String(node.id || ''),
            username: (node.author && node.author.uniqueId) || '',
            assetKeys: Array.from(assetKeys)
          });
        }
      }

      for (const key in node) {
        if (!Object.prototype.hasOwnProperty.call(node, key)) continue;
        const val = node[key];
        if (val && typeof val === 'object') stack.push(val);
      }
    }
  }

  function processJsonPayload(text) {
    if (!text || typeof text !== 'string' || text.length < 40) return;
    if (IS_META) {
      if (
        !text.includes('video_versions') &&
        !text.includes('image_versions2') &&
        !text.includes('playable_url') &&
        !text.includes('video_url') &&
        !text.includes('display_url')
      ) {
        return;
      }
    } else if (IS_PIN) {
      if (!text.includes('pinimg.com') && !text.includes('video_list')) return;
    } else if (IS_X) {
      if (!text.includes('video_info')) return;
    } else if (IS_TIKTOK) {
      if (!text.includes('playAddr') && !text.includes('downloadAddr')) return;
    }

    try {
      const cleaned = text.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '');
      const parsed = JSON.parse(cleaned);
      if (IS_META) scanInstagramJson(parsed);
      else if (IS_PIN) scanPinterestJson(parsed);
      else if (IS_X) scanXJson(parsed);
      else if (IS_TIKTOK) scanTikTokJson(parsed);
    } catch (_) {}
  }

  // ---------------- Passive Network Hooks (Social Sites) ----------------
  function shouldInspectUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const lower = url.toLowerCase();
    if (IS_META) {
      return lower.includes('/graphql') || lower.includes('/api/v1/') || lower.includes('/api/graphql');
    }
    if (IS_PIN) {
      return lower.includes('/resource/') || lower.includes('/graphql');
    }
    if (IS_X) {
      return lower.includes('/graphql/') || lower.includes('/i/api/') || lower.includes('/1.1/') || lower.includes('/2/');
    }
    if (IS_TIKTOK) {
      return lower.includes('/api/');
    }
    return false;
  }

  if (IS_META || IS_PIN || IS_X || IS_TIKTOK) {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        const promise = origFetch.apply(this, args);
        if (shouldInspectUrl(reqUrl)) {
          promise
            .then((res) => {
              if (!res || !res.ok) return;
              const ct = (res.headers && res.headers.get('content-type')) || '';
              if (!ct.includes('json') && !ct.includes('text')) return;
              return res.clone().text().then((txt) => {
                setTimeout(() => processJsonPayload(txt), 0);
              });
            })
            .catch(() => {});
        }
        return promise;
      };
    }

    const XHRProto = XMLHttpRequest.prototype;
    const origOpen = XHRProto.open;
    const origSend = XHRProto.send;
    XHRProto.open = function (method, url) {
      this.__da_url = typeof url === 'string' ? url : '';
      return origOpen.apply(this, arguments);
    };
    XHRProto.send = function () {
      if (shouldInspectUrl(this.__da_url)) {
        this.addEventListener('load', () => {
          try {
            if (!this.responseType || this.responseType === 'text') {
              const txt = this.responseText;
              setTimeout(() => processJsonPayload(txt), 0);
            }
          } catch (_) {}
        });
      }
      return origSend.apply(this, arguments);
    };

    const scannedScripts = new WeakSet();
    function scanEmbeddedScripts() {
      const scripts = document.querySelectorAll(
        'script[type="application/json"], script[data-relay-response], script#__PWS_INITIAL_PROPS__, script#__UNIVERSAL_DATA_FOR_REHYDRATION__'
      );
      for (const s of scripts) {
        if (scannedScripts.has(s)) continue;
        scannedScripts.add(s);
        if (s.textContent && s.textContent.length > 80) {
          processJsonPayload(s.textContent);
        }
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => setTimeout(scanEmbeddedScripts, 50), { once: true });
    } else {
      setTimeout(scanEmbeddedScripts, 50);
    }

    let scriptScanTimer = null;
    const scheduleScriptScan = () => {
      if (scriptScanTimer) return;
      scriptScanTimer = setTimeout(() => {
        scriptScanTimer = null;
        scanEmbeddedScripts();
      }, 350);
    };

    window.addEventListener('load', scheduleScriptScan, { once: true });
    if (document.documentElement) {
      const obs = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const n of m.addedNodes) {
            if (n.nodeName === 'SCRIPT') {
              scheduleScriptScan();
              return;
            }
          }
        }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  // ---------------- Instagram Direct API Fallback ----------------
  function getCookie(name) {
    const row = document.cookie.split('; ').find((r) => r.startsWith(name + '='));
    return row ? decodeURIComponent(row.split('=').slice(1).join('=')) : '';
  }

  function convertToPostId(shortcode) {
    if (!shortcode) return '';
    let id = BigInt(0);
    for (let i = 0; i < shortcode.length; i++) {
      const idx = IG_ALPHABET.indexOf(shortcode[i]);
      if (idx < 0) return '';
      id = id * BigInt(64) + BigInt(idx);
    }
    return id.toString(10);
  }

  function buildIgFetchOptions(method = 'GET') {
    const headers = {
      'x-ig-app-id': '936619743392459',
      'x-requested-with': 'XMLHttpRequest'
    };
    const csrf = getCookie('csrftoken');
    if (csrf) headers['x-csrftoken'] = csrf;
    try {
      const claim = sessionStorage.getItem('www-claim-v2');
      if (claim) headers['x-ig-www-claim'] = claim;
    } catch (_) {}

    return {
      method,
      headers,
      credentials: 'include',
      mode: 'cors',
      referrer: window.location.href,
      referrerPolicy: 'strict-origin-when-cross-origin'
    };
  }

  async function fetchIgPostIdViaGraphQL(shortcode) {
    try {
      const opts = buildIgFetchOptions('POST');
      opts.headers['content-type'] = 'application/x-www-form-urlencoded';
      opts.headers['x-fb-friendly-name'] = 'PolarisPostActionLoadPostQueryQuery';
      opts.body = new URLSearchParams({
        fb_api_caller_class: 'RelayModern',
        fb_api_req_friendly_name: 'PolarisPostActionLoadPostQueryQuery',
        doc_id: '8845758582119845',
        variables: JSON.stringify({ shortcode })
      }).toString();
      const res = await window.fetch('/graphql/query/', opts);
      if (!res.ok) return null;
      const json = await res.json();
      scanInstagramJson(json);
      return (json && json.data && json.data.xdt_shortcode_media && json.data.xdt_shortcode_media.id) || null;
    } catch (_) {
      return null;
    }
  }

  async function fetchIgMediaByIdOrCode({ pk, shortcode }) {
    if (!IS_IG) return;
    const key = pk ? `pk:${pk}` : shortcode ? `code:${shortcode}` : '';
    if (!key || inFlightFetches.has(key)) return;
    if (pk && knownPks.has(String(pk))) return;
    if (shortcode && knownCodes.has(String(shortcode))) return;

    inFlightFetches.add(key);
    try {
      let postId = pk ? String(pk).split('_')[0] : '';
      if (!postId && shortcode) {
        postId = convertToPostId(shortcode.length > 15 ? shortcode.slice(0, 11) : shortcode);
      }

      let res = null;
      if (postId) {
        res = await window.fetch(`/api/v1/media/${postId}/info/`, buildIgFetchOptions('GET'));
      }

      if ((!res || !res.ok) && shortcode) {
        const gqlId = await fetchIgPostIdViaGraphQL(shortcode);
        if (gqlId) {
          res = await window.fetch(`/api/v1/media/${String(gqlId).split('_')[0]}/info/`, buildIgFetchOptions('GET'));
        }
      }

      if (res && res.ok) {
        const json = await res.json();
        scanInstagramJson(json);
      }
    } catch (_) {
    } finally {
      setTimeout(() => inFlightFetches.delete(key), 2500);
    }
  }

  async function fetchIgStoryOrHighlight(pathname) {
    if (!IS_IG) return;
    const hlMatch = pathname.match(IG_HIGHLIGHT_RE);
    if (hlMatch && hlMatch[1]) {
      const hlKey = `hl:${hlMatch[1]}`;
      if (inFlightFetches.has(hlKey)) return;
      inFlightFetches.add(hlKey);
      try {
        const res = await window.fetch(
          `/api/v1/feed/reels_media/?reel_ids=highlight:${encodeURIComponent(hlMatch[1])}`,
          buildIgFetchOptions('GET')
        );
        if (res.ok) scanInstagramJson(await res.json());
      } catch (_) {
      } finally {
        setTimeout(() => inFlightFetches.delete(hlKey), 4000);
      }
      return;
    }

    const stMatch = pathname.match(IG_STORY_RE);
    if (stMatch && stMatch[1] && stMatch[1] !== 'highlights') {
      const username = stMatch[1];
      const stKey = `st:${username}`;
      if (inFlightFetches.has(stKey)) return;
      inFlightFetches.add(stKey);
      try {
        let userId = userIdCache.get(username);
        if (!userId) {
          const uRes = await window.fetch(
            `/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
            buildIgFetchOptions('GET')
          );
          if (uRes.ok) {
            const uJson = await uRes.json();
            userId = uJson && uJson.data && uJson.data.user && uJson.data.user.id;
            if (userId) userIdCache.set(username, userId);
          }
        }
        if (userId) {
          const rRes = await window.fetch(
            `/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(userId)}`,
            buildIgFetchOptions('GET')
          );
          if (rRes.ok) scanInstagramJson(await rRes.json());
        }
      } catch (_) {
      } finally {
        setTimeout(() => inFlightFetches.delete(stKey), 4000);
      }
    }
  }

  if (IS_IG) {
    let lastPath = '';
    const onIgPathChange = () => {
      const path = window.location.pathname || '';
      if (path === lastPath) return;
      lastPath = path;

      const postMatch = path.match(IG_POST_RE);
      if (postMatch && postMatch[2]) {
        const shortcode = postMatch[2];
        setTimeout(() => {
          if (!knownCodes.has(shortcode)) {
            fetchIgMediaByIdOrCode({ shortcode });
          }
        }, 200);
        return;
      }

      if (IG_STORY_RE.test(path)) {
        setTimeout(() => fetchIgStoryOrHighlight(path), 250);
      }
    };

    const origPushState = history.pushState;
    const origReplaceState = history.replaceState;
    history.pushState = function (...args) {
      const r = origPushState.apply(this, args);
      onIgPathChange();
      return r;
    };
    history.replaceState = function (...args) {
      const r = origReplaceState.apply(this, args);
      onIgPathChange();
      return r;
    };
    window.addEventListener('popstate', onIgPathChange);
    setTimeout(onIgPathChange, 300);
  }

  // ---------------- React Fiber Inspector (On-Demand Probe) ----------------
  function getReactFiberObjects(el) {
    const objs = [];
    if (!el || typeof el !== 'object') return objs;
    const keys = Object.keys(el);
    for (const k of keys) {
      if (
        k.startsWith('__reactFiber$') ||
        k.startsWith('__reactProps$') ||
        k.startsWith('__reactInternalInstance$')
      ) {
        if (el[k]) objs.push(el[k]);
      }
    }
    return objs;
  }

  function inspectFiberAroundElement(startEl) {
    if (!startEl) return;
    const roots = [];
    let cur = startEl;
    for (let up = 0; up < 14 && cur; up++) {
      const fibers = getReactFiberObjects(cur);
      for (const f of fibers) roots.push(f);
      cur = cur.parentElement;
    }
    if (roots.length === 0) return;

    const queue = roots.map((r) => ({ obj: r, depth: 0 }));
    const visited = new Set();
    let inspected = 0;
    const MAX_INSPECT = 650;
    const MAX_DEPTH = 7;

    let foundPk = '';
    let foundCode = '';

    while (queue.length && inspected < MAX_INSPECT) {
      const { obj, depth } = queue.shift();
      inspected++;
      if (!obj || typeof obj !== 'object' || visited.has(obj)) continue;
      visited.add(obj);

      if (obj instanceof Node || obj === window) continue;

      if (IS_META) {
        if (
          obj.video_versions ||
          obj.image_versions2 ||
          obj.playable_url_quality_hd ||
          obj.playable_url ||
          obj.video_url
        ) {
          extractIgItem(obj);
        }
        if (obj.queryReference && typeof obj.queryReference === 'object') {
          if (obj.queryReference.pk) foundPk = String(obj.queryReference.pk);
          if (obj.queryReference.code) foundCode = String(obj.queryReference.code);
        }
        if (obj.post && typeof obj.post === 'object') {
          if (obj.post.pk || obj.post.id) foundPk = foundPk || String(obj.post.pk || obj.post.id);
          if (obj.post.code) foundCode = foundCode || String(obj.post.code);
        }
        if (obj.media && typeof obj.media === 'object') {
          if (obj.media.video_versions || obj.media.image_versions2) extractIgItem(obj.media);
          if (obj.media.pk || obj.media.id) foundPk = foundPk || String(obj.media.pk || obj.media.id);
          if (obj.media.code) foundCode = foundCode || String(obj.media.code);
        }
      } else if (IS_PIN) {
        if (obj.images && obj.images.orig && obj.images.orig.url) {
          scanPinterestJson(obj);
        } else if (obj.videos && obj.videos.video_list) {
          scanPinterestJson(obj);
        } else if (obj.video_list) {
          scanPinterestJson(obj);
        }
      } else if (IS_X) {
        if (
          (obj.video_info && Array.isArray(obj.video_info.variants)) ||
          (obj.extended_entities && Array.isArray(obj.extended_entities.media)) ||
          (obj.legacy && obj.legacy.extended_entities)
        ) {
          scanXJson(obj);
        }
      } else {
        // Generic React app: look for direct video or audio URL strings in props
        for (const k of ['videoUrl', 'audioUrl', 'trackUrl', 'src', 'mediaUrl', 'mp4Url', 'mp3Url', 'downloadUrl', 'sourceUrl', 'streamUrl']) {
          const v = obj[k];
          if (typeof v !== 'string' || !v.startsWith('http')) continue;
          if (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(v)) {
            emitMediaRecord({
              site: HOST,
              isVideo: true,
              url: v,
              mime: v.toLowerCase().includes('.webm') ? 'video/webm' : 'video/mp4',
              assetKeys: []
            });
          } else if (/\.(mp3|wav|ogg|flac|m4a|aac|opus)(\?|$)/i.test(v)) {
            emitMediaRecord({
              site: HOST,
              isAudio: true,
              url: v,
              mime: '',
              assetKeys: []
            });
          }
        }
      }

      if (depth >= MAX_DEPTH) continue;

      const priorityKeys = [
        'memoizedProps', 'pendingProps', 'return', 'stateNode',
        'post', 'media', 'item', 'pin', 'data', 'video', 'audio', 'track', 'node',
        'clips', 'feedItem', 'story', 'children', 'props'
      ];
      for (const pk of priorityKeys) {
        try {
          const val = obj[pk];
          if (val && typeof val === 'object' && !visited.has(val) && !(val instanceof Node)) {
            queue.push({ obj: val, depth: depth + 1 });
          }
        } catch (_) {}
      }
    }

    if (IS_IG && (foundPk || foundCode)) {
      if ((foundPk && !knownPks.has(foundPk)) || (foundCode && !knownCodes.has(foundCode))) {
        fetchIgMediaByIdOrCode({ pk: foundPk, shortcode: foundCode });
      }
    }
  }

  window.addEventListener('draganything:probe', (e) => {
    const detail = (e && e.detail) || {};
    try {
      const target = detail.probeId
        ? document.querySelector(`[data-da-probe="${CSS.escape(String(detail.probeId))}"]`)
        : null;
      if (target) {
        inspectFiberAroundElement(target);
      }
      if (IS_IG && (detail.shortcode || detail.pk)) {
        fetchIgMediaByIdOrCode({ pk: detail.pk, shortcode: detail.shortcode });
      }
      if (IS_IG && detail.isStory) {
        fetchIgStoryOrHighlight(window.location.pathname || '');
      }
    } catch (_) {}
  });

})();

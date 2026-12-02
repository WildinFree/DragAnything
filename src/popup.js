// DragAnything v3.7.0 — Material 3 Expressive Popup Controller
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

const htmlEl = document.documentElement;
const shellEl = document.getElementById('shell');
const brandMascot = document.getElementById('brandMascot');
const btnPower = document.getElementById('btnPower');
const powerLabel = document.getElementById('powerLabel');
const btnSiteDrawer = document.getElementById('btnSiteDrawer');
const siteDrawer = document.getElementById('siteDrawer');
const siteRow = document.getElementById('siteRow');
const currentHostEl = document.getElementById('currentHost');
const optSiteEnabled = document.getElementById('optSiteEnabled');

const modeButtons = Array.from(document.querySelectorAll('#modeGroup .conn-btn'));
const transferScopeEl = document.getElementById('transferScope');

const bufferSection = document.getElementById('bufferSection');
const bufferSlider = document.getElementById('bufferSlider');
const bufferVal = document.getElementById('bufferVal');
const sliderBubble = document.getElementById('sliderBubble');
const optBufferMB = document.getElementById('optBufferMB');

const chipHD = document.getElementById('chipHD');
const chipPill = document.getElementById('chipPill');
const chipExtra = document.getElementById('chipExtra');
const chipWebp = document.getElementById('chipWebp');

const swatchButtons = Array.from(document.querySelectorAll('#paletteGroup .swatch'));
const footHostBtn = document.getElementById('footHostBtn');
const footHostLabel = document.getElementById('footHostLabel');

let currentHost = '';
let state = { ...DEFAULT_SETTINGS };
let drawerOpen = false;

function normalizeState(raw) {
  const s = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  if (!['blob', 'direct', 'bypass'].includes(s.transferMode)) {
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
      if (typeof k === 'string' && ['blob', 'direct', 'bypass'].includes(v)) {
        cleanMap[k.toLowerCase()] = v;
      }
    }
  }
  s.siteTransferModes = cleanMap;
  return s;
}

function getEffectiveTransferMode() {
  if (currentHost && state.siteTransferModes && state.siteTransferModes[currentHost]) {
    return state.siteTransferModes[currentHost];
  }
  return state.transferMode || 'blob';
}

function updateSliderVisuals(val) {
  const min = Number(optBufferMB.min) || 10;
  const max = Number(optBufferMB.max) || 150;
  const clamped = Math.max(min, Math.min(max, Number(val) || 60));
  const pct = ((clamped - min) / (max - min)) * 100;
  bufferSlider.style.setProperty('--pct', `${pct}%`);
  bufferVal.textContent = `${clamped} MB`;
  sliderBubble.textContent = `${clamped} MB`;
  optBufferMB.value = String(clamped);
}

function render() {
  htmlEl.setAttribute('data-palette', state.palette);

  const sitePaused = Boolean(currentHost && state.disabledHosts.includes(currentHost));
  const activeHere = state.enabled && !sitePaused;

  shellEl.classList.toggle('is-paused', !activeHere);
  btnPower.setAttribute('aria-pressed', String(state.enabled));
  powerLabel.textContent = state.enabled ? 'On' : 'Off';
  optSiteEnabled.checked = currentHost ? !sitePaused : false;

  const effectiveMode = getEffectiveTransferMode();
  for (const btn of modeButtons) {
    btn.setAttribute('aria-checked', String(btn.dataset.mode === effectiveMode));
  }

  const hasCustomSiteMode = Boolean(
    currentHost &&
    state.siteTransferModes &&
    state.siteTransferModes[currentHost] &&
    state.siteTransferModes[currentHost] !== (state.transferMode || 'blob')
  );
  if (transferScopeEl) {
    if (!currentHost) {
      transferScopeEl.textContent = 'Default';
      transferScopeEl.classList.remove('is-custom');
      transferScopeEl.title = 'Default transfer mode for all sites';
    } else {
      const shortHost = currentHost.replace(/^www\./, '');
      transferScopeEl.textContent = hasCustomSiteMode ? `${shortHost} ×` : shortHost;
      transferScopeEl.classList.toggle('is-custom', hasCustomSiteMode);
      transferScopeEl.title = hasCustomSiteMode
        ? `Saved for ${shortHost} — click to reset to Blob`
        : `Using default (Blob) on ${shortHost}`;
    }
  }

  bufferSection.classList.toggle('is-dimmed', effectiveMode === 'direct');
  updateSliderVisuals(state.maxBufferMB);

  chipHD.setAttribute('aria-pressed', String(Boolean(state.upgradeHD)));
  chipPill.setAttribute('aria-pressed', String(Boolean(state.showBadge)));
  chipExtra.setAttribute('aria-pressed', String(Boolean(state.extraMedia)));
  chipWebp.setAttribute('aria-pressed', String(Boolean(state.convertWebp)));

  for (const sw of swatchButtons) {
    sw.setAttribute('aria-checked', String(sw.dataset.palette === state.palette));
  }

  if (!currentHost) {
    footHostBtn.hidden = true;
  } else {
    footHostBtn.hidden = false;
    footHostLabel.textContent = sitePaused ? 'Site paused' : currentHost.replace(/^www\./, '');
    footHostBtn.classList.toggle('site-paused', sitePaused);
  }
}

function setDrawer(open) {
  drawerOpen = Boolean(open);
  btnSiteDrawer.setAttribute('aria-expanded', String(drawerOpen));
  siteDrawer.classList.toggle('open', drawerOpen);
  siteDrawer.setAttribute('aria-hidden', String(!drawerOpen));
}

function savePatch(patch) {
  Object.assign(state, patch);
  render();
  chrome.storage.sync.set(patch);
}

// ---------------- Event Handlers ----------------
btnPower.addEventListener('click', () => savePatch({ enabled: !state.enabled }));
btnSiteDrawer.addEventListener('click', () => setDrawer(!drawerOpen));
footHostBtn.addEventListener('click', () => {
  if (currentHost) setDrawer(!drawerOpen);
});

optSiteEnabled.addEventListener('change', () => {
  if (!currentHost) return;
  const set = new Set(state.disabledHosts || []);
  if (optSiteEnabled.checked) set.delete(currentHost);
  else set.add(currentHost);
  savePatch({ disabledHosts: Array.from(set) });
});

for (const btn of modeButtons) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    if (!mode) return;
    if (currentHost) {
      if (mode === getEffectiveTransferMode()) return;
      const nextMap = { ...(state.siteTransferModes || {}) };
      if (mode === (state.transferMode || 'blob')) {
        delete nextMap[currentHost];
      } else {
        nextMap[currentHost] = mode;
      }
      savePatch({ siteTransferModes: nextMap });
    } else if (mode !== state.transferMode) {
      savePatch({ transferMode: mode });
    }
  });
}

if (transferScopeEl) {
  transferScopeEl.addEventListener('click', () => {
    if (!currentHost || !state.siteTransferModes || !state.siteTransferModes[currentHost]) return;
    const nextMap = { ...state.siteTransferModes };
    delete nextMap[currentHost];
    savePatch({ siteTransferModes: nextMap });
  });
}

optBufferMB.addEventListener('input', () => {
  const val = Number(optBufferMB.value);
  state.maxBufferMB = val;
  updateSliderVisuals(val);
});

optBufferMB.addEventListener('change', () => {
  savePatch({ maxBufferMB: Number(optBufferMB.value) });
});

const startDragVisual = () => {
  bufferSlider.classList.add('dragging');
  bufferVal.classList.add('pop');
};
const endDragVisual = () => {
  bufferSlider.classList.remove('dragging');
  bufferVal.classList.remove('pop');
};

optBufferMB.addEventListener('pointerdown', startDragVisual);
window.addEventListener('pointerup', endDragVisual);
optBufferMB.addEventListener('focus', startDragVisual);
optBufferMB.addEventListener('blur', endDragVisual);

chipHD.addEventListener('click', () => savePatch({ upgradeHD: !state.upgradeHD }));
chipPill.addEventListener('click', () => savePatch({ showBadge: !state.showBadge }));
chipExtra.addEventListener('click', () => savePatch({ extraMedia: !state.extraMedia }));
chipWebp.addEventListener('click', () => savePatch({ convertWebp: !state.convertWebp }));

for (const sw of swatchButtons) {
  sw.addEventListener('click', () => {
    const pal = sw.dataset.palette;
    if (pal && pal !== state.palette) savePatch({ palette: pal });
  });
}

function triggerBlink() {
  if (!state.enabled) return;
  brandMascot.classList.add('blink');
  setTimeout(() => brandMascot.classList.remove('blink'), 150);
}

brandMascot.addEventListener('click', triggerBlink);
setInterval(() => {
  if (document.visibilityState === 'visible') triggerBlink();
}, 4600);

// ---------------- Init ----------------
async function init() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs && tabs[0];

  if (activeTab && activeTab.url && /^https?:\/\//i.test(activeTab.url)) {
    try {
      currentHost = new URL(activeTab.url).hostname.toLowerCase();
      currentHostEl.textContent = currentHost.replace(/^www\./, '');
    } catch (_) {
      currentHost = '';
    }
  }

  if (!currentHost) {
    currentHostEl.textContent = 'Not a webpage';
    siteRow.classList.add('disabled');
  }

  chrome.storage.sync.get(null, (items) => {
    state = normalizeState(items);
    render();
    if (currentHost && state.enabled && state.disabledHosts.includes(currentHost)) {
      setDrawer(true);
    }
  });
}

init();

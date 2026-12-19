/**
 * Unified HTTP Headers Explainer UI controller (Typographic Syntax Plate).
 * Consumes Capo-compatible parsers/validators in ./lib/ and the RFC 9111 Cache-Control engine in ./app.js.
 */

import {
  HEADER_GROUPS,
  canonicalHeaderName,
  classifyHeaderGroup,
  parseRawHttpHeaders,
  serializeHttpHeaders,
} from './lib/http-parser.mjs';
import {
  DEFAULT_SET_COOKIE,
  SET_COOKIE_ROLES,
  SET_COOKIE_PRESETS,
  SET_COOKIE_BANK,
  parseSetCookieHeader,
  markSetCookieDiagnostics,
  synthesizeSetCookie,
  buildCookieMatrix,
} from './lib/set-cookie.mjs';
import { GENERIC_ROLES, COMPANION_BANKS, analyzeCompanionHeader } from './lib/companions.mjs';
import { CSP_ROLES, CSP_BANK, analyzeCspHeader } from './lib/csp.mjs';
import { HSTS_ROLES, HSTS_BANK, analyzeHstsHeader } from './lib/hsts.mjs';
import { analyzeResponseInterplay } from './lib/interplay.mjs';
import { redactHeaderEntries } from './lib/redact.mjs';
import { tokenizeInlineDirectives } from './lib/rich-text.mjs';

const CC = window.__CACHE_CONTROL__;
if (!CC) {
  throw new Error('Expected window.__CACHE_CONTROL__ from app.js');
}

const SAMPLE_MULTI_RESPONSE = [
  'HTTP/2 200',
  'cache-control: public, max-age=3600, stale-while-revalidate=86400',
  'age: 3500',
  'vary: Accept-Encoding, User-Agent',
  'set-cookie: __Host-sid=a1b2c3d4; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax',
  'set-cookie: embed_id=9f8e7d; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=None; Partitioned',
  'content-security-policy: default-src \'self\'; script-src \'self\' \'unsafe-inline\'; frame-ancestors \'none\'',
  'x-frame-options: DENY',
  'access-control-allow-origin: *',
  'access-control-allow-credentials: true',
].join('\n');

const CACHE_CONTROL_ROLES = [
  { role: 'scope', label: 'Scope', examples: ['public', 'private'] },
  { role: 'freshness', label: 'Freshness', examples: ['max-age', 's-maxage', 'immutable'] },
  { role: 'stale', label: 'Stale grace', examples: ['stale-while-revalidate', 'stale-if-error'] },
  { role: 'revalidate', label: 'Revalidation', examples: ['no-cache', 'must-revalidate'] },
  { role: 'restrict', label: 'Restriction', examples: ['no-store', 'no-transform'] },
];

const CACHE_CONTROL_PRESETS = [
  { label: 'Immutable', value: 'public, max-age=31536000, immutable' },
  { label: 'CDN + SWR', value: 'public, max-age=3600, stale-while-revalidate=86400' },
  { label: 'Private', value: 'private, no-cache' },
  { label: 'No store', value: 'no-store' },
  { label: 'Legacy bloat', value: 'no-cache, no-store, must-revalidate' },
];

const CSP_PRESETS = [
  { label: 'Strict self', value: "default-src 'self'; script-src 'self' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'" },
  { label: 'Nonce scripts', value: "script-src 'nonce-r4nd0m' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; report-to main-endpoint" },
  { label: 'Upgrade HTTPS', value: "default-src 'self' https:; upgrade-insecure-requests; frame-ancestors 'self'" },
  { label: 'Unsafe legacy', value: "default-src *; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'" },
];

const HSTS_PRESETS = [
  { label: 'Preload (2y)', value: 'max-age=63072000; includeSubDomains; preload' },
  { label: '1 year', value: 'max-age=31536000; includeSubDomains' },
  { label: 'Short test', value: 'max-age=300' },
  { label: 'Disable', value: 'max-age=0' },
];

const HEADER_DEFAULTS = {
  'cache-control': CC.DEFAULT_HEADER,
  'set-cookie': DEFAULT_SET_COOKIE,
  'content-security-policy': "default-src 'self'; script-src 'self' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'",
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
};

const PATH_TO_HEADER = {
  '/cache-control': 'cache-control',
  '/set-cookie': 'set-cookie',
  '/cookie': 'set-cookie',
  '/csp': 'content-security-policy',
  '/hsts': 'strict-transport-security',
};

const HEADER_TO_PATH = {
  'cache-control': '/cache-control',
  'set-cookie': '/set-cookie',
  'content-security-policy': '/csp',
  'strict-transport-security': '/hsts',
};

const CACHE_CONTROL_LIKE = new Set([
  'cache-control',
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'surrogate-control',
]);

const ROLE_COLORS = {
  scope: '--role-scope',
  freshness: '--role-freshness',
  stale: '--role-stale',
  revalidate: '--role-revalidate',
  restrict: '--role-restrict',
  unknown: '--role-unknown',
};

// DOM references
const pageEl = document.querySelector('.page');
const mainEl = document.getElementById('main');
const explainerEl = document.querySelector('.explainer');
const brandNameEl = document.getElementById('brand-name');
const headerSwitcherBtnEl = document.getElementById('header-switcher-btn');
const headerSwitcherEl = document.getElementById('header-switcher');
const headerSwitcherMenuEl = headerSwitcherEl?.querySelector('[focusgroup~="menu"]');
const keyBtnEl = document.getElementById('key-btn');
const colorKeyEl = document.getElementById('color-key');
const rawBtnEl = document.getElementById('raw-btn');
const rawBtnLabelEl = document.getElementById('raw-btn-label');
const keyRolesListEl = document.getElementById('key-roles-list');

const multiBarEl = document.getElementById('multi-bar');
const groupTabsEl = document.getElementById('group-tabs');
const multiExitBtnEl = document.getElementById('multi-exit-btn');
const interplayBannerEl = document.getElementById('interplay-banner');
const headerPagerEl = document.getElementById('header-pager');
const pagerPrevEl = document.getElementById('pager-prev');
const pagerNextEl = document.getElementById('pager-next');
const pagerCurrentEl = document.getElementById('pager-current');
const pagerCountEl = document.getElementById('pager-count');
const pagerSiblingsEl = document.getElementById('pager-siblings');

const headerEditorEl = document.getElementById('header-editor');
const headerInputLabelEl = document.getElementById('header-input-label');
const headerInputEl = document.getElementById('header-input');
const diagramShellEl = document.getElementById('diagram-shell');
const diagramSvgEl = document.getElementById('diagram-svg');
const annotationsEl = document.getElementById('annotations');
const synthesisTextEl = document.getElementById('synthesis-text');
const synthesisUseEl = document.getElementById('synthesis-use');
const synthesisNoteEl = document.getElementById('synthesis-note');
const synthesisFactEl = document.getElementById('synthesis-fact');
const timelineEl = document.getElementById('timeline');
const cookieMatrixEl = document.getElementById('cookie-matrix');
const cookieMatrixListEl = document.getElementById('cookie-matrix-list');

const presetsEl = document.getElementById('presets');
const presetsDividerEl = document.getElementById('presets-divider');
const randomBtnEl = document.getElementById('random-btn');
const diceIconEl = randomBtnEl?.querySelector('.dice-icon');
const dicePipsEl = diceIconEl?.querySelector('.dice-pips');

const rawDialogEl = document.getElementById('raw-dialog');
const rawDialogFormEl = document.getElementById('raw-dialog-form');
const rawDialogInputEl = document.getElementById('raw-dialog-input');
const rawDialogCloseEl = document.getElementById('raw-dialog-close');
const rawDialogCancelEl = document.getElementById('raw-dialog-cancel');
const rawDialogSampleEl = document.getElementById('raw-dialog-sample');
const rawDialogErrorEl = document.getElementById('raw-dialog-error');
const liveAnnouncerEl = document.getElementById('live-announcer');

// TODO(baseline/contenteditable-plaintextonly): Remove isContentEditable fallback and formatting keydown guard.
if (!headerInputEl.isContentEditable) {
  headerInputEl.contentEditable = 'true';
}

const supportsFocusGroup = 'focusGroup' in HTMLElement.prototype;
const supportsPositionArea =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('position-area', 'block-end');
const supportsScrollDrivenAnimations =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('animation-timeline', 'scroll()');

function createSeverityIndicator(sev) {
  const dot = document.createElement('span');
  dot.className = 'group-dot';
  dot.dataset.severity = sev;
  dot.setAttribute('aria-hidden', 'true');
  const sr = document.createElement('span');
  sr.className = 'visually-hidden';
  sr.textContent = sev === 'error' ? ' (has errors)' : ' (has warnings)';
  return [dot, sr];
}

// TODO(baseline/scroll-driven-animations): Remove IntersectionObserver edge-fade fallback for .group-tabs.
let groupTabsFadeObserver = null;
function syncGroupTabsEdgeFades() {
  if (supportsScrollDrivenAnimations || !groupTabsEl) return;
  if (groupTabsFadeObserver) {
    groupTabsFadeObserver.disconnect();
    groupTabsFadeObserver = null;
  }
  const tabs = Array.from(groupTabsEl.querySelectorAll('.group-tab[data-group]'));
  if (tabs.length === 0) {
    groupTabsEl.classList.remove('more-start', 'more-end');
    return;
  }
  const first = tabs[0];
  const last = tabs[tabs.length - 1];
  groupTabsFadeObserver = new IntersectionObserver((entries) => {
    for (const { target, intersectionRatio } of entries) {
      if (target === first) groupTabsEl.classList.toggle('more-start', intersectionRatio < 1);
      if (target === last) groupTabsEl.classList.toggle('more-end', intersectionRatio < 1);
    }
  }, { root: groupTabsEl, threshold: 1, rootMargin: '1px' });
  groupTabsFadeObserver.observe(first);
  if (last !== first) groupTabsFadeObserver.observe(last);
}

// App state
const state = {
  mode: 'single', // 'single' | 'multi'
  statusLine: null,
  entries: [{
    id: 'cache-control-0',
    name: 'cache-control',
    canonicalName: 'Cache-Control',
    value: CC.DEFAULT_HEADER,
    group: 'caching',
  }],
  activeGroup: 'caching',
  activeEntryId: 'cache-control-0',
};

let currentTokens = [];
let urlSyncTimer = null;
let layoutRafId = null;
let isComposing = false;
let currentDieFace = Number(diceIconEl?.dataset.face) || 5;
let diceSwapTimer = null;
const randomPickers = {
  'cache-control': CC.createRandomHeaderPicker(CC.REAL_WORLD_BANK),
  'set-cookie': CC.createRandomHeaderPicker(SET_COOKIE_BANK),
  'content-security-policy': CC.createRandomHeaderPicker(CSP_BANK),
  'strict-transport-security': CC.createRandomHeaderPicker(HSTS_BANK),
  ...Object.fromEntries(
    Object.entries(COMPANION_BANKS).map(([name, bank]) => [name, CC.createRandomHeaderPicker(bank)])
  ),
};

function getRandomPickerForHeader(headerName) {
  const lower = String(headerName || '').toLowerCase();
  if (CACHE_CONTROL_LIKE.has(lower)) return randomPickers['cache-control'];
  if (lower === 'set-cookie') return randomPickers['set-cookie'];
  if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') {
    return randomPickers['content-security-policy'];
  }
  if (lower === 'strict-transport-security') return randomPickers['strict-transport-security'];
  const baseName = lower.endsWith('-report-only') ? lower.slice(0, -'-report-only'.length) : lower;
  return randomPickers[lower] || randomPickers[baseName] || null;
}

// Scoped undo/redo history per entry.id
const MAX_HISTORY = 100;
const HISTORY_COALESCE_MS = 400;
const historyByEntry = new Map();

function getEntryHistory(entryId) {
  let h = historyByEntry.get(entryId);
  if (!h) {
    h = { undoStack: [], redoStack: [], lastCoalescedAt: 0 };
    historyByEntry.set(entryId, h);
  }
  return h;
}

function clearHistory() {
  historyByEntry.clear();
}

function getActiveEntry() {
  return state.entries.find((e) => e.id === state.activeEntryId) || state.entries[0];
}

function getEntriesInGroup(groupId) {
  return state.entries.filter((e) => e.group === groupId);
}

function getHeaderValue() {
  return (headerInputEl.textContent || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\r\n]+/g, ' ');
}

function announce(message) {
  liveAnnouncerEl.textContent = '';
  requestAnimationFrame(() => {
    liveAnnouncerEl.textContent = message;
  });
}

function getSelectionOffsets(root) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  if (!root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return null;
  const measure = (node, offset) => {
    const r = document.createRange();
    r.selectNodeContents(root);
    r.setEnd(node, offset);
    return r.toString().length;
  };
  return {
    anchor: measure(sel.anchorNode, sel.anchorOffset),
    focus: measure(sel.focusNode, sel.focusOffset),
  };
}

function resolveTextOffset(root, targetOffset) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, targetOffset);
  let lastTextNode = null;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    lastTextNode = node;
    if (remaining <= node.length) {
      return { node, offset: remaining };
    }
    remaining -= node.length;
  }
  if (lastTextNode) return { node: lastTextNode, offset: lastTextNode.length };
  return { node: root, offset: 0 };
}

function setSelectionOffsets(root, anchor, focus = anchor) {
  const sel = window.getSelection();
  if (!sel) return;
  const startPos = resolveTextOffset(root, anchor);
  const endPos = resolveTextOffset(root, focus);
  sel.setBaseAndExtent(startPos.node, startPos.offset, endPos.node, endPos.offset);
}

function selectAllHeader() {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(headerInputEl);
  sel.removeAllRanges();
  sel.addRange(range);
}

function recordHistory(value, selection, { coalesce = false } = {}) {
  const now = Date.now();
  const entry = getActiveEntry();
  const h = getEntryHistory(entry.id);
  const top = h.undoStack[h.undoStack.length - 1];
  if (top && top.value === value) {
    if (selection) top.selection = selection;
    return;
  }
  if (coalesce && h.undoStack.length > 1 && (now - h.lastCoalescedAt) < HISTORY_COALESCE_MS) {
    h.undoStack[h.undoStack.length - 1] = { value, selection };
    h.lastCoalescedAt = now;
    h.redoStack.length = 0;
    return;
  }
  h.undoStack.push({ value, selection });
  if (h.undoStack.length > MAX_HISTORY) h.undoStack.shift();
  h.lastCoalescedAt = coalesce ? now : 0;
  h.redoStack.length = 0;
}

function applyHistoryEntry(hist) {
  const entry = getActiveEntry();
  entry.value = hist.value;
  renderActive({ syncUrl: true, preserveSelection: false });
  if (document.activeElement === headerInputEl) {
    const pos = hist.selection || { anchor: hist.value.length, focus: hist.value.length };
    setSelectionOffsets(headerInputEl, pos.anchor, pos.focus);
  }
}

function undoHistory() {
  const entry = getActiveEntry();
  const h = getEntryHistory(entry.id);
  if (h.undoStack.length <= 1) return false;
  h.redoStack.push(h.undoStack.pop());
  applyHistoryEntry(h.undoStack[h.undoStack.length - 1]);
  return true;
}

function redoHistory() {
  const entry = getActiveEntry();
  const h = getEntryHistory(entry.id);
  if (h.redoStack.length === 0) return false;
  const next = h.redoStack.pop();
  h.undoStack.push(next);
  applyHistoryEntry(next);
  return true;
}

/**
 * Analyze any header entry into a uniform plate model.
 */
function analyzeEntry(entry) {
  const lower = entry.name.toLowerCase();
  if (CACHE_CONTROL_LIKE.has(lower)) {
    const { segments, tokens } = CC.parseHeader(entry.value);
    CC.markDiagnostics(tokens);
    const synthesis = CC.synthesize(tokens);
    const useCase = CC.getUseCase(tokens);
    const fact = lower === 'cache-control' ? CC.getArchiveFact(tokens) : null;
    const timeline = CC.buildTimelineTracks(tokens);
    return {
      family: 'cache-control',
      roles: CACHE_CONTROL_ROLES,
      segments,
      tokens,
      synthesis: {
        summary: synthesis.summary,
        bestFor: useCase,
        note: synthesis.note,
        fact,
      },
      timeline,
      cookieMatrix: null,
    };
  }

  if (lower === 'set-cookie') {
    const { segments, tokens } = parseSetCookieHeader(entry.value);
    const diag = markSetCookieDiagnostics(tokens, entry.value);
    const synthesis = synthesizeSetCookie(tokens, diag);
    const cookieMatrix = buildCookieMatrix(tokens);
    return {
      family: 'set-cookie',
      roles: SET_COOKIE_ROLES,
      segments,
      tokens,
      synthesis,
      timeline: null,
      cookieMatrix,
    };
  }

  if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') {
    const res = analyzeCspHeader(entry.canonicalName, entry.value);
    return {
      family: 'csp',
      roles: CSP_ROLES,
      segments: res.segments,
      tokens: res.tokens,
      synthesis: res.synthesis,
      timeline: null,
      cookieMatrix: null,
    };
  }

  if (lower === 'strict-transport-security') {
    const res = analyzeHstsHeader(entry.value);
    return {
      family: 'hsts',
      roles: HSTS_ROLES,
      segments: res.segments,
      tokens: res.tokens,
      synthesis: res.synthesis,
      timeline: null,
      cookieMatrix: null,
    };
  }

  const res = analyzeCompanionHeader(entry.canonicalName, entry.value);
  return {
    family: 'other',
    roles: GENERIC_ROLES,
    segments: res.segments,
    tokens: res.tokens,
    synthesis: res.synthesis,
    timeline: null,
    cookieMatrix: null,
  };
}

function getEntrySeverity(entry) {
  const analysis = analyzeEntry(entry);
  if (analysis.tokens.some((t) => t.invalid || t.diagnostic === 'error')) return 'error';
  if (analysis.tokens.some((t) => t.warn || t.diagnostic === 'warning')) return 'warning';
  return null;
}

function renderKeyRoles(roles) {
  const frag = document.createDocumentFragment();
  for (const item of roles) {
    const row = document.createElement('div');
    row.className = 'key-row';
    row.dataset.role = item.role;

    const dt = document.createElement('dt');
    const dot = document.createElement('span');
    dot.className = 'key-dot';
    dot.setAttribute('aria-hidden', 'true');
    dt.append(dot, document.createTextNode(item.label));

    const dd = document.createElement('dd');
    item.examples.forEach((ex, idx) => {
      if (idx > 0) dd.append(document.createTextNode(', '));
      const code = document.createElement('code');
      code.textContent = ex;
      dd.append(code);
    });

    row.append(dt, dd);
    frag.append(row);
  }
  keyRolesListEl.replaceChildren(frag);
}

function renderPresetsForHeader(entry) {
  const lower = entry.name.toLowerCase();
  const activeValue = entry.value.trim();
  const hasRandom = Boolean(getRandomPickerForHeader(lower));

  presetsEl.setAttribute('aria-label', `${entry.canonicalName} presets`);
  presetsDividerEl.hidden = !hasRandom;
  randomBtnEl.hidden = !hasRandom;

  let list = null;
  if (CACHE_CONTROL_LIKE.has(lower)) list = CACHE_CONTROL_PRESETS;
  else if (lower === 'set-cookie') list = SET_COOKIE_PRESETS;
  else if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') list = CSP_PRESETS;
  else if (lower === 'strict-transport-security') list = HSTS_PRESETS;

  if (list) {
    const frag = document.createDocumentFragment();
    for (const p of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.dataset.value = p.value;
      btn.setAttribute('aria-pressed', String(activeValue === p.value));
      btn.textContent = p.label;
      frag.append(btn);
    }
    presetsEl.replaceChildren(frag);
    return;
  }

  // In multi-header mode, avoid destructive single-header links on companion headers
  const frag = document.createDocumentFragment();
  if (state.mode === 'multi') {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'preset-btn';
    editBtn.dataset.switchAction = 'open-raw';
    editBtn.textContent = 'Edit raw block';
    frag.append(editBtn);

    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'preset-btn';
    exitBtn.dataset.switchAction = 'exit-multi';
    exitBtn.textContent = 'Exit multi-header view';
    frag.append(exitBtn);

    presetsEl.replaceChildren(frag);
    return;
  }

  // Single-header companion view: clearly labeled links to featured headers + multi-header demo
  const quickLinks = [
    { label: 'Inspect Cache-Control', switchHeader: 'cache-control' },
    { label: 'Inspect Set-Cookie', switchHeader: 'set-cookie' },
    { label: 'Multi-header demo', action: 'multi-sample' },
  ];
  for (const q of quickLinks) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    if (q.switchHeader) btn.dataset.switchHeader = q.switchHeader;
    if (q.action) btn.dataset.switchAction = q.action;
    btn.textContent = q.label;
    frag.append(btn);
  }
  presetsEl.replaceChildren(frag);
}

function getEntryDisplayLabel(entry, groupEntries) {
  if (entry.name === 'set-cookie' && groupEntries.filter((e) => e.name === 'set-cookie').length > 1) {
    const parsed = parseSetCookieHeader(entry.value);
    const pair = parsed.tokens.find((t) => t.kind === 'pair');
    if (pair && pair.name) return `Set-Cookie (${pair.name})`;
  }
  return entry.canonicalName;
}

function renderMultiHeaderBar() {
  if (state.mode !== 'multi') {
    multiBarEl.hidden = true;
    rawBtnLabelEl.textContent = 'Paste block';
    explainerEl.removeAttribute('role');
    explainerEl.removeAttribute('aria-labelledby');
    return;
  }

  multiBarEl.hidden = false;
  rawBtnLabelEl.textContent = 'Edit raw';

  const interplay = analyzeResponseInterplay(state.entries);
  const populatedGroups = HEADER_GROUPS.filter((g) => getEntriesInGroup(g.id).length > 0);
  if (!populatedGroups.some((g) => g.id === state.activeGroup) && populatedGroups.length > 0) {
    state.activeGroup = populatedGroups[0].id;
  }

  // Update WAI-ARIA tabpanel wiring on active explainer panel
  explainerEl.setAttribute('role', 'tabpanel');
  explainerEl.setAttribute('aria-labelledby', `group-tab-${state.activeGroup}`);

  // Update group tabs in place so focused tab button is never destroyed
  const existingTabs = new Map();
  for (const el of groupTabsEl.querySelectorAll('.group-tab[data-group]')) {
    existingTabs.set(el.dataset.group, el);
  }

  const keepIds = new Set();
  populatedGroups.forEach((g, idx) => {
    keepIds.add(g.id);
    const groupEntries = getEntriesInGroup(g.id);
    const groupFindings = interplay.byGroup[g.id] || [];
    let sev = null;
    if (groupFindings.some((f) => f.severity === 'error') || groupEntries.some((e) => getEntrySeverity(e) === 'error')) {
      sev = 'error';
    } else if (groupFindings.some((f) => f.severity === 'warning') || groupEntries.some((e) => getEntrySeverity(e) === 'warning')) {
      sev = 'warning';
    }

    const isSelected = g.id === state.activeGroup;
    let btn = existingTabs.get(g.id);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'group-tab';
      btn.id = `group-tab-${g.id}`;
      // Keep explicit role="tab" alongside focusgroup="tablist" so aria-selected
      // exposes selectable/selected in the accessibility tree across browsers.
      btn.setAttribute('role', 'tab');
      btn.dataset.group = g.id;
    }

    btn.setAttribute('aria-selected', String(isSelected));
    btn.toggleAttribute('focusgroupstart', isSelected);
    // TODO(baseline/focusgroup): Remove roving tabIndex updates when native focusgroup handles tab stops.
    if (!supportsFocusGroup) {
      btn.tabIndex = isSelected ? 0 : -1;
    }

    const labelText = document.createTextNode(g.label);
    const countSpan = document.createElement('span');
    countSpan.className = 'group-count';
    countSpan.textContent = `(${groupEntries.length})`;
    const nodes = [labelText, countSpan];

    if (sev) {
      nodes.push(...createSeverityIndicator(sev));
    }
    btn.replaceChildren(...nodes);

    const currentAtIdx = groupTabsEl.children[idx];
    if (currentAtIdx !== btn) {
      groupTabsEl.insertBefore(btn, currentAtIdx || null);
    }
  });

  for (const [id, el] of existingTabs.entries()) {
    if (!keepIds.has(id)) el.remove();
  }

  syncGroupTabsEdgeFades();
  const activeTabEl = document.getElementById(`group-tab-${state.activeGroup}`);
  if (activeTabEl && typeof activeTabEl.scrollIntoView === 'function') {
    activeTabEl.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
  }

  // Interplay banner for active group
  const activeFindings = interplay.byGroup[state.activeGroup] || [];
  if (activeFindings.length > 0) {
    interplayBannerEl.hidden = false;
    const topSev = activeFindings.some((f) => f.severity === 'error')
      ? 'error'
      : activeFindings.some((f) => f.severity === 'warning')
        ? 'warning'
        : 'info';
    interplayBannerEl.dataset.severity = topSev;
    const frag = document.createDocumentFragment();
    for (const f of activeFindings.slice(0, 3)) {
      const p = document.createElement('p');
      p.className = 'interplay-item';
      p.dataset.severity = f.severity;
      const label = document.createElement('span');
      label.className = 'interplay-label';
      label.textContent = f.severity === 'error' ? 'Conflict:' : f.severity === 'warning' ? 'Interplay:' : 'Note:';
      p.append(label, document.createTextNode(f.message));
      frag.append(p);
    }
    interplayBannerEl.replaceChildren(frag);
  } else {
    interplayBannerEl.hidden = true;
    interplayBannerEl.replaceChildren();
  }

  // In-group header pager and clickable sibling chips
  const groupEntries = getEntriesInGroup(state.activeGroup);
  let activeIdx = groupEntries.findIndex((e) => e.id === state.activeEntryId);
  if (activeIdx === -1 && groupEntries.length > 0) {
    activeIdx = 0;
    state.activeEntryId = groupEntries[0].id;
  }

  if (groupEntries.length <= 1) {
    headerPagerEl.hidden = true;
    pagerSiblingsEl.hidden = true;
    pagerSiblingsEl.replaceChildren();
  } else {
    headerPagerEl.hidden = false;
    const activeEntry = groupEntries[activeIdx];
    const label = getEntryDisplayLabel(activeEntry, groupEntries);
    pagerCurrentEl.replaceChildren(document.createTextNode(label));
    const sev = getEntrySeverity(activeEntry);
    if (sev) {
      pagerCurrentEl.append(...createSeverityIndicator(sev));
    }
    pagerPrevEl.setAttribute('aria-disabled', String(activeIdx <= 0));
    pagerNextEl.setAttribute('aria-disabled', String(activeIdx >= groupEntries.length - 1));
    pagerCountEl.textContent = `${activeIdx + 1} / ${groupEntries.length}`;

    // Compact sibling header chips for direct jumping
    pagerSiblingsEl.hidden = false;
    const sibFrag = document.createDocumentFragment();
    for (const item of groupEntries) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'pager-sibling-btn';
      chip.dataset.entryId = item.id;
      chip.setAttribute('aria-current', String(item.id === state.activeEntryId));
      chip.textContent = getEntryDisplayLabel(item, groupEntries);
      const itemSev = getEntrySeverity(item);
      if (itemSev) {
        chip.append(...createSeverityIndicator(itemSev));
      }
      sibFrag.append(chip);
    }
    pagerSiblingsEl.replaceChildren(sibFrag);
  }
}

function renderTokensIntoInput(segments) {
  const frag = document.createDocumentFragment();
  for (const seg of segments) {
    const span = document.createElement('span');
    if (seg.type === 'token') {
      span.className = 'token';
      span.dataset.role = seg.token.role || 'unknown';
      span.dataset.index = String(seg.token.index);
      const diagKind = seg.token.diagnostic || (seg.token.invalid ? 'error' : seg.token.warn ? 'warning' : '');
      if (diagKind) span.dataset.diagnostic = diagKind;
      span.textContent = seg.text;
    } else {
      span.className = 'token-sep';
      span.textContent = seg.text;
    }
    frag.append(span);
  }
  headerInputEl.replaceChildren(frag);
}

function renderAnnotations(tokens) {
  const frag = document.createDocumentFragment();
  for (const token of tokens) {
    const li = document.createElement('li');
    li.className = 'annotation';
    li.dataset.role = token.role || 'unknown';
    li.dataset.index = String(token.index);
    const diagKind = token.diagnostic || (token.invalid ? 'error' : token.warn ? 'warning' : '');
    if (diagKind) li.dataset.diagnostic = diagKind;

    const dot = document.createElement('span');
    dot.className = 'annotation-dot';
    dot.setAttribute('aria-hidden', 'true');

    const content = document.createElement('div');
    content.className = 'annotation-content';

    const tokEl = document.createElement('span');
    tokEl.className = 'annotation-token';
    tokEl.textContent = token.raw;

    const titleEl = document.createElement('h3');
    titleEl.className = 'annotation-title';
    titleEl.textContent = token.title;

    const bodyEl = document.createElement('p');
    bodyEl.className = 'annotation-body';
    bodyEl.textContent = token.detail || token.body || '';

    content.append(tokEl, titleEl, bodyEl);
    li.append(dot, content);
    frag.append(li);
  }
  annotationsEl.replaceChildren(frag);
}

function renderTimeline(tracks) {
  if (!tracks || tracks.length === 0) {
    timelineEl.hidden = true;
    return;
  }
  timelineEl.hidden = false;
  const frag = document.createDocumentFragment();
  const caption = document.createElement('figcaption');
  caption.className = 'visually-hidden';
  caption.textContent = 'Relative caching lifecycle';
  frag.append(caption);

  for (const track of tracks) {
    const row = document.createElement('div');
    row.className = 'timeline-track';

    const scopeEl = document.createElement('span');
    scopeEl.className = 'timeline-scope';
    scopeEl.textContent = track.scope;

    const bar = document.createElement('ol');
    bar.className = 'timeline-bar';
    bar.setAttribute('role', 'list');
    bar.setAttribute('aria-label', `${track.scope} lifecycle phases`);

    for (const seg of track.segments) {
      const li = document.createElement('li');
      li.className = 'timeline-seg';
      li.dataset.kind = seg.kind;
      const tokenIdx = seg.index ?? seg.tokenIndex;
      if (tokenIdx !== null && tokenIdx !== undefined) {
        li.dataset.index = String(tokenIdx);
      }
      li.style.flex = `${seg.weight.toFixed(2)} 1 0%`;
      li.style.setProperty('--seg-start', `${seg.startPct.toFixed(2)}%`);
      li.style.setProperty('--seg-width', `${seg.widthPct.toFixed(2)}%`);

      const labelEl = document.createElement('span');
      labelEl.className = 'timeline-seg-label';
      labelEl.textContent = seg.label;

      const trackEl = document.createElement('span');
      trackEl.className = 'timeline-seg-track';
      trackEl.setAttribute('aria-hidden', 'true');
      const lineEl = document.createElement('span');
      lineEl.className = 'timeline-seg-line';
      trackEl.append(lineEl);

      const tickEl = document.createElement('span');
      tickEl.className = 'timeline-seg-tick';
      if (seg.tick) {
        const sr = document.createElement('span');
        sr.className = 'visually-hidden';
        sr.textContent = 'at ';
        tickEl.append(sr, document.createTextNode(seg.tick));
      }

      li.append(labelEl, trackEl, tickEl);
      bar.append(li);
    }

    row.append(scopeEl, bar);
    frag.append(row);
  }
  timelineEl.replaceChildren(frag);
}

function createDiagnosticIcon(tone) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'cookie-matrix-status-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  if (tone === 'error') {
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', '8');
    circle.setAttribute('cy', '8');
    circle.setAttribute('r', '5.75');
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '8');
    line.setAttribute('y1', '5');
    line.setAttribute('x2', '8');
    line.setAttribute('y2', '8.5');
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', '8');
    dot.setAttribute('cy', '11');
    dot.setAttribute('r', '0.65');
    dot.setAttribute('fill', 'currentColor');
    dot.setAttribute('stroke', 'none');
    svg.append(circle, line, dot);
  } else {
    const tri = document.createElementNS(ns, 'path');
    tri.setAttribute('d', 'M8 2.25 14 13H2L8 2.25Z');
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '8');
    line.setAttribute('y1', '6.25');
    line.setAttribute('x2', '8');
    line.setAttribute('y2', '9.25');
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', '8');
    dot.setAttribute('cy', '11.2');
    dot.setAttribute('r', '0.65');
    dot.setAttribute('fill', 'currentColor');
    dot.setAttribute('stroke', 'none');
    svg.append(tri, line, dot);
  }
  return svg;
}

function renderCookieMatrix(rows) {
  if (!rows || rows.length === 0) {
    cookieMatrixEl.hidden = true;
    cookieMatrixListEl.replaceChildren();
    return;
  }
  cookieMatrixEl.hidden = false;
  const frag = document.createDocumentFragment();
  for (const row of rows) {
    const div = document.createElement('div');
    div.className = 'cookie-matrix-row';
    div.dataset.tone = row.tone;
    if (row.role) {
      div.dataset.role = row.role;
    }
    if (row.tokenIndex !== null && row.tokenIndex !== undefined) {
      div.dataset.index = String(row.tokenIndex);
    }

    const dt = document.createElement('dt');
    dt.className = 'cookie-matrix-label';
    const dot = document.createElement('span');
    dot.className = 'cookie-matrix-dot';
    dot.setAttribute('aria-hidden', 'true');
    dt.append(dot, document.createTextNode(row.label));

    const dd = document.createElement('dd');
    dd.className = 'cookie-matrix-value';
    const valSpan = document.createElement('span');
    valSpan.className = 'cookie-matrix-text';
    valSpan.textContent = row.value;
    dd.append(valSpan);

    if (row.tone === 'warn' || row.tone === 'error') {
      const status = document.createElement('span');
      status.className = 'cookie-matrix-status';
      status.append(
        createDiagnosticIcon(row.tone),
        document.createTextNode(row.tone === 'error' ? 'Error' : 'Warning'),
      );
      dd.append(status);
    }

    div.append(dt, dd);
    frag.append(div);
  }
  cookieMatrixListEl.replaceChildren(frag);
}

function renderRichText(el, text, tokens, { family = 'other' } = {}) {
  el.replaceChildren();
  const parts = tokenizeInlineDirectives(text, {
    family,
    tokens,
    resolveCacheControlRole: CC.getInlineDirectiveRole,
  });
  for (const part of parts) {
    if (part.type === 'text') {
      el.append(document.createTextNode(part.text));
    } else {
      const code = document.createElement('code');
      code.className = 'inline-code';
      code.dataset.role = part.role;
      code.textContent = part.text;
      el.append(code);
    }
  }
}

function renderSynthesis(synthesis, { family = 'other', tokens = [] } = {}) {
  synthesisTextEl.textContent = synthesis.summary || '';

  if (synthesis.bestFor) {
    synthesisUseEl.hidden = false;
    const text = synthesis.bestFor.trim();
    synthesisUseEl.textContent = /^best for\b/i.test(text)
      ? text
      : `Best for ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
  } else {
    synthesisUseEl.hidden = true;
    synthesisUseEl.textContent = '';
  }

  if (synthesis.note) {
    synthesisNoteEl.hidden = false;
    const noteText = synthesis.note.trim();
    const formatted = /^note:/i.test(noteText) ? noteText : `Note: ${noteText}`;
    renderRichText(synthesisNoteEl, formatted, tokens, { family });
    synthesisFactEl.hidden = true;
  } else {
    synthesisNoteEl.hidden = true;
    synthesisNoteEl.textContent = '';
    if (synthesis.fact) {
      synthesisFactEl.hidden = false;
      synthesisFactEl.replaceChildren();
      if (typeof synthesis.fact === 'string') {
        renderRichText(synthesisFactEl, `Fact: ${synthesis.fact}`, tokens, { family });
      } else {
        renderRichText(synthesisFactEl, `Fact: ${synthesis.fact.text || ''}`, tokens, { family });
        if (synthesis.fact.source) {
          const cite = document.createElement('cite');
          cite.className = 'synthesis-fact-source';
          const link = document.createElement('a');
          link.href = 'https://httparchive.org';
          link.rel = 'noopener';
          link.textContent = 'HTTP Archive';
          cite.append(document.createTextNode(' ('), link, document.createTextNode(`, ${CC.ARCHIVE_STATS.label})`));
          synthesisFactEl.append(cite);
        }
      }
    } else {
      synthesisFactEl.hidden = true;
    }
  }
}

// Bracket & ledger layout engine (preserved from app.js)
// TODO(baseline/text-fit): Remove supportsTextFit guard and applyTextFitFallback().
const supportsTextFit =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('text-fit', 'shrink per-line-all 40%');

function applyTextFitFallback() {
  if (supportsTextFit || window.innerWidth < 760) {
    headerEditorEl.style.removeProperty('--text-fit-scale');
    return;
  }
  headerEditorEl.style.removeProperty('--text-fit-scale');
  const available = explainerEl.clientWidth;
  const natural = headerInputEl.scrollWidth;
  if (natural > available && available > 0) {
    const scale = Math.max(0.4, (available - 8) / natural);
    headerEditorEl.style.setProperty('--text-fit-scale', scale.toFixed(4));
  }
}

function layoutDiagram() {
  applyTextFitFallback();
  const n = currentTokens.length;
  const tokenEls = Array.from(headerInputEl.querySelectorAll('.token'));
  const annotationEls = Array.from(annotationsEl.querySelectorAll('.annotation'));

  if (n === 0 || tokenEls.length !== n || annotationEls.length !== n) {
    diagramShellEl.dataset.mode = 'ledger';
    explainerEl.dataset.layout = 'ledger';
    delete diagramShellEl.dataset.positioned;
    diagramShellEl.style.height = '';
    diagramSvgEl.replaceChildren();
    return;
  }

  const isWide = window.innerWidth >= 760;
  const tokenRects = tokenEls.map((el) => el.getBoundingClientRect());
  const singleLine = tokenRects.every((r) => Math.abs(r.top - tokenRects[0].top) < 10);
  const useBrackets = isWide && singleLine && n <= 5;

  if (!useBrackets) {
    diagramShellEl.dataset.mode = 'ledger';
    explainerEl.dataset.layout = 'ledger';
    delete diagramShellEl.dataset.positioned;
    diagramShellEl.style.height = '';
    diagramSvgEl.replaceChildren();
    annotationEls.forEach((el) => {
      el.style.left = '';
      el.style.top = '';
      el.style.width = '';
    });
    return;
  }

  diagramShellEl.dataset.mode = 'brackets';
  explainerEl.dataset.layout = 'brackets';
  const shellRect = diagramShellEl.getBoundingClientRect();
  const shellWidth = shellRect.width;
  const colGap = 16;
  const minColWidth = 148;
  const maxColWidth = n === 1 ? 360 : n === 2 ? 280 : 230;

  const spans = tokenRects.map((rect, i) => {
    const x0 = Math.max(0, rect.left - shellRect.left);
    const x1 = Math.min(shellWidth, rect.right - shellRect.left);
    const mid = (x0 + x1) / 2;
    const desiredWidth = Math.max(minColWidth, Math.min(maxColWidth, Math.max(x1 - x0, 210)));
    return { index: i, role: currentTokens[i].role, x0, x1, mid, colWidth: desiredWidth };
  });

  const placements = spans.map((s) => {
    const preferLeft = s.x1 - s.x0 > s.colWidth ? s.mid - 16 : s.x0;
    return { ...s, left: Math.max(0, Math.min(shellWidth - s.colWidth, preferLeft)) };
  });

  for (let i = 1; i < placements.length; i++) {
    const minLeft = placements[i - 1].left + placements[i - 1].colWidth + colGap;
    if (placements[i].left < minLeft) placements[i].left = minLeft;
  }

  const last = placements[placements.length - 1];
  if (last.left + last.colWidth > shellWidth) {
    last.left = Math.max(0, shellWidth - last.colWidth);
    for (let i = placements.length - 2; i >= 0; i--) {
      const maxLeft = placements[i + 1].left - placements[i].colWidth - colGap;
      if (placements[i].left > maxLeft) placements[i].left = Math.max(0, maxLeft);
    }
  }

  const bracketY = 12;
  const baseStem = 46;
  const stepDelta = n <= 3 ? 28 : 22;
  const svgNS = 'http://www.w3.org/2000/svg';
  diagramSvgEl.replaceChildren();

  const dotYs = placements.map((_, i) => bracketY + baseStem + i * stepDelta);
  placements.forEach((p, i) => {
    const annEl = annotationEls[i];
    annEl.style.width = `${p.colWidth}px`;
    annEl.style.left = `${p.left}px`;
    annEl.style.top = `${dotYs[i] + 14}px`;
  });

  let maxBottom = 0;
  placements.forEach((_, i) => {
    maxBottom = Math.max(maxBottom, dotYs[i] + 14 + annotationEls[i].offsetHeight);
  });

  placements.forEach((p, i) => {
    const dotY = dotYs[i];
    const anchorX = (p.mid >= p.left + 2 && p.mid <= p.left + p.colWidth - 20) ? p.mid : p.left + 4;
    const colorVar = `var(${ROLE_COLORS[p.role] || '--role-unknown'})`;
    const g = document.createElementNS(svgNS, 'g');
    g.setAttribute('class', 'bracket-group');
    g.dataset.index = String(p.index);
    if (currentTokens[i].diagnostic === 'superseded') g.setAttribute('opacity', '0.62');

    const bx0 = Math.round(p.x0) + 0.5;
    const bx1 = Math.round(p.x1) - 0.5;
    const by = bracketY + 0.5;
    const midX = Math.round(p.mid) + 0.5;
    const ax = Math.round(anchorX) + 0.5;

    const bracketPath = document.createElementNS(svgNS, 'path');
    bracketPath.setAttribute('d', `M ${bx0} 0 L ${bx0} ${by} L ${bx1} ${by} L ${bx1} 0`);
    bracketPath.setAttribute('fill', 'none');
    bracketPath.setAttribute('stroke', colorVar);
    bracketPath.setAttribute('stroke-width', '1.25');
    bracketPath.setAttribute('stroke-linecap', 'square');

    const stemPath = document.createElementNS(svgNS, 'path');
    if (Math.abs(midX - ax) > 1.5) {
      const jogY = Math.round(bracketY + (dotY - bracketY) * 0.45) + 0.5;
      stemPath.setAttribute('d', `M ${midX} ${by} L ${midX} ${jogY} L ${ax} ${jogY} L ${ax} ${dotY}`);
    } else {
      stemPath.setAttribute('d', `M ${midX} ${by} L ${midX} ${dotY}`);
    }
    stemPath.setAttribute('fill', 'none');
    stemPath.setAttribute('stroke', colorVar);
    stemPath.setAttribute('stroke-width', '1.25');

    const dot = document.createElementNS(svgNS, 'circle');
    dot.setAttribute('cx', String(ax));
    dot.setAttribute('cy', String(dotY));
    dot.setAttribute('r', '3.1');
    dot.setAttribute('fill', colorVar);

    g.append(bracketPath, stemPath, dot);
    diagramSvgEl.appendChild(g);
  });

  const finalHeight = Math.max(210, Math.ceil(maxBottom));
  diagramSvgEl.setAttribute('height', String(finalHeight));
  diagramShellEl.style.height = `${finalHeight}px`;
  diagramShellEl.dataset.positioned = 'true';
}

function scheduleLayout() {
  if (layoutRafId !== null) cancelAnimationFrame(layoutRafId);
  layoutRafId = requestAnimationFrame(() => {
    layoutRafId = null;
    layoutDiagram();
  });
}

function setActiveIndex(index) {
  if (index === null || index === undefined) {
    delete explainerEl.dataset.activeIndex;
  } else {
    explainerEl.dataset.activeIndex = String(index);
  }
  const idxStr = String(index);
  headerInputEl.querySelectorAll('.token').forEach((el) => { el.dataset.active = String(el.dataset.index === idxStr); });
  annotationsEl.querySelectorAll('.annotation').forEach((el) => { el.dataset.active = String(el.dataset.index === idxStr); });
  diagramSvgEl.querySelectorAll('.bracket-group').forEach((el) => { el.dataset.active = String(el.dataset.index === idxStr); });
  timelineEl.querySelectorAll('.timeline-seg').forEach((el) => { el.dataset.active = String(el.dataset.index === idxStr); });
  cookieMatrixListEl.querySelectorAll('.cookie-matrix-row').forEach((el) => { el.dataset.active = String(el.dataset.index === idxStr); });
}

function buildShareUrl() {
  const url = new URL(window.location.origin);
  let redacted = false;

  if (state.mode === 'multi') {
    const safe = redactHeaderEntries(state.entries);
    redacted = safe.redactedCount > 0;
    const serialized = serializeHttpHeaders(safe.entries, state.statusLine);
    const groupEntries = getEntriesInGroup(state.activeGroup);
    const activeIdx = Math.max(0, groupEntries.findIndex((e) => e.id === state.activeEntryId));
    const hashParams = new URLSearchParams();
    hashParams.set('g', state.activeGroup);
    if (activeIdx > 0) hashParams.set('i', String(activeIdx));
    hashParams.set('b', encodeBase64Url(serialized));
    url.pathname = '/';
    url.hash = hashParams.toString();
    return { url, redacted };
  }

  const entry = getActiveEntry();
  const safeSingle = redactHeaderEntries([entry]);
  const val = safeSingle.entries[0].value.trim();
  redacted = safeSingle.redactedCount > 0;

  if (HEADER_TO_PATH[entry.name]) {
    url.pathname = HEADER_TO_PATH[entry.name];
    if (val && val !== HEADER_DEFAULTS[entry.name]) {
      url.searchParams.set('v', val);
    }
  } else {
    url.pathname = '/';
    url.searchParams.set('h', entry.name);
    if (val) url.searchParams.set('v', val);
  }

  return { url, redacted };
}

function syncUrl({ immediate = false, historyMode = 'replace' } = {}) {
  clearTimeout(urlSyncTimer);
  if (historyMode === 'none') return;
  const apply = () => {
    const { url } = buildShareUrl();
    const nextHref = url.toString();
    if (nextHref === window.location.href) return;
    if (historyMode === 'push') {
      history.pushState(null, '', nextHref);
    } else {
      history.replaceState(null, '', nextHref);
    }
  };
  if (immediate || historyMode === 'push') {
    apply();
    return;
  }
  urlSyncTimer = setTimeout(apply, 120);
}

function renderActive({
  syncUrl: shouldSync = false,
  immediateUrl = false,
  historyMode = 'replace',
  preserveSelection = false,
} = {}) {
  const entry = getActiveEntry();
  const savedSel = preserveSelection && document.activeElement === headerInputEl
    ? getSelectionOffsets(headerInputEl)
    : null;

  brandNameEl.textContent = entry.canonicalName;
  headerInputLabelEl.textContent = `${entry.canonicalName} header value`;
  headerInputEl.dataset.placeholder = HEADER_DEFAULTS[entry.name] || 'Enter header value';
  document.title = state.mode === 'multi'
    ? `HTTP Headers (${state.entries.length}) · Powered by Capo`
    : `${entry.canonicalName} explainer · Powered by Capo`;

  headerSwitcherEl.querySelectorAll('[data-switch-header]').forEach((btn) => {
    btn.setAttribute('aria-current', String(state.mode === 'single' && btn.dataset.switchHeader === entry.name));
  });
  const multiSampleBtn = headerSwitcherEl.querySelector('[data-switch-action="multi-sample"]');
  if (multiSampleBtn) {
    multiSampleBtn.setAttribute('aria-current', String(state.mode === 'multi'));
  }

  renderMultiHeaderBar();

  const analysis = analyzeEntry(entry);
  currentTokens = analysis.tokens;

  renderKeyRoles(analysis.roles);
  renderTokensIntoInput(analysis.segments);
  headerInputEl.setAttribute(
    'aria-invalid',
    String(analysis.tokens.some((t) => t.invalid || t.diagnostic === 'error')),
  );

  if (savedSel && document.activeElement === headerInputEl) {
    setSelectionOffsets(headerInputEl, savedSel.anchor, savedSel.focus);
  }

  renderAnnotations(analysis.tokens);
  renderSynthesis(analysis.synthesis, { family: analysis.family, tokens: analysis.tokens });
  renderTimeline(analysis.timeline);
  renderCookieMatrix(analysis.cookieMatrix);
  renderPresetsForHeader(entry);

  scheduleLayout();
  if (shouldSync) syncUrl({ immediate: immediateUrl, historyMode });
}

function loadRawBlock(rawText, {
  syncUrl: shouldSync = true,
  historyMode = 'push',
  group = null,
  index = 0,
} = {}) {
  const current = getActiveEntry();
  const parsed = parseRawHttpHeaders(rawText, { defaultHeader: current ? current.name : 'cache-control' });
  state.mode = parsed.mode;
  state.statusLine = parsed.statusLine;
  state.entries = parsed.entries;

  const targetGroup = group && parsed.entries.some((e) => e.group === group)
    ? group
    : parsed.entries[0].group;
  const groupEntries = parsed.entries.filter((e) => e.group === targetGroup);
  const clampedIdx = Math.max(0, Math.min(groupEntries.length - 1, Number(index) || 0));
  const targetEntry = groupEntries[clampedIdx] || parsed.entries[0];

  state.activeGroup = targetGroup;
  state.activeEntryId = targetEntry.id;
  clearHistory();
  recordHistory(targetEntry.value, { anchor: targetEntry.value.length, focus: targetEntry.value.length });
  renderActive({ syncUrl: shouldSync, immediateUrl: true, historyMode });
}

function switchToSingleHeader(headerName, valueOverride = null, { historyMode = 'push', syncUrl: shouldSync = true } = {}) {
  const lower = headerName.toLowerCase();
  const value = valueOverride !== null ? valueOverride : (HEADER_DEFAULTS[lower] || '');
  state.mode = 'single';
  state.statusLine = null;
  state.entries = [{
    id: `${lower}-0`,
    name: lower,
    canonicalName: canonicalHeaderName(lower),
    value,
    group: classifyHeaderGroup(lower),
  }];
  state.activeGroup = state.entries[0].group;
  state.activeEntryId = state.entries[0].id;
  clearHistory();
  recordHistory(value, { anchor: value.length, focus: value.length });
  renderActive({ syncUrl: shouldSync, immediateUrl: true, historyMode });
  announce(`Switched to ${canonicalHeaderName(lower)}.`);
}

function clearRawDialogError() {
  if (!rawDialogErrorEl) return;
  rawDialogErrorEl.hidden = true;
  rawDialogErrorEl.textContent = '';
  rawDialogInputEl.setAttribute('aria-invalid', 'false');
  rawDialogInputEl.setAttribute('aria-describedby', 'raw-dialog-hint');
}

// TODO(baseline/overlay): Remove canTransitionDisplay(), supportsTopLayerExit(), and closeTopLayer() exit fallback.
let cachedDisplayTransitionSupport;
function canTransitionDisplay() {
  if (cachedDisplayTransitionSupport !== undefined) return cachedDisplayTransitionSupport;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedDisplayTransitionSupport = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedDisplayTransitionSupport;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeTopLayer(dialog) {
  if (!dialog.open) return;
  if (!supportsTopLayerExit()) {
    if (dialog.hasAttribute('data-closing')) return;
    dialog.setAttribute('data-closing', '');
    const animations = typeof dialog.getAnimations === 'function'
      ? dialog.getAnimations({ subtree: true })
      : [];
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 400)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  dialog.close();
}

function openRawDialog() {
  clearRawDialogError();
  rawDialogEl.removeAttribute('data-closing');
  rawDialogInputEl.value = serializeHttpHeaders(state.entries, state.statusLine);
  rawDialogEl.showModal();
}

// TODO(baseline/anchor-positioning): Remove positionPopoverFallback() and toggle/resize positioning listeners.
function positionPopoverFallback(popover, trigger, { alignEnd = false, offset = 8 } = {}) {
  if (supportsPositionArea || !popover || !trigger) return;
  const tRect = trigger.getBoundingClientRect();
  const pRect = popover.getBoundingClientRect();
  const pad = 12;
  const maxTop = window.innerHeight - pRect.height - pad;
  let top = tRect.bottom + offset;
  if (top > maxTop && tRect.top - offset - pRect.height >= pad) {
    top = tRect.top - offset - pRect.height;
  } else {
    top = Math.max(pad, Math.min(top, maxTop));
  }
  let left = alignEnd ? tRect.right - pRect.width : tRect.left;
  left = Math.max(pad, Math.min(left, window.innerWidth - pRect.width - pad));
  popover.style.top = `${Math.round(top)}px`;
  popover.style.left = `${Math.round(left)}px`;
  popover.style.right = 'auto';
}

if (!supportsPositionArea) {
  headerSwitcherEl?.addEventListener('toggle', (e) => {
    if (e.newState === 'open') {
      requestAnimationFrame(() => positionPopoverFallback(headerSwitcherEl, headerSwitcherBtnEl, { alignEnd: false, offset: 6 }));
    }
  });
  colorKeyEl?.addEventListener('toggle', (e) => {
    if (e.newState === 'open') {
      requestAnimationFrame(() => positionPopoverFallback(colorKeyEl, keyBtnEl, { alignEnd: true, offset: 8 }));
    }
  });
  window.addEventListener('resize', () => {
    if (headerSwitcherEl?.matches(':popover-open')) {
      positionPopoverFallback(headerSwitcherEl, headerSwitcherBtnEl, { alignEnd: false, offset: 6 });
    }
    if (colorKeyEl?.matches(':popover-open')) {
      positionPopoverFallback(colorKeyEl, keyBtnEl, { alignEnd: true, offset: 8 });
    }
  });
}

// Header switcher popup menu (MWG menu + focusgroup)
let pointerOpeningSwitcher = false;

headerSwitcherBtnEl?.addEventListener('pointerdown', () => {
  pointerOpeningSwitcher = true;
});

headerSwitcherBtnEl?.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown') return;
  e.preventDefault();
  pointerOpeningSwitcher = false;
  if (headerSwitcherEl.matches(':popover-open')) {
    const first = headerSwitcherMenuEl?.querySelector('button:not(:disabled)');
    first?.focus();
  } else {
    headerSwitcherBtnEl.click();
  }
});

headerSwitcherEl.addEventListener('toggle', (e) => {
  const isOpen = e.newState === 'open';
  headerSwitcherBtnEl?.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    if (!pointerOpeningSwitcher) {
      const targetItem =
        headerSwitcherMenuEl?.querySelector('button[aria-current="true"]:not(:disabled)') ||
        headerSwitcherMenuEl?.querySelector('button:not(:disabled)');
      targetItem?.focus();
    }
    pointerOpeningSwitcher = false;
  }
});

headerSwitcherEl.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    if (typeof headerSwitcherEl.hidePopover === 'function') {
      try { headerSwitcherEl.hidePopover(); } catch {}
    }
  }
});

// TODO(baseline/focusgroup): Remove manual menu ARIA roles and arrow-key fallback.
if (!supportsFocusGroup && headerSwitcherMenuEl) {
  headerSwitcherMenuEl.setAttribute('role', 'menu');
  headerSwitcherMenuEl.querySelectorAll('button:not([role])').forEach((item) => {
    item.setAttribute('role', 'menuitem');
  });
  headerSwitcherMenuEl.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(headerSwitcherMenuEl.querySelectorAll('button'))
      .filter((item) => !item.disabled && item.getAttribute('aria-disabled') !== 'true');
    const current = items.indexOf(document.activeElement);
    if (current < 0 || items.length === 0) return;
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    event.preventDefault();
    event.stopImmediatePropagation();
    items[next].focus({ preventScroll: true });
  }, true);
}

headerSwitcherEl.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (typeof headerSwitcherEl.hidePopover === 'function') {
    try { headerSwitcherEl.hidePopover(); } catch {}
  }
  if (btn.dataset.switchHeader) {
    const targetName = btn.dataset.switchHeader.toLowerCase();
    // Preserve pasted multi-header block when selecting a header that already exists in it
    if (state.mode === 'multi') {
      const existing = state.entries.find((item) => item.name.toLowerCase() === targetName);
      if (existing) {
        state.activeGroup = existing.group;
        state.activeEntryId = existing.id;
        renderActive({ syncUrl: true, historyMode: 'push' });
        announce(`Focused ${existing.canonicalName} in multi-header response.`);
        return;
      }
    }
    // Preserve custom edits when re-selecting the already-active header in single mode
    if (state.mode === 'single' && getActiveEntry().name.toLowerCase() === targetName) {
      announce(`${getActiveEntry().canonicalName} is already active.`);
      return;
    }
    switchToSingleHeader(targetName);
  } else if (btn.dataset.switchAction === 'multi-sample') {
    loadRawBlock(SAMPLE_MULTI_RESPONSE, { syncUrl: true, historyMode: 'push' });
    announce('Loaded multi-header HTTP response example.');
  } else if (btn.dataset.switchAction === 'open-raw') {
    openRawDialog();
  }
});

// Top-bar Paste block / Edit raw button
rawBtnEl.addEventListener('click', openRawDialog);

// Raw dialog wiring (MWG dialog, light-dismiss-a-dialog, animate-to-from-top-layer)
rawDialogCloseEl.addEventListener('click', () => closeTopLayer(rawDialogEl));
rawDialogCancelEl.addEventListener('click', () => closeTopLayer(rawDialogEl));
rawDialogEl.addEventListener('cancel', (event) => {
  if (!supportsTopLayerExit()) {
    event.preventDefault();
    closeTopLayer(rawDialogEl);
  }
});
rawDialogEl.addEventListener('close', () => {
  rawDialogEl.returnValue = '';
});
rawDialogInputEl.addEventListener('input', () => {
  if (rawDialogInputEl.value.trim()) clearRawDialogError();
});
rawDialogInputEl.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    rawDialogFormEl.requestSubmit();
  }
});
rawDialogSampleEl.addEventListener('click', () => {
  clearRawDialogError();
  rawDialogInputEl.value = SAMPLE_MULTI_RESPONSE;
  rawDialogInputEl.focus();
});
rawDialogFormEl.addEventListener('submit', (e) => {
  const text = rawDialogInputEl.value.trim();
  if (!text) {
    e.preventDefault();
    if (rawDialogErrorEl) {
      rawDialogErrorEl.textContent = 'Paste at least one HTTP header line before inspecting.';
      rawDialogErrorEl.hidden = false;
      rawDialogInputEl.setAttribute('aria-invalid', 'true');
      rawDialogInputEl.setAttribute('aria-describedby', 'raw-dialog-error raw-dialog-hint');
    }
    rawDialogInputEl.focus();
    return;
  }
  clearRawDialogError();
  loadRawBlock(text, { syncUrl: true, historyMode: 'push' });
  announce(`Parsed ${state.entries.length} HTTP header${state.entries.length === 1 ? '' : 's'}.`);
});

// TODO(baseline/dialog-closedby): Remove pointerdown/pointerup backdrop light-dismiss fallback.
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutsideDialog = (event, dialog) => {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  };
  let pressedOutside = false;
  rawDialogEl.addEventListener('pointerdown', (event) => {
    pressedOutside = isOutsideDialog(event, rawDialogEl);
  });
  rawDialogEl.addEventListener('pointerup', (event) => {
    if (pressedOutside && isOutsideDialog(event, rawDialogEl)) {
      closeTopLayer(rawDialogEl);
    }
    pressedOutside = false;
  });
}

// Group tabs, focusgroup/roving tabindex, exit button, and in-group pager
function selectGroupTab(groupId, { focusTab = false, historyMode = 'push' } = {}) {
  const entries = getEntriesInGroup(groupId);
  if (entries.length === 0) return;
  state.activeGroup = groupId;
  state.activeEntryId = entries[0].id;
  renderActive({ syncUrl: true, historyMode });
  const groupMeta = HEADER_GROUPS.find((g) => g.id === groupId);
  const groupLabel = groupMeta ? groupMeta.label : groupId;
  announce(`Switched to ${groupLabel} group (${entries.length} header${entries.length === 1 ? '' : 's'}). Showing ${entries[0].canonicalName}.`);
  const tabEl = document.getElementById(`group-tab-${groupId}`);
  if (focusTab && tabEl) tabEl.focus();
}

groupTabsEl.addEventListener('click', (e) => {
  const tab = e.target.closest('.group-tab[data-group]');
  if (!tab) return;
  selectGroupTab(tab.dataset.group, { focusTab: false, historyMode: 'push' });
});

if (supportsFocusGroup) {
  groupTabsEl.addEventListener('focusin', (e) => {
    const tab = e.target.closest('.group-tab[data-group]');
    if (!tab || tab.dataset.group === state.activeGroup) return;
    selectGroupTab(tab.dataset.group, { focusTab: false, historyMode: 'replace' });
  });
} else {
  // TODO(baseline/focusgroup): Remove manual ArrowLeft/ArrowRight/Home/End roving tabindex handler.
  groupTabsEl.addEventListener('keydown', (e) => {
    const tabs = Array.from(groupTabsEl.querySelectorAll('.group-tab[data-group]'));
    if (tabs.length === 0) return;
    const currentIdx = tabs.indexOf(e.target.closest('.group-tab[data-group]'));
    if (currentIdx === -1) return;

    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    else return;

    e.preventDefault();
    selectGroupTab(tabs[nextIdx].dataset.group, { focusTab: true, historyMode: 'replace' });
  });
}

multiExitBtnEl?.addEventListener('click', () => {
  const active = getActiveEntry();
  const target = HEADER_DEFAULTS[active.name] ? active.name : 'cache-control';
  switchToSingleHeader(target, active.name === target ? active.value : HEADER_DEFAULTS[target], { historyMode: 'push' });
});

function stepPager(delta) {
  if (state.mode !== 'multi') return;
  const groupEntries = getEntriesInGroup(state.activeGroup);
  const idx = groupEntries.findIndex((e) => e.id === state.activeEntryId);
  const nextIdx = idx + delta;
  if (nextIdx >= 0 && nextIdx < groupEntries.length) {
    state.activeEntryId = groupEntries[nextIdx].id;
    renderActive({ syncUrl: true, historyMode: 'push' });
    const label = getEntryDisplayLabel(groupEntries[nextIdx], groupEntries);
    announce(`Showing ${label}, ${nextIdx + 1} of ${groupEntries.length}.`);
  }
}

pagerPrevEl.addEventListener('click', () => {
  if (pagerPrevEl.getAttribute('aria-disabled') === 'true') return;
  stepPager(-1);
});
pagerNextEl.addEventListener('click', () => {
  if (pagerNextEl.getAttribute('aria-disabled') === 'true') return;
  stepPager(1);
});

pagerSiblingsEl?.addEventListener('click', (e) => {
  const chip = e.target.closest('.pager-sibling-btn[data-entry-id]');
  if (!chip) return;
  const groupEntries = getEntriesInGroup(state.activeGroup);
  const idx = groupEntries.findIndex((item) => item.id === chip.dataset.entryId);
  if (idx === -1) return;
  state.activeEntryId = groupEntries[idx].id;
  renderActive({ syncUrl: true, historyMode: 'push' });
  const label = getEntryDisplayLabel(groupEntries[idx], groupEntries);
  announce(`Showing ${label}, ${idx + 1} of ${groupEntries.length}.`);
});

// Presets & Random dice
presetsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.preset-btn');
  if (!btn) return;
  if (btn.dataset.switchHeader) {
    switchToSingleHeader(btn.dataset.switchHeader, null, { historyMode: 'push' });
    return;
  }
  if (btn.dataset.switchAction === 'multi-sample') {
    loadRawBlock(SAMPLE_MULTI_RESPONSE, { syncUrl: true, historyMode: 'push' });
    return;
  }
  if (btn.dataset.switchAction === 'open-raw') {
    openRawDialog();
    return;
  }
  if (btn.dataset.switchAction === 'exit-multi') {
    const active = getActiveEntry();
    const target = HEADER_DEFAULTS[active.name] ? active.name : 'cache-control';
    switchToSingleHeader(target, active.name === target ? active.value : HEADER_DEFAULTS[target], { historyMode: 'push' });
    return;
  }
  if (btn.dataset.value !== undefined) {
    const entry = getActiveEntry();
    entry.value = btn.dataset.value;
    recordHistory(entry.value, { anchor: entry.value.length, focus: entry.value.length });
    renderActive({ syncUrl: true, historyMode: 'replace' });
    announce(`Loaded preset: ${btn.textContent}`);
  }
});

function renderDiePips(face) {
  if (!diceIconEl || !dicePipsEl) return;
  const coords = CC.DICE_PIPS[face] || CC.DICE_PIPS[5];
  const svgNS = 'http://www.w3.org/2000/svg';
  dicePipsEl.replaceChildren(...coords.map(([cx, cy]) => {
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', '0.9');
    return c;
  }));
  diceIconEl.dataset.face = String(face);
}

randomBtnEl?.addEventListener('click', () => {
  const entry = getActiveEntry();
  const picker = getRandomPickerForHeader(entry.name);
  if (!picker) return;

  const nextFace = CC.nextDieFace(currentDieFace);
  currentDieFace = nextFace;
  clearTimeout(diceSwapTimer);
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    renderDiePips(nextFace);
  } else if (diceIconEl) {
    diceIconEl.style.setProperty('--dice-spin-dir', Math.random() < 0.5 ? '1' : '-1');
    diceIconEl.classList.remove('is-rolling');
    void diceIconEl.getBoundingClientRect();
    diceIconEl.classList.add('is-rolling');
    diceSwapTimer = setTimeout(() => { renderDiePips(nextFace); }, 140);
  }
  const picked = picker(entry.value);
  entry.value = picked;
  recordHistory(picked, { anchor: picked.length, focus: picked.length });
  renderActive({ syncUrl: true });
  announce(`Loaded ${entry.canonicalName} example: ${picked}`);
});

if (diceIconEl) {
  diceIconEl.addEventListener('animationend', (e) => {
    if (e.animationName === 'dice-roll') {
      diceIconEl.classList.remove('is-rolling');
    }
  });
}

// Inline editor events (including smart multi-line paste!)
headerInputEl.addEventListener('compositionstart', () => { isComposing = true; });
headerInputEl.addEventListener('compositionend', () => {
  isComposing = false;
  const entry = getActiveEntry();
  entry.value = getHeaderValue();
  recordHistory(entry.value, getSelectionOffsets(headerInputEl));
  renderActive({ syncUrl: true, preserveSelection: true });
});

headerInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    if (e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.altKey) {
    const key = e.key.toLowerCase();
    if (key === 'b' || key === 'i' || key === 'u') e.preventDefault();
  }
});

headerInputEl.addEventListener('paste', (e) => {
  e.preventDefault();
  const rawPasted = e.clipboardData?.getData('text/plain') || '';
  const trimmed = rawPasted.trim();

  // If the user pastes a multi-line HTTP block or a named header (e.g. "Set-Cookie: ..."), handle automatically!
  const looksMulti = trimmed.includes('\n') && /^([A-Za-z][A-Za-z0-9-]*\s*:|HTTP\/\d)/im.test(trimmed);
  const namedMatch = !trimmed.includes('\n') && /^([A-Za-z][A-Za-z0-9-]*)\s*:\s*(.*)$/.exec(trimmed);
  if (looksMulti) {
    loadRawBlock(trimmed, { syncUrl: true });
    announce(`Parsed ${state.entries.length} HTTP headers from pasted block.`);
    return;
  }
  if (namedMatch && !trimmed.slice(0, trimmed.indexOf(':')).includes('=')) {
    const pastedName = namedMatch[1].toLowerCase();
    const pastedVal = namedMatch[2].trim();
    if (state.mode === 'single' && pastedName !== getActiveEntry().name) {
      switchToSingleHeader(pastedName, pastedVal);
      return;
    }
  }

  const pasted = rawPasted.replace(/[\r\n]+/g, ' ');
  const cur = getHeaderValue();
  const sel = getSelectionOffsets(headerInputEl);
  const start = sel ? Math.min(sel.anchor, sel.focus) : cur.length;
  const end = sel ? Math.max(sel.anchor, sel.focus) : cur.length;
  const next = cur.slice(0, start) + pasted + cur.slice(end);
  const caret = start + pasted.length;
  const entry = getActiveEntry();
  entry.value = next;
  recordHistory(next, { anchor: caret, focus: caret });
  renderActive({ syncUrl: true, preserveSelection: false });
  setSelectionOffsets(headerInputEl, caret, caret);
});

headerInputEl.addEventListener('input', (e) => {
  if (e.isComposing || isComposing) return;
  const entry = getActiveEntry();
  entry.value = getHeaderValue();
  recordHistory(entry.value, getSelectionOffsets(headerInputEl), { coalesce: true });
  renderActive({ syncUrl: true, preserveSelection: true });
});

// Suppress focus ring on pointer-initiated focus (browsers always match :focus-visible on editable text)
let pendingPointerFocus = false;

headerEditorEl.addEventListener('pointerdown', () => {
  pendingPointerFocus = true;
  if (document.activeElement === headerInputEl) {
    headerInputEl.dataset.pointerFocus = 'true';
  }
});

window.addEventListener('pointerup', () => {
  if (pendingPointerFocus) {
    setTimeout(() => { pendingPointerFocus = false; }, 0);
  }
});

window.addEventListener('pointercancel', () => {
  pendingPointerFocus = false;
});

headerInputEl.addEventListener('focus', () => {
  if (pendingPointerFocus) {
    headerInputEl.dataset.pointerFocus = 'true';
    pendingPointerFocus = false;
  } else {
    delete headerInputEl.dataset.pointerFocus;
  }
});

headerInputEl.addEventListener('blur', () => {
  delete headerInputEl.dataset.pointerFocus;
});

// Prevent clicking bare page/stage padding from resolving a caret into the contenteditable
const bareBackgrounds = new Set(
  [document.documentElement, document.body, pageEl, mainEl, explainerEl].filter(Boolean),
);
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !bareBackgrounds.has(e.target)) return;
  e.preventDefault();
  if (document.activeElement === headerInputEl) {
    headerInputEl.blur();
  }
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) {
    selection.removeAllRanges();
  }
});

// Allow clicking anywhere on the header editor padding to focus input
headerEditorEl.addEventListener('click', (e) => {
  if (e.target !== headerInputEl && !headerInputEl.contains(e.target)) {
    if (e.detail !== 0) {
      pendingPointerFocus = true;
    }
    headerInputEl.focus();
  }
});

// Keyboard shortcuts: Cmd/Ctrl+K to edit, Cmd/Ctrl+Z undo/redo
document.addEventListener('keydown', (e) => {
  pendingPointerFocus = false;
  if (e.defaultPrevented || e.isComposing) return;
  const mod = e.metaKey || e.ctrlKey;
  if (!mod || e.altKey) return;
  const key = e.key.toLowerCase();
  if (!e.shiftKey && key === 'k') {
    e.preventDefault();
    headerInputEl.focus();
    selectAllHeader();
    return;
  }
  const target = e.target;
  const inHeaderInput = target === headerInputEl || (target instanceof Node && headerInputEl.contains(target));
  const inOtherEditable = !inHeaderInput && target instanceof Element && (target.matches('input, textarea, select') || target.isContentEditable);
  if (inOtherEditable) return;
  if (key === 'z' && !e.shiftKey) {
    if (undoHistory()) e.preventDefault();
  } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
    if (redoHistory()) e.preventDefault();
  }
});

// Copy link with automatic secret redaction
const copyTimers = new WeakMap();
let lastCopyMessage = '';

function reportCopy(button, ok, label = null) {
  const tip = button.nextElementSibling;
  const wasShowing = button.hasAttribute('data-copied') || button.hasAttribute('data-failed');
  clearTimeout(copyTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');

  let message = ok ? (label || 'Copied') : 'Copy failed';
  if (message === lastCopyMessage) message += '\u200B';
  lastCopyMessage = message;

  if (!wasShowing) {
    tip.textContent = '';
    void button.offsetWidth;
  }
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  requestAnimationFrame(() => { tip.textContent = message; });

  copyTimers.set(button, setTimeout(() => {
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    tip.textContent = '';
  }, 2200));
}

function encodeBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(b64) {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function copyShareLink(button) {
  const { url, redacted } = buildShareUrl();

  try {
    await navigator.clipboard.writeText(url.toString());
    reportCopy(button, true, redacted ? 'Copied (redacted)' : 'Copied');
  } catch {
    reportCopy(button, false);
  }
}

if ('CommandEvent' in window) {
  document.addEventListener('command', (event) => {
    if (event.command === '--copy-link') copyShareLink(event.source);
  }, true);
} else {
  // TODO(baseline/invoker-commands): Remove click fallback branch and listen only to CommandEvent.
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    const button = event.target.closest('button[command="--copy-link"]');
    if (button) copyShareLink(button);
  });
}

// Delegated hover sync across annotations, timeline, and cookie matrix
for (const container of [annotationsEl, timelineEl, cookieMatrixListEl]) {
  container.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const item = e.target.closest('[data-index]');
    if (item) setActiveIndex(Number(item.dataset.index));
  });
  container.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    const item = e.target.closest('[data-index]');
    if (item && (!e.relatedTarget || !item.contains(e.relatedTarget))) {
      setActiveIndex(null);
    }
  });
}

// Relayout on resize and font load
let lastObservedWidth = explainerEl.clientWidth;
new ResizeObserver((entries) => {
  const nextWidth = Math.round(entries[0].contentRect.width);
  if (nextWidth !== lastObservedWidth) {
    lastObservedWidth = nextWidth;
    scheduleLayout();
  }
}).observe(explainerEl);
window.addEventListener('resize', scheduleLayout);
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(scheduleLayout);
}

// TODO(baseline/popover): Remove conditional @oddbird/popover-polyfill loader.
if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  const s = document.createElement('script');
  s.type = 'module';
  s.src = 'https://unpkg.com/@oddbird/popover-polyfill@0.7.0/dist/popover.min.js';
  s.integrity = 'sha384-4ajxWN/BMk6RM21IEglrf+K1CO1ORCeIiqR2Bdjk47bpiDRKCzilaXG8ldul3GzL';
  s.crossOrigin = 'anonymous';
  document.head.appendChild(s);
}

// Restore state from URL (shared by initial bootstrap, popstate, and hashchange)
function restoreStateFromUrl({ isInitial = false } = {}) {
  const params = new URLSearchParams(window.location.search);
  const rawHash = (window.location.hash || '').replace(/^#/, '');
  const hashParams = new URLSearchParams(rawHash);
  const hashBlock = hashParams.get('b');
  const normPath = (window.location.pathname.replace(/\/+$/, '') || '/').toLowerCase();
  const pathHeader = PATH_TO_HEADER[normPath];
  const paramHeader = params.get('h');
  const paramValue = params.get('v');

  if (hashBlock) {
    try {
      const decoded = decodeBase64Url(hashBlock);
      loadRawBlock(decoded, {
        syncUrl: false,
        historyMode: 'none',
        group: hashParams.get('g'),
        index: Number(hashParams.get('i') || 0),
      });
    } catch {
      renderActive({ syncUrl: false, historyMode: 'none' });
    }
  } else if (pathHeader || paramHeader) {
    const targetHeader = (paramHeader || pathHeader).toLowerCase();
    const initialVal = paramValue !== null ? paramValue : (HEADER_DEFAULTS[targetHeader] || '');
    switchToSingleHeader(targetHeader, initialVal, { syncUrl: false, historyMode: 'none' });
  } else if (paramValue && paramValue !== CC.DEFAULT_HEADER) {
    loadRawBlock(paramValue, { syncUrl: false, historyMode: 'none' });
  } else if (isInitial) {
    // Hydrate pre-rendered default Cache-Control plate without DOM thrash
    const { tokens } = CC.parseHeader(CC.DEFAULT_HEADER);
    CC.markDiagnostics(tokens);
    currentTokens = tokens;
    recordHistory(CC.DEFAULT_HEADER, { anchor: CC.DEFAULT_HEADER.length, focus: CC.DEFAULT_HEADER.length });
    scheduleLayout();
  } else {
    switchToSingleHeader('cache-control', CC.DEFAULT_HEADER, { syncUrl: false, historyMode: 'none' });
  }
}

window.addEventListener('popstate', () => restoreStateFromUrl({ isInitial: false }));
window.addEventListener('hashchange', () => restoreStateFromUrl({ isInitial: false }));

// Bootstrap from URL (hash multi-header block, path route, or ?h=&v= query)
try {
  restoreStateFromUrl({ isInitial: true });
} finally {
  delete document.documentElement.dataset.customLoading;
}

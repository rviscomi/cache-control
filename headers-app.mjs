/**
 * Unified HTTP Headers Explainer UI controller (Typographic Syntax Plate).
 * Consumes the unified header registry and analyzers in ./lib/.
 */

import {
  CANONICAL_HEADER_NAMES,
  HEADER_GROUPS,
  canonicalHeaderName,
  classifyHeaderGroup,
  parseRawHttpHeaders,
  serializeHttpHeaders,
  validateRawHeaderInput,
} from './lib/http-parser.mjs';
import {
  DEFAULT_HEADER,
  ARCHIVE_STATS,
  DICE_PIPS,
  nextDieFace,
  createRandomHeaderPicker,
} from './lib/cache-control.mjs';
import {
  HEADER_DEFAULTS,
  CACHE_CONTROL_LIKE,
  getHeaderDescriptor,
  analyzeHeader,
} from './lib/headers.mjs';
import { analyzeResponseInterplay, shouldSuppressPlateNote } from './lib/interplay.mjs';
import { tokenizeInlineDirectives, tokenizeInterplayMessage } from './lib/rich-text.mjs';
import { buildAppUrl, parseAppUrl } from './lib/url-state.mjs';
import { createEntryHistoryStore } from './lib/session-state.mjs';
import { resolveColumnPlacements } from './lib/bracket-layout.mjs';
import {
  getHeaderQuickFix,
  getInterplayQuickFix,
  planBatchResponseFixes,
} from './lib/quick-fixes.mjs';
import {
  getTimelineHorizonSeconds,
  pctToSimulatedTime,
  secondsToTrackPct,
  describeTracksAtTime,
} from './lib/timeline-sim.mjs';
import {
  summarizeResponseHealth,
  entryMatchesSearch,
  buildMarkdownAudit,
} from './lib/response-report.mjs';
import { formatShortDuration } from './lib/duration.mjs';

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

const SAMPLE_REDIRECT_CHAIN = [
  'HTTP/1.1 301 Moved Permanently',
  'Location: https://www.example.com/app',
  'Cache-Control: public, max-age=86400',
  'Strict-Transport-Security: max-age=31536000; includeSubDomains; preload',
  '',
  'HTTP/2 302 Found',
  'location: https://www.example.com/en/app',
  'cache-control: private, no-cache',
  'set-cookie: locale=en-US; Path=/; Max-Age=2592000; Secure; SameSite=Lax',
  '',
  'HTTP/2 200',
  'cache-control: public, max-age=3600, stale-while-revalidate=86400',
  'age: 920',
  'vary: Accept-Encoding',
  'strict-transport-security: max-age=31536000; includeSubDomains; preload',
  'content-security-policy: default-src \'self\'; object-src \'none\'; frame-ancestors \'none\'',
  'x-content-type-options: nosniff',
  'referrer-policy: strict-origin-when-cross-origin',
].join('\n');

const SAMPLE_SECURITY_AUDIT = [
  'HTTP/2 200',
  'cache-control: no-store, max-age=600, must-revalidate',
  'age: 45',
  'pragma: no-cache',
  'strict-transport-security: max-age=31536000; includeSubDomains',
  'set-cookie: sid=9f86d081884c7d65; Path=/; HttpOnly; SameSite=Lax',
  'content-security-policy: default-src self; script-src \'self\' \'unsafe-inline\'; frame-ancestors \'self\'',
  'x-frame-options: DENY',
  'cross-origin-embedder-policy: require-corp',
  'referrer-policy: unsafe-url',
].join('\n');

const RAW_SAMPLES = Object.freeze({
  default: SAMPLE_MULTI_RESPONSE,
  redirect: SAMPLE_REDIRECT_CHAIN,
  security: SAMPLE_SECURITY_AUDIT,
});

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
const headerSwitcherMenuEl = headerSwitcherEl?.querySelector('.switcher-menu');
const keyBtnEl = document.getElementById('key-btn');
const colorKeyEl = document.getElementById('color-key');
const colorKeyFamilyEl = document.getElementById('color-key-family');
const rawBtnEl = document.getElementById('raw-btn');
const rawBtnLabelEl = document.getElementById('raw-btn-label');
const keyRolesListEl = document.getElementById('key-roles-list');

const responseSheetEl = document.getElementById('response-sheet');
const responseHopsEl = document.getElementById('response-hops');
const groupFiltersEl = document.getElementById('group-filters');
const multiSearchBtnEl = document.getElementById('multi-search-btn');
const multiSearchBarEl = document.getElementById('multi-search-bar');
const multiSearchInputEl = document.getElementById('multi-search-input');
const multiSearchCountEl = document.getElementById('multi-search-count');
const multiSearchClearEl = document.getElementById('multi-search-clear');
const multiCopyBtnEl = document.getElementById('multi-copy-btn');
const multiCopyLabelEl = document.getElementById('multi-copy-label');
const multiCopyMenuEl = document.getElementById('multi-copy-menu');
const multiCopyMenuListEl = multiCopyMenuEl?.querySelector('.export-menu-list');
const multiExitBtnEl = document.getElementById('multi-exit-btn');
const responsePostureEl = document.getElementById('response-posture');
const responseGroupsEl = document.getElementById('response-groups');
const plateAddFormEl = document.getElementById('plate-add-form');
const plateAddNameEl = document.getElementById('plate-add-name');
const plateAddValueEl = document.getElementById('plate-add-value');
const canonicalHeaderNamesEl = document.getElementById('canonical-header-names');
const dropOverlayEl = document.getElementById('drop-overlay');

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
const rawDialogTitleEl = document.getElementById('raw-dialog-title');
const rawDialogFormEl = document.getElementById('raw-dialog-form');
const rawDialogInputEl = document.getElementById('raw-dialog-input');
const rawDialogCloseEl = document.getElementById('raw-dialog-close');
const rawDialogCancelEl = document.getElementById('raw-dialog-cancel');
const rawDialogSubmitEl = rawDialogFormEl?.querySelector('button[type="submit"]');
const rawDialogErrorEl = document.getElementById('raw-dialog-error');
const liveAnnouncerEl = document.getElementById('live-announcer');

// TODO(baseline/contenteditable-plaintextonly): Remove isContentEditable fallback and formatting keydown guard.
if (!headerInputEl.isContentEditable) {
  headerInputEl.contentEditable = 'true';
}

const supportsFocusGroup = 'focusGroup' in HTMLElement.prototype;
const supportsInvokerCommands = 'commandForElement' in HTMLButtonElement.prototype;
const supportsCssHighlights =
  typeof CSS !== 'undefined' &&
  'highlights' in CSS &&
  typeof Highlight === 'function';
const supportsPositionArea =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('position-area', 'block-end');
const supportsScrollDrivenAnimations =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('animation-timeline', 'scroll()');

if (canonicalHeaderNamesEl) {
  const frag = document.createDocumentFragment();
  for (const name of CANONICAL_HEADER_NAMES) {
    const opt = document.createElement('option');
    opt.value = name;
    frag.append(opt);
  }
  canonicalHeaderNamesEl.replaceChildren(frag);
}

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

// TODO(baseline/scroll-driven-animations): Remove IntersectionObserver edge-fade fallback for .group-filters.
let groupFiltersFadeObserver = null;
function syncGroupFiltersEdgeFades() {
  if (supportsScrollDrivenAnimations || !groupFiltersEl) return;
  if (groupFiltersFadeObserver) {
    groupFiltersFadeObserver.disconnect();
    groupFiltersFadeObserver = null;
  }
  const btns = Array.from(groupFiltersEl.querySelectorAll('.group-filter[data-group]'));
  if (btns.length === 0) {
    groupFiltersEl.classList.remove('more-start', 'more-end');
    return;
  }
  const first = btns[0];
  const last = btns[btns.length - 1];
  groupFiltersFadeObserver = new IntersectionObserver((entries) => {
    for (const { target, intersectionRatio } of entries) {
      if (target === first) groupFiltersEl.classList.toggle('more-start', intersectionRatio < 1);
      if (target === last) groupFiltersEl.classList.toggle('more-end', intersectionRatio < 1);
    }
  }, { root: groupFiltersEl, threshold: 1, rootMargin: '1px' });
  groupFiltersFadeObserver.observe(first);
  if (last !== first) groupFiltersFadeObserver.observe(last);
}

// App state
const state = {
  mode: 'single', // 'single' | 'multi'
  statusLine: null,
  entries: [{
    id: 'cache-control-0',
    name: 'cache-control',
    canonicalName: 'Cache-Control',
    value: DEFAULT_HEADER,
    group: 'caching',
  }],
  blocks: [],
  activeBlockIndex: 0,
  activeGroup: 'caching',
  activeEntryId: 'cache-control-0',
  searchQuery: '',
};

let currentTokens = [];
let currentTimelineTracks = [];
const timelineTracksMap = new WeakMap();
let sheetUndoStack = [];
let sheetRedoStack = [];
let lastUndoableLabel = null;
let urlSyncTimer = null;
let layoutRafId = null;
let isComposing = false;
let currentDieFace = Number(diceIconEl?.dataset.face) || 5;
let diceSwapTimer = null;
const randomPickers = new Map();
const reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');

/**
 * Run a discrete structural state update inside a native View Transition when
 * supported and motion is allowed. Never used during keystroke typing.
 *
 * @param {() => void} updateFn
 * @param {{ focusAfter?: (() => void) | null, morphPlateEl?: Element | null }} [options]
 */
function runViewTransition(updateFn, { focusAfter = null, morphPlateEl = null } = {}) {
  // TODO(baseline/view-transitions): Remove startViewTransition feature check.
  const canTransition =
    typeof document.startViewTransition === 'function' &&
    !reducedMotionMql.matches;

  if (!canTransition) {
    updateFn();
    focusAfter?.();
    return;
  }

  const plateNameEl = morphPlateEl?.querySelector('.plate-name') || null;
  const plateValueEl = morphPlateEl?.querySelector('.plate-value') || null;
  if (plateNameEl && plateValueEl) {
    plateNameEl.style.viewTransitionName = 'plate-hero-name';
    plateValueEl.style.viewTransitionName = 'plate-hero-value';
  }

  const transition = document.startViewTransition(() => {
    if (plateNameEl) plateNameEl.style.viewTransitionName = '';
    if (plateValueEl) plateValueEl.style.viewTransitionName = '';
    updateFn();
    if (plateNameEl && plateValueEl && state.mode === 'single') {
      if (brandNameEl) brandNameEl.style.viewTransitionName = 'plate-hero-name';
      if (headerInputEl) headerInputEl.style.viewTransitionName = 'plate-hero-value';
    }
    if (state.mode === 'single') {
      if (layoutRafId !== null) {
        cancelAnimationFrame(layoutRafId);
        layoutRafId = null;
      }
      layoutDiagram();
    }
  });

  transition.finished.finally(() => {
    if (brandNameEl) brandNameEl.style.viewTransitionName = '';
    if (headerInputEl) headerInputEl.style.viewTransitionName = '';
    focusAfter?.();
  });
}

function getResponseAgeSeconds() {
  if (state.mode !== 'multi') return null;
  const ageEntry = state.entries.find((e) => e.name === 'age');
  if (!ageEntry || !/^\d+$/.test(ageEntry.value.trim())) return null;
  const parsed = Number(ageEntry.value.trim());
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function createQuickFixButton(label, onApply) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'quick-fix-btn';

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'quick-fix-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3.25 8.25h9.5M9 4.5l3.75 3.75L9 12');
  svg.append(path);

  const textSpan = document.createElement('span');
  textSpan.textContent = label;
  btn.append(textSpan, svg);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onApply();
  });
  return btn;
}

function getRandomPickerForHeader(headerName) {
  const { bank } = getHeaderDescriptor(headerName);
  if (!bank || bank.length === 0) return null;
  if (!randomPickers.has(bank)) {
    randomPickers.set(bank, createRandomHeaderPicker(bank));
  }
  return randomPickers.get(bank);
}

// Scoped undo/redo history per entry.id
const historyStore = createEntryHistoryStore();

function clearHistory() {
  historyStore.clear();
}

function clearSheetUndo() {
  sheetUndoStack = [];
  sheetRedoStack = [];
  lastUndoableLabel = null;
}

function syncActiveBlockSnapshot() {
  if (state.mode !== 'multi' || state.blocks.length === 0) return;
  const idx = Math.max(0, Math.min(state.blocks.length - 1, state.activeBlockIndex));
  state.blocks[idx] = {
    statusLine: state.statusLine,
    entries: state.entries.map((e) => ({ ...e })),
  };
}

function cloneSheetSnapshot(label = 'edit') {
  syncActiveBlockSnapshot();
  return {
    label,
    statusLine: state.statusLine,
    entries: state.entries.map((e) => ({ ...e })),
    blocks: state.blocks.map((b) => ({
      statusLine: b.statusLine,
      entries: b.entries.map((e) => ({ ...e })),
    })),
    activeBlockIndex: state.activeBlockIndex,
    activeGroup: state.activeGroup,
    activeEntryId: state.activeEntryId,
  };
}

function pushSheetUndo(label) {
  if (state.mode !== 'multi') return;
  sheetUndoStack.push(cloneSheetSnapshot(label));
  if (sheetUndoStack.length > 40) sheetUndoStack.shift();
  sheetRedoStack = [];
  lastUndoableLabel = label;
}

function restoreSheetSnapshot(snap, { announcement = '' } = {}) {
  state.statusLine = snap.statusLine;
  state.entries = snap.entries.map((e) => ({ ...e }));
  state.blocks = snap.blocks.map((b) => ({
    statusLine: b.statusLine,
    entries: b.entries.map((e) => ({ ...e })),
  }));
  state.activeBlockIndex = snap.activeBlockIndex;
  state.activeGroup = snap.activeGroup;
  state.activeEntryId = snap.activeEntryId;
  clearHistory();
  for (const entry of state.entries) {
    historyStore.record(entry.id, entry.value, { anchor: entry.value.length, focus: entry.value.length });
  }
  runViewTransition(() => {
    renderActive({ syncUrl: true, immediateUrl: true, historyMode: 'replace' });
  });
  if (announcement) announce(announcement);
}

function undoSheetAction() {
  if (state.mode !== 'multi' || sheetUndoStack.length === 0) return false;
  const prev = sheetUndoStack.pop();
  sheetRedoStack.push(cloneSheetSnapshot(prev.label));
  lastUndoableLabel = sheetUndoStack.length > 0 ? sheetUndoStack[sheetUndoStack.length - 1].label : null;
  restoreSheetSnapshot(prev, { announcement: `Undid ${prev.label}.` });
  return true;
}

function redoSheetAction() {
  if (state.mode !== 'multi' || sheetRedoStack.length === 0) return false;
  const next = sheetRedoStack.pop();
  sheetUndoStack.push(cloneSheetSnapshot(next.label));
  lastUndoableLabel = next.label;
  restoreSheetSnapshot(next, { announcement: `Redid ${next.label}.` });
  return true;
}

// TODO(baseline/highlight): Remove supportsCssHighlights feature guard.
function clearSearchHighlights() {
  if (!supportsCssHighlights) return;
  CSS.highlights.delete('sheet-search');
}

// TODO(baseline/highlight): Remove supportsCssHighlights feature guard.
function applySearchHighlights(query) {
  if (!supportsCssHighlights) return;
  CSS.highlights.delete('sheet-search');
  const q = String(query || '').trim().toLowerCase();
  if (!q || state.mode !== 'multi' || !responseGroupsEl) return;
  const ranges = [];
  const walker = document.createTreeWalker(responseGroupsEl, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (!parent || parent.closest('.visually-hidden, .plate-actions, .quick-fix-btn, .timeline-scrubber, .response-empty-state')) {
      continue;
    }
    const text = node.nodeValue;
    if (!text) continue;
    const lower = text.toLowerCase();
    let start = 0;
    let idx;
    while ((idx = lower.indexOf(q, start)) !== -1) {
      const range = new Range();
      range.setStart(node, idx);
      range.setEnd(node, idx + q.length);
      ranges.push(range);
      start = idx + q.length;
      if (ranges.length >= 200) break;
    }
    if (ranges.length >= 200) break;
  }
  if (ranges.length > 0) {
    CSS.highlights.set('sheet-search', new Highlight(...ranges));
  }
}

function getActiveEntry() {
  return state.entries.find((e) => e.id === state.activeEntryId) || state.entries[0];
}

function getEntriesInGroup(groupId) {
  return state.entries.filter((e) => e.group === groupId);
}

function getElementHeaderValue(el) {
  return (el?.textContent || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\r\n]+/g, ' ');
}

function getHeaderValue() {
  return getElementHeaderValue(headerInputEl);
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

function selectAllInElement(el) {
  const sel = window.getSelection();
  if (!sel || !el) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
}

function selectAllHeader() {
  selectAllInElement(headerInputEl);
}

function recordHistory(value, selection, { coalesce = false } = {}) {
  const entry = getActiveEntry();
  historyStore.record(entry.id, value, selection, { coalesce });
}

function applyHistoryEntry(hist) {
  const entry = getActiveEntry();
  entry.value = hist.value;
  if (state.mode === 'multi') {
    const plateEl = responseGroupsEl?.querySelector(`.header-plate[data-entry-id="${CSS.escape(entry.id)}"]`);
    if (plateEl) {
      updatePlateInPlace(plateEl, entry, { preserveSelection: false });
      refreshResponseSheetInterplay();
      syncUrl({ immediate: false, historyMode: 'replace' });
      const valueEl = plateEl.querySelector('.plate-value');
      if (valueEl && document.activeElement === valueEl) {
        const pos = hist.selection || { anchor: hist.value.length, focus: hist.value.length };
        setSelectionOffsets(valueEl, pos.anchor, pos.focus);
      }
      return;
    }
  }
  renderActive({ syncUrl: true, preserveSelection: false });
  if (document.activeElement === headerInputEl) {
    const pos = hist.selection || { anchor: hist.value.length, focus: hist.value.length };
    setSelectionOffsets(headerInputEl, pos.anchor, pos.focus);
  }
}

function undoHistory() {
  const entry = getActiveEntry();
  const inPlateEditor =
    state.mode === 'multi' &&
    document.activeElement instanceof Element &&
    Boolean(document.activeElement.closest('.plate-value'));

  if (state.mode === 'multi' && !inPlateEditor) {
    if (undoSheetAction()) return true;
  }
  const prev = historyStore.undo(entry.id);
  if (prev) {
    applyHistoryEntry(prev);
    return true;
  }
  if (state.mode === 'multi') {
    return undoSheetAction();
  }
  return false;
}

function redoHistory() {
  const entry = getActiveEntry();
  const inPlateEditor =
    state.mode === 'multi' &&
    document.activeElement instanceof Element &&
    Boolean(document.activeElement.closest('.plate-value'));

  if (state.mode === 'multi' && !inPlateEditor) {
    if (redoSheetAction()) return true;
  }
  const next = historyStore.redo(entry.id);
  if (next) {
    applyHistoryEntry(next);
    return true;
  }
  if (state.mode === 'multi') {
    return redoSheetAction();
  }
  return false;
}

/**
 * Analyze any header entry into a uniform plate model.
 */
function analyzeEntry(entry) {
  return analyzeHeader(entry.name, entry.value);
}

function getEntrySeverity(entry) {
  const analysis = analyzeEntry(entry);
  if (analysis.tokens.some((t) => t.invalid || t.diagnostic === 'error')) return 'error';
  if (analysis.tokens.some((t) => t.warn || t.diagnostic === 'warning')) return 'warning';
  return null;
}

function renderKeyRoles(roles, familyLabel = '') {
  if (colorKeyFamilyEl && familyLabel) {
    colorKeyFamilyEl.textContent = familyLabel;
  }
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
  if (state.mode === 'multi') {
    presetsEl.setAttribute('aria-label', 'Multi-header response actions');
    presetsDividerEl.hidden = true;
    randomBtnEl.hidden = true;

    const frag = document.createDocumentFragment();
    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'preset-btn';
    exitBtn.dataset.switchAction = 'exit-multi';
    exitBtn.textContent = 'Single-header view';
    frag.append(exitBtn);

    presetsEl.replaceChildren(frag);
    return;
  }

  const lower = entry.name.toLowerCase();
  const activeValue = entry.value.trim();
  const hasRandom = Boolean(getRandomPickerForHeader(lower));

  presetsEl.setAttribute('aria-label', `${entry.canonicalName} presets`);
  presetsDividerEl.hidden = !hasRandom;
  randomBtnEl.hidden = !hasRandom;

  const { presets } = getHeaderDescriptor(lower);
  const list = presets.length > 0 ? presets : null;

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

  // Single-header companion view: clearly labeled links to featured headers + multi-header demo
  const frag = document.createDocumentFragment();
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

function createFocusSoloIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'plate-focus-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M6 4h6v6M12 4 4.5 11.5');
  svg.append(path);
  return svg;
}

function createRemovePlateIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'plate-remove-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M4.5 4.5l7 7M11.5 4.5l-7 7');
  svg.append(path);
  return svg;
}

function createNoteIcon(severity) {
  if (severity === 'error' || severity === 'warning') {
    const svg = createDiagnosticIcon(severity === 'error' ? 'error' : 'warn');
    svg.setAttribute('class', 'group-note-icon');
    return svg;
  }
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'group-note-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', '8');
  circle.setAttribute('cy', '8');
  circle.setAttribute('r', '5.75');
  const line = document.createElementNS(ns, 'line');
  line.setAttribute('x1', '8');
  line.setAttribute('y1', '7.25');
  line.setAttribute('x2', '8');
  line.setAttribute('y2', '11');
  const dot = document.createElementNS(ns, 'circle');
  dot.setAttribute('cx', '8');
  dot.setAttribute('cy', '5.2');
  dot.setAttribute('r', '0.65');
  dot.setAttribute('fill', 'currentColor');
  dot.setAttribute('stroke', 'none');
  svg.append(circle, line, dot);
  return svg;
}

function renderInterplayMessage(el, message, relatedHeaders = []) {
  el.replaceChildren();
  const parts = tokenizeInterplayMessage(message, relatedHeaders);
  const existingHeaders = new Set(state.entries.map((e) => e.name.toLowerCase()));
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.type === 'text') {
      el.append(document.createTextNode(part.text));
    } else if (part.type === 'directive') {
      const code = document.createElement('code');
      code.className = 'inline-code';
      code.dataset.role = part.role;
      code.textContent = part.text;
      el.append(code);
    } else if (existingHeaders.has(part.text.toLowerCase())) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'note-code note-header-jump';
      btn.dataset.jumpHeader = part.text.toLowerCase();
      btn.title = `Jump to ${part.text}`;
      btn.textContent = part.text;
      const next = parts[i + 1];
      const punctMatch = next?.type === 'text' ? /^([.,;:)\]]+)/.exec(next.text) : null;
      if (punctMatch) {
        const wrap = document.createElement('span');
        wrap.className = 'note-jump-wrap';
        wrap.append(btn, document.createTextNode(punctMatch[1]));
        el.append(wrap);
        const remainder = next.text.slice(punctMatch[1].length);
        if (remainder) {
          el.append(document.createTextNode(remainder));
        }
        i += 1;
      } else {
        el.append(btn);
      }
    } else {
      const code = document.createElement('code');
      code.className = 'note-code';
      code.textContent = part.text;
      el.append(code);
    }
  }
}

function getGroupSeverity(groupId, interplay) {
  const groupEntries = getEntriesInGroup(groupId);
  const groupFindings = interplay.byGroup[groupId] || [];
  if (groupFindings.some((f) => f.severity === 'error') || groupEntries.some((e) => getEntrySeverity(e) === 'error')) {
    return 'error';
  }
  if (groupFindings.some((f) => f.severity === 'warning') || groupEntries.some((e) => getEntrySeverity(e) === 'warning')) {
    return 'warning';
  }
  return null;
}

function getOverallSeverity(interplay) {
  for (const g of HEADER_GROUPS) {
    if (getGroupSeverity(g.id, interplay) === 'error') return 'error';
  }
  for (const g of HEADER_GROUPS) {
    if (getGroupSeverity(g.id, interplay) === 'warning') return 'warning';
  }
  return null;
}

function formatHopLabel(block, index) {
  const raw = block.statusLine || `Response ${index + 1}`;
  const match = /^(HTTP\/\d(?:\.\d)?)\s+(\d{3})\b/i.exec(raw);
  const base = match ? `${match[1]} ${match[2]}` : raw;
  const loc = block.entries.find((e) => e.name === 'location');
  if (loc && loc.value) {
    try {
      const parsed = new URL(loc.value, 'https://example.invalid');
      const shortTarget = parsed.pathname === '/' ? parsed.host : parsed.pathname;
      const clamped = shortTarget.length > 20 ? `${shortTarget.slice(0, 19)}\u2026` : shortTarget;
      return `${index + 1}. ${base} (${clamped})`;
    } catch {
      return `${index + 1}. ${base}`;
    }
  }
  return `${index + 1}. ${base}`;
}

function renderResponseHops() {
  if (!responseHopsEl) return;
  if (state.mode !== 'multi' || state.blocks.length <= 1) {
    responseHopsEl.hidden = true;
    responseHopsEl.replaceChildren();
    return;
  }
  responseHopsEl.hidden = false;
  const list = document.createElement('ol');
  list.className = 'response-hops-list';
  list.setAttribute('role', 'list');

  state.blocks.forEach((block, i) => {
    const li = document.createElement('li');
    li.className = 'response-hop-item';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'response-hop-btn';
    btn.dataset.hopIndex = String(i);
    if (i === state.activeBlockIndex) {
      btn.setAttribute('aria-current', 'step');
    }
    const hopHealth = summarizeResponseHealth(block.entries);
    btn.title = `${block.statusLine || `Hop ${i + 1}`} (${block.entries.length} header${block.entries.length === 1 ? '' : 's'})`;
    btn.append(document.createTextNode(formatHopLabel(block, i)));
    if (hopHealth.errorCount > 0) {
      btn.append(...createSeverityIndicator('error'));
    } else if (hopHealth.warningCount > 0) {
      btn.append(...createSeverityIndicator('warning'));
    }
    li.append(btn);

    if (i < state.blocks.length - 1) {
      const arrow = document.createElement('span');
      arrow.className = 'response-hop-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '\u2192';
      li.append(arrow);
    }
    list.append(li);
  });

  responseHopsEl.replaceChildren(list);
  requestAnimationFrame(() => {
    const activeBtn = list.querySelector('[aria-current="step"]');
    if (!activeBtn) return;
    const listRect = list.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (btnRect.right > listRect.right) {
      list.scrollLeft += btnRect.right - listRect.right + 8;
    } else if (btnRect.left < listRect.left) {
      list.scrollLeft -= listRect.left - btnRect.left + 8;
    }
  });
}

function renderResponsePosture(health) {
  if (!responsePostureEl) return;
  if (state.mode !== 'multi' || state.entries.length === 0) {
    responsePostureEl.hidden = true;
    responsePostureEl.replaceChildren();
    return;
  }
  responsePostureEl.hidden = false;
  const statusKind = health.errorCount > 0 ? 'error' : health.warningCount > 0 ? 'warning' : 'clean';
  responsePostureEl.dataset.status = statusKind;

  const summaryWrap = document.createElement('span');
  summaryWrap.className = 'response-posture-summary';

  const dot = document.createElement('span');
  dot.className = 'posture-dot';
  dot.dataset.status = statusKind;
  dot.setAttribute('aria-hidden', 'true');

  const text = document.createElement('span');
  text.className = 'posture-text';
  text.textContent = health.postureText;
  summaryWrap.append(dot, text);

  const actionsWrap = document.createElement('span');
  actionsWrap.className = 'response-posture-actions';

  const batchPlan = planBatchResponseFixes(state.entries, {
    analyzeHeader,
    analyzeResponseInterplay,
  });
  if (batchPlan) {
    const label = `Fix ${batchPlan.fixCount} ${batchPlan.fixCount === 1 ? 'issue' : 'issues'}`;
    const fixBtn = createQuickFixButton(label, () => {
      pushSheetUndo('batch fix');
      runViewTransition(() => {
        state.entries = batchPlan.nextEntries;
        if (!state.entries.some((e) => e.id === state.activeEntryId) && state.entries.length > 0) {
          state.activeEntryId = state.entries[0].id;
        }
        syncActiveBlockSnapshot();
        clearHistory();
        for (const entry of state.entries) {
          historyStore.record(entry.id, entry.value, { anchor: entry.value.length, focus: entry.value.length });
        }
        renderActive({ syncUrl: true, immediateUrl: true, historyMode: 'push' });
      });
      announce(batchPlan.announcement);
    });
    fixBtn.title = batchPlan.labels.join('; ');
    actionsWrap.append(fixBtn);
  }

  if (sheetUndoStack.length > 0 && lastUndoableLabel) {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'posture-undo-btn';
    undoBtn.textContent = 'Undo';
    undoBtn.title = `Undo ${lastUndoableLabel} (\u2318Z)`;
    undoBtn.addEventListener('click', () => {
      undoSheetAction();
    });
    actionsWrap.append(undoBtn);
  }

  const children = [summaryWrap];
  if (actionsWrap.childNodes.length > 0) children.push(actionsWrap);
  responsePostureEl.replaceChildren(...children);
}

function renderGroupFilters(interplay, populatedGroups, health = summarizeResponseHealth(state.entries, interplay)) {
  if (populatedGroups.length <= 1 && health.issueCount === 0) {
    groupFiltersEl.classList.remove('more-start', 'more-end');
    const summary = document.createElement('span');
    summary.className = 'response-summary';
    const label = populatedGroups.length === 1 ? `${populatedGroups[0].label} · ` : '';
    summary.textContent = `${label}${state.entries.length} header${state.entries.length === 1 ? '' : 's'}`;
    groupFiltersEl.replaceChildren(summary);
    return;
  }

  const filterSpecs = [
    {
      id: 'all',
      label: 'All',
      count: state.entries.length,
      severity: getOverallSeverity(interplay),
    },
  ];
  if (health.issueCount > 0) {
    filterSpecs.push({
      id: 'issues',
      label: 'Issues',
      count: health.issueCount,
      severity: health.errorCount > 0 ? 'error' : 'warning',
    });
  }
  if (populatedGroups.length > 1) {
    for (const g of populatedGroups) {
      filterSpecs.push({
        id: g.id,
        label: g.label,
        count: getEntriesInGroup(g.id).length,
        severity: getGroupSeverity(g.id, interplay),
      });
    }
  }

  // Update filter buttons in place so keyboard focus is preserved
  const existing = new Map();
  for (const el of groupFiltersEl.querySelectorAll('.group-filter[data-group]')) {
    existing.set(el.dataset.group, el);
  }
  for (const el of Array.from(groupFiltersEl.children)) {
    if (!el.matches('.group-filter[data-group]')) el.remove();
  }

  const keepIds = new Set();
  filterSpecs.forEach((spec, idx) => {
    keepIds.add(spec.id);
    const isActive = state.activeGroup === spec.id;
    let btn = existing.get(spec.id);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'group-filter';
      btn.id = `group-filter-${spec.id}`;
      btn.dataset.group = spec.id;
    }

    btn.setAttribute('aria-pressed', String(isActive));

    const labelText = document.createTextNode(spec.label);
    const countSpan = document.createElement('span');
    countSpan.className = 'group-count';
    countSpan.textContent = String(spec.count);
    const nodes = [labelText, countSpan];

    if (spec.severity) {
      nodes.push(...createSeverityIndicator(spec.severity));
    }
    btn.replaceChildren(...nodes);

    const currentAtIdx = groupFiltersEl.children[idx];
    if (currentAtIdx !== btn) {
      groupFiltersEl.insertBefore(btn, currentAtIdx || null);
    }
  });

  for (const [id, el] of existing.entries()) {
    if (!keepIds.has(id)) el.remove();
  }

  syncGroupFiltersEdgeFades();
}

function scrollActiveGroupFilterIntoView() {
  const activeFilterEl = document.getElementById(`group-filter-${state.activeGroup}`);
  if (!activeFilterEl || !groupFiltersEl) return;
  const containerRect = groupFiltersEl.getBoundingClientRect();
  const itemRect = activeFilterEl.getBoundingClientRect();
  const pad = 12;
  if (itemRect.left < containerRect.left + pad) {
    groupFiltersEl.scrollLeft -= (containerRect.left + pad) - itemRect.left;
  } else if (itemRect.right > containerRect.right - pad) {
    groupFiltersEl.scrollLeft += itemRect.right - (containerRect.right - pad);
  }
}

function formatNotePrefix(noteText) {
  return /^(?:note|conflict):/i.test(noteText) ? noteText : `Note: ${noteText}`;
}

function appendDiagnosticSrSuffix(el, diagKind) {
  if (diagKind !== 'superseded' && diagKind !== 'warning' && diagKind !== 'error') return;
  const status = document.createElement('span');
  status.className = 'visually-hidden';
  status.textContent = diagKind === 'superseded'
    ? ' (superseded)'
    : diagKind === 'warning'
      ? ' (warning)'
      : ' (invalid)';
  el.appendChild(status);
}

function setTitleWithDiagnosticPrefix(titleEl, titleText, diagKind) {
  if (diagKind === 'superseded' || diagKind === 'warning' || diagKind === 'error') {
    const statusPrefix = document.createElement('span');
    statusPrefix.className = 'visually-hidden';
    statusPrefix.textContent = diagKind === 'error'
      ? 'Error: '
      : diagKind === 'warning'
        ? 'Warning: '
        : 'Superseded: ';
    titleEl.append(statusPrefix, document.createTextNode(titleText));
  } else {
    titleEl.textContent = titleText;
  }
}

function renderPlateBody(plateEl, entry, analysis) {
  const isCompact = analysis.tokens.length <= 1 && !analysis.timeline && !analysis.cookieMatrix;
  const nextDensity = isCompact ? 'compact' : 'rich';
  const valueEl = plateEl.querySelector('.plate-value');
  const isEditing = Boolean(valueEl && document.activeElement === valueEl);
  const currentDensity = plateEl.dataset.density;
  if (currentDensity && currentDensity !== nextDensity && isEditing) {
    plateEl.dataset.pendingDensity = nextDensity;
  } else {
    plateEl.dataset.density = nextDensity;
    delete plateEl.dataset.pendingDensity;
  }

  const bodyEl = plateEl.querySelector('.plate-body');
  if (!bodyEl) return;

  const wasDetailsOpen = Boolean(bodyEl.querySelector('.plate-details')?.open);
  const safeId = String(entry.id).replace(/[^A-Za-z0-9_-]/g, '-');
  const summaryId = `plate-${safeId}-summary`;
  const noteId = `plate-${safeId}-note`;
  const describedBy = [];

  if (isCompact) {
    const frag = document.createDocumentFragment();
    const explain = document.createElement('div');
    explain.className = 'plate-compact-explain';

    const token = analysis.tokens[0];
    if (token) {
      explain.dataset.role = token.role || 'unknown';
      const diagKind = token.diagnostic || (token.invalid ? 'error' : token.warn ? 'warning' : '');
      if (diagKind) explain.dataset.diagnostic = diagKind;

      const dot = document.createElement('span');
      dot.className = 'annotation-dot';
      dot.setAttribute('aria-hidden', 'true');

      const copy = document.createElement('div');
      copy.className = 'plate-compact-copy';

      const title = document.createElement('p');
      title.className = 'plate-compact-title';
      title.id = summaryId;
      const titleText = token.title || analysis.synthesis.summary || '';
      setTitleWithDiagnosticPrefix(title, titleText, diagKind);
      describedBy.push(summaryId);

      const detailText = token.detail || token.body || '';
      copy.append(title);
      if (detailText && detailText !== titleText) {
        const detail = document.createElement('p');
        detail.className = 'plate-compact-detail';
        detail.textContent = detailText;
        copy.append(detail);
      }
      const quickFix = getHeaderQuickFix(entry.name, entry.value, analysis);
      if (analysis.synthesis.note || quickFix) {
        const note = document.createElement('p');
        note.className = 'plate-note';
        note.id = noteId;
        if (analysis.synthesis.note) {
          const noteText = analysis.synthesis.note.trim();
          renderRichText(note, formatNotePrefix(noteText), analysis.tokens, {
            family: analysis.family,
            headerName: analysis.headerName,
          });
          const noteCite = createCitationEl(analysis.synthesis.noteSource);
          if (noteCite) note.append(noteCite);
        } else {
          note.append(document.createTextNode('Suggestion:'));
        }
        if (quickFix) {
          note.append(document.createTextNode(' '), createQuickFixButton(quickFix.label, () => {
            pushSheetUndo(`${entry.canonicalName} fix`);
            state.activeEntryId = entry.id;
            entry.value = quickFix.nextValue;
            recordHistory(entry.value, { anchor: entry.value.length, focus: entry.value.length });
            updatePlateInPlace(plateEl, entry, { preserveSelection: false });
            refreshResponseSheetInterplay();
            syncUrl({ immediate: true, historyMode: 'replace' });
            announce(quickFix.announcement);
          }));
        }
        copy.append(note);
        describedBy.push(noteId);
      }

      explain.append(dot, copy);
    } else {
      const empty = document.createElement('p');
      empty.className = 'plate-compact-detail';
      empty.id = summaryId;
      empty.textContent = analysis.synthesis.summary || `Enter a value for ${entry.canonicalName}.`;
      explain.append(empty);
      describedBy.push(summaryId);
    }

    frag.append(explain);
    bodyEl.replaceChildren(frag);
    if (valueEl) {
      if (describedBy.length > 0) valueEl.setAttribute('aria-describedby', describedBy.join(' '));
      else valueEl.removeAttribute('aria-describedby');
    }
    return;
  }

  const frag = document.createDocumentFragment();

  if (analysis.tokens.length > 0) {
    const ol = document.createElement('ol');
    ol.className = 'plate-annotations';
    ol.setAttribute('role', 'list');
    ol.setAttribute('aria-label', `${entry.canonicalName} directive explanations`);
    ol.append(buildAnnotationListFragment(analysis.tokens, {
      itemClass: 'annotation plate-annotation',
      titleTag: 'p',
      omitEmptyBody: true,
    }));
    frag.append(ol);
  }

  const quickFix = getHeaderQuickFix(entry.name, entry.value, analysis);
  const suppressNote = shouldSuppressPlateNote(entry, state.entries, analysis.synthesis);
  const showPlateNote = Boolean((analysis.synthesis.note && !suppressNote) || quickFix);
  if (analysis.synthesis.summary || showPlateNote) {
    const synth = document.createElement('div');
    synth.className = 'plate-synthesis';
    if (analysis.synthesis.summary) {
      const p = document.createElement('p');
      p.className = 'plate-summary';
      p.id = summaryId;
      p.textContent = analysis.synthesis.summary;
      synth.append(p);
      describedBy.push(summaryId);
    }
    if (showPlateNote) {
      const note = document.createElement('p');
      note.className = 'plate-note';
      note.id = noteId;
      if (analysis.synthesis.note && !suppressNote) {
        const noteText = analysis.synthesis.note.trim();
        renderRichText(note, formatNotePrefix(noteText), analysis.tokens, {
          family: analysis.family,
          headerName: analysis.headerName,
        });
        const noteCite = createCitationEl(analysis.synthesis.noteSource);
        if (noteCite) note.append(noteCite);
      } else {
        note.append(document.createTextNode('Suggestion:'));
      }
      if (quickFix) {
        note.append(document.createTextNode(' '), createQuickFixButton(quickFix.label, () => {
          pushSheetUndo(`${entry.canonicalName} fix`);
          state.activeEntryId = entry.id;
          entry.value = quickFix.nextValue;
          recordHistory(entry.value, { anchor: entry.value.length, focus: entry.value.length });
          updatePlateInPlace(plateEl, entry, { preserveSelection: false });
          refreshResponseSheetInterplay();
          syncUrl({ immediate: true, historyMode: 'replace' });
          announce(quickFix.announcement);
        }));
      }
      synth.append(note);
      describedBy.push(noteId);
    }
    frag.append(synth);
  }

  if (analysis.timeline && analysis.timeline.length > 0) {
    const fig = document.createElement('figure');
    fig.className = 'timeline plate-timeline';
    timelineTracksMap.set(fig, analysis.timeline);
    fig.append(buildTimelineFragment(analysis.timeline, {
      ageSeconds: getResponseAgeSeconds(),
      interactive: true,
    }));
    frag.append(fig);
  }

  if (analysis.cookieMatrix && analysis.cookieMatrix.length > 0) {
    const details = document.createElement('details');
    details.className = 'plate-details';
    details.open = wasDetailsOpen;
    const summary = document.createElement('summary');
    summary.className = 'plate-details-summary';
    const warnCount = analysis.cookieMatrix.filter((r) => r.tone === 'warn').length;
    const errCount = analysis.cookieMatrix.filter((r) => r.tone === 'error').length;
    summary.append(document.createTextNode('Access & delivery'));
    if (errCount > 0 || warnCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'plate-details-status';
      badge.dataset.severity = errCount > 0 ? 'error' : 'warning';
      const parts = [];
      if (errCount > 0) parts.push(`${errCount} error${errCount === 1 ? '' : 's'}`);
      if (warnCount > 0) parts.push(`${warnCount} warning${warnCount === 1 ? '' : 's'}`);
      badge.textContent = `· ${parts.join(', ')}`;
      summary.append(badge);
    }
    const fig = document.createElement('figure');
    fig.className = 'cookie-matrix plate-cookie-matrix';
    const caption = document.createElement('figcaption');
    caption.className = 'visually-hidden';
    caption.textContent = 'Cookie access and delivery summary';
    const dl = document.createElement('dl');
    dl.className = 'cookie-matrix-list';
    dl.append(buildCookieMatrixFragment(analysis.cookieMatrix));
    fig.append(caption, dl);
    details.append(summary, fig);
    frag.append(details);
  }

  bodyEl.replaceChildren(frag);
  if (valueEl) {
    if (describedBy.length > 0) valueEl.setAttribute('aria-describedby', describedBy.join(' '));
    else valueEl.removeAttribute('aria-describedby');
  }
}

function updatePlateSeverityIndicator(plateEl, analysis) {
  const nameEl = plateEl.querySelector('.plate-name');
  if (!nameEl) return;
  const existing = nameEl.querySelector('.plate-sev-wrap');
  const hasError = analysis.tokens.some((t) => t.invalid || t.diagnostic === 'error');
  const hasWarning = !hasError && analysis.tokens.some((t) => t.warn || t.diagnostic === 'warning' || t.diagnostic === 'superseded');
  const sev = hasError ? 'error' : hasWarning ? 'warning' : null;
  if (!sev) {
    if (existing) existing.remove();
    return;
  }
  const wrap = existing || document.createElement('span');
  wrap.className = 'plate-sev-wrap';
  wrap.replaceChildren(...createSeverityIndicator(sev));
  if (!existing) {
    nameEl.prepend(wrap);
  }
}

function syncCacheTimelinesForAge() {
  if (state.mode !== 'multi' || !responseGroupsEl) return;
  const ageSec = getResponseAgeSeconds();
  for (const plateEl of responseGroupsEl.querySelectorAll('.header-plate')) {
    if (!CACHE_CONTROL_LIKE.has(plateEl.dataset.header)) continue;
    const entry = state.entries.find((e) => e.id === plateEl.dataset.entryId);
    if (!entry) continue;
    const fig = plateEl.querySelector('.plate-timeline');
    if (!fig) continue;
    const analysis = analyzeEntry(entry);
    if (!analysis.timeline || analysis.timeline.length === 0) continue;
    timelineTracksMap.set(fig, analysis.timeline);
    delete fig.dataset.scrubbing;
    fig.replaceChildren(buildTimelineFragment(analysis.timeline, {
      ageSeconds: ageSec,
      interactive: true,
    }));
  }
}

function updatePlateInPlace(plateEl, entry, { preserveSelection = false } = {}) {
  const valueEl = plateEl.querySelector('.plate-value');
  const savedSel = preserveSelection && valueEl && document.activeElement === valueEl
    ? getSelectionOffsets(valueEl)
    : null;

  const analysis = analyzeEntry(entry);
  if (valueEl) {
    renderTokensIntoElement(valueEl, analysis.segments);
    valueEl.setAttribute(
      'aria-invalid',
      String(analysis.tokens.some((t) => t.invalid || t.diagnostic === 'error')),
    );
    if (savedSel && document.activeElement === valueEl) {
      setSelectionOffsets(valueEl, savedSel.anchor, savedSel.focus);
    }
  }
  updatePlateSeverityIndicator(plateEl, analysis);
  renderPlateBody(plateEl, entry, analysis);
  syncActiveBlockSnapshot();
  if (entry.name === 'age') {
    syncCacheTimelinesForAge();
  }
  if (state.searchQuery.trim()) {
    applySearchHighlights(state.searchQuery);
  }
  return analysis;
}

function buildHeaderPlate(entry) {
  const plate = document.createElement('article');
  plate.className = 'header-plate';
  plate.dataset.entryId = entry.id;
  plate.dataset.header = entry.name.toLowerCase();
  plate.dataset.group = entry.group;

  const headRow = document.createElement('div');
  headRow.className = 'plate-header-row';

  const nameEl = document.createElement('h3');
  nameEl.className = 'plate-name';
  nameEl.append(document.createTextNode(entry.canonicalName));
  const colon = document.createElement('span');
  colon.className = 'plate-colon';
  colon.setAttribute('aria-hidden', 'true');
  colon.textContent = ':';
  nameEl.append(colon);

  const valueEl = document.createElement('div');
  valueEl.className = 'plate-value';
  valueEl.setAttribute('contenteditable', 'plaintext-only');
  // TODO(baseline/contenteditable-plaintextonly): Remove isContentEditable fallback.
  if (!valueEl.isContentEditable) {
    valueEl.contentEditable = 'true';
  }
  valueEl.setAttribute('role', 'textbox');
  valueEl.setAttribute('aria-label', `${entry.canonicalName} header value`);
  valueEl.setAttribute('aria-multiline', 'false');
  valueEl.setAttribute('aria-invalid', 'false');
  valueEl.setAttribute('tabindex', '0');
  valueEl.setAttribute('spellcheck', 'false');
  valueEl.setAttribute('autocorrect', 'off');
  valueEl.setAttribute('autocapitalize', 'off');
  valueEl.setAttribute('enterkeyhint', 'done');
  valueEl.dataset.entryId = entry.id;
  valueEl.dataset.placeholder = HEADER_DEFAULTS[entry.name] || 'Enter header value';

  const actionsEl = document.createElement('div');
  actionsEl.className = 'plate-actions';

  const focusBtn = document.createElement('button');
  focusBtn.type = 'button';
  focusBtn.className = 'plate-focus-btn';
  focusBtn.dataset.focusEntry = entry.id;
  focusBtn.setAttribute('aria-label', `Open ${entry.canonicalName} in solo view`);
  focusBtn.title = 'Open in solo view';
  focusBtn.append(createFocusSoloIcon());
  actionsEl.append(focusBtn);

  if (state.entries.length > 1) {
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'plate-remove-btn';
    removeBtn.dataset.removeEntry = entry.id;
    removeBtn.setAttribute('aria-label', `Remove ${entry.canonicalName} header`);
    removeBtn.title = `Remove ${entry.canonicalName}`;
    removeBtn.append(createRemovePlateIcon());
    actionsEl.append(removeBtn);
  }

  headRow.append(nameEl, valueEl);

  const bodyEl = document.createElement('div');
  bodyEl.className = 'plate-body';

  plate.append(headRow, bodyEl, actionsEl);
  updatePlateInPlace(plate, entry, { preserveSelection: false });
  return plate;
}

function renderGroupNotesInto(groupEl, findings) {
  let listEl = groupEl.querySelector('.group-notes');
  if (!findings || findings.length === 0) {
    if (listEl) listEl.remove();
    return;
  }
  if (!listEl) {
    listEl = document.createElement('ul');
    listEl.className = 'group-notes';
    listEl.setAttribute('role', 'list');
    listEl.setAttribute('aria-label', 'Cross-header notes');
    groupEl.append(listEl);
  }
  const frag = document.createDocumentFragment();
  for (const f of findings) {
    const li = document.createElement('li');
    li.className = 'group-note';
    li.dataset.severity = f.severity;
    li.tabIndex = 0;
    const relatedLower = (f.headers || []).map((h) => h.toLowerCase());
    if (relatedLower.length > 0) {
      li.dataset.relatedHeaders = relatedLower.join(',');
    }

    const icon = createNoteIcon(f.severity);
    const textWrap = document.createElement('p');
    textWrap.className = 'group-note-text';

    const label = document.createElement('span');
    label.className = 'group-note-label';
    label.textContent = f.severity === 'error' ? 'Conflict:' : f.severity === 'warning' ? 'Interplay:' : 'Note:';

    const msgSpan = document.createElement('span');
    renderInterplayMessage(msgSpan, f.message, f.headers);

    textWrap.append(label, document.createTextNode(' '), msgSpan);
    const noteCite = createCitationEl(f.source);
    if (noteCite) textWrap.append(noteCite);
    const interplayFix = getInterplayQuickFix(f, state.entries);
    if (interplayFix) {
      textWrap.append(document.createTextNode(' '), createQuickFixButton(interplayFix.label, () => {
        pushSheetUndo(interplayFix.label);
        runViewTransition(() => {
          state.entries = interplayFix.apply(state.entries);
          if (!state.entries.some((e) => e.id === state.activeEntryId) && state.entries.length > 0) {
            state.activeEntryId = state.entries[0].id;
          }
          syncActiveBlockSnapshot();
          renderActive({ syncUrl: true, immediateUrl: true, historyMode: 'push' });
        });
        announce(interplayFix.announcement);
      }));
    }
    li.append(icon, textWrap);
    frag.append(li);
  }
  listEl.replaceChildren(frag);
}

function getVisibleGroups(populatedGroups, entriesPool = null) {
  if (state.activeGroup === 'all' || state.activeGroup === 'issues') {
    if (!entriesPool) return populatedGroups;
    const poolGroups = new Set(entriesPool.map((e) => e.group));
    return populatedGroups.filter((g) => poolGroups.has(g.id));
  }
  const match = populatedGroups.find((g) => g.id === state.activeGroup);
  return match ? [match] : populatedGroups;
}

function collectFindingsForVisibleGroups(visibleGroups, interplay, { issuesOnly = false } = {}) {
  const dedupe = state.activeGroup === 'all' || state.activeGroup === 'issues';
  const result = new Map(visibleGroups.map((g) => [g.id, []]));
  const keepFinding = (f) => (!issuesOnly || f.severity === 'error' || f.severity === 'warning');
  if (!dedupe) {
    for (const g of visibleGroups) {
      result.set(g.id, (interplay.byGroup[g.id] || []).filter(keepFinding));
    }
    return result;
  }

  const visibleIds = new Set(visibleGroups.map((g) => g.id));
  const seenRuleIds = new Set();
  for (const g of visibleGroups) {
    for (const f of interplay.byGroup[g.id] || []) {
      if (seenRuleIds.has(f.ruleId) || !keepFinding(f)) continue;
      const primaryGroup = f.headers && f.headers[0] ? classifyHeaderGroup(f.headers[0]) : g.id;
      const targetGroup = visibleIds.has(primaryGroup) ? primaryGroup : g.id;
      result.get(targetGroup).push(f);
      seenRuleIds.add(f.ruleId);
    }
  }
  return result;
}

function refreshResponseSheetInterplay() {
  if (state.mode !== 'multi') return;
  const interplay = analyzeResponseInterplay(state.entries);
  const health = summarizeResponseHealth(state.entries, interplay);
  const populatedGroups = HEADER_GROUPS.filter((g) => getEntriesInGroup(g.id).length > 0);
  renderGroupFilters(interplay, populatedGroups, health);
  renderResponsePosture(health);
  renderResponseHops();

  const visibleGroups = Array.from(responseGroupsEl.querySelectorAll('.response-group'))
    .map((el) => HEADER_GROUPS.find((g) => g.id === el.dataset.group))
    .filter(Boolean);
  const findingsByGroup = collectFindingsForVisibleGroups(visibleGroups, interplay, {
    issuesOnly: state.activeGroup === 'issues',
  });
  for (const g of visibleGroups) {
    const groupEl = responseGroupsEl.querySelector(`.response-group[data-group="${g.id}"]`);
    if (groupEl) {
      renderGroupNotesInto(groupEl, findingsByGroup.get(g.id) || []);
    }
  }
  if (state.searchQuery.trim()) {
    applySearchHighlights(state.searchQuery);
  }
}

function renderResponseSheet() {
  if (state.mode !== 'multi') {
    pageEl.dataset.mode = 'single';
    responseSheetEl.hidden = true;
    explainerEl.hidden = false;
    rawBtnLabelEl.textContent = 'Paste headers';
    rawBtnEl.title = 'Paste headers';
    clearSearchHighlights();
    return;
  }

  pageEl.dataset.mode = 'multi';
  responseSheetEl.hidden = false;
  explainerEl.hidden = true;
  rawBtnLabelEl.textContent = 'Edit raw';
  rawBtnEl.title = 'Edit raw';

  const interplay = analyzeResponseInterplay(state.entries);
  const health = summarizeResponseHealth(state.entries, interplay);
  const populatedGroups = HEADER_GROUPS.filter((g) => getEntriesInGroup(g.id).length > 0);
  if (state.activeGroup === 'issues' && health.issueCount === 0) {
    state.activeGroup = 'all';
  } else if (
    state.activeGroup !== 'all' &&
    state.activeGroup !== 'issues' &&
    !populatedGroups.some((g) => g.id === state.activeGroup)
  ) {
    state.activeGroup = 'all';
  }
  if (populatedGroups.length <= 1 && state.activeGroup !== 'issues') {
    state.activeGroup = 'all';
  }

  renderResponseHops();
  renderGroupFilters(interplay, populatedGroups, health);
  renderResponsePosture(health);

  const query = state.searchQuery.trim();
  const baseEntries = state.activeGroup === 'issues'
    ? state.entries.filter((e) => health.issueEntryIds.has(e.id))
    : state.activeGroup === 'all'
      ? state.entries
      : getEntriesInGroup(state.activeGroup);
  const filteredEntries = query
    ? baseEntries.filter((e) => entryMatchesSearch(e, query))
    : baseEntries;

  if (multiSearchCountEl) {
    if (!query) {
      multiSearchCountEl.textContent = '';
    } else if (filteredEntries.length === 0) {
      multiSearchCountEl.textContent = 'No matches';
    } else {
      multiSearchCountEl.textContent = `${filteredEntries.length} of ${baseEntries.length}`;
    }
  }

  if (filteredEntries.length === 0) {
    clearNoteHighlight();
    clearSearchHighlights();
    const empty = document.createElement('div');
    empty.className = 'response-empty-state';
    const msg = document.createElement('p');
    msg.className = 'response-empty-text';
    msg.textContent = query
      ? `No headers match "${query}".`
      : 'No headers in this view.';
    empty.append(msg);
    if (query) {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'quick-fix-btn';
      resetBtn.textContent = 'Clear filter';
      resetBtn.addEventListener('click', () => {
        state.searchQuery = '';
        if (multiSearchInputEl) multiSearchInputEl.value = '';
        renderResponseSheet();
        multiSearchInputEl?.focus();
      });
      empty.append(resetBtn);
    }
    responseGroupsEl.replaceChildren(empty);
    return;
  }

  const visibleGroups = getVisibleGroups(populatedGroups, filteredEntries);
  const findingsByGroup = collectFindingsForVisibleGroups(visibleGroups, interplay, {
    issuesOnly: state.activeGroup === 'issues',
  });
  const showGroupHeadings = visibleGroups.length > 1;

  const frag = document.createDocumentFragment();
  for (const g of visibleGroups) {
    const groupEntries = filteredEntries.filter((e) => e.group === g.id);
    if (groupEntries.length === 0) continue;

    const section = document.createElement('section');
    section.className = 'response-group';
    section.dataset.group = g.id;
    section.setAttribute('aria-labelledby', `response-group-heading-${g.id}`);

    const heading = document.createElement('h2');
    heading.id = `response-group-heading-${g.id}`;
    heading.className = showGroupHeadings ? 'response-group-heading' : 'visually-hidden';
    heading.textContent = g.label;
    section.append(heading);

    const platesWrap = document.createElement('div');
    platesWrap.className = 'response-group-plates';
    for (const entry of groupEntries) {
      platesWrap.append(buildHeaderPlate(entry));
    }
    section.append(platesWrap);

    if (!query) {
      renderGroupNotesInto(section, findingsByGroup.get(g.id) || []);
    } else {
      const visibleHeaderNames = new Set(groupEntries.map((e) => e.name.toLowerCase()));
      const matchingFindings = (findingsByGroup.get(g.id) || []).filter(
        (f) =>
          (f.message || '').toLowerCase().includes(query.toLowerCase()) ||
          (f.headers || []).some((h) => visibleHeaderNames.has(h.toLowerCase())),
      );
      renderGroupNotesInto(section, matchingFindings);
    }
    frag.append(section);
  }

  clearNoteHighlight();
  responseGroupsEl.replaceChildren(frag);
  applySearchHighlights(query);
}

function normalizeActiveIndices(input) {
  if (input === null || input === undefined) return [];
  if (Array.isArray(input)) {
    return input.filter((v) => v !== null && v !== undefined && v !== '').map(String);
  }
  const str = String(input).trim();
  return str ? str.split(/\s+/).filter(Boolean) : [];
}

function parseElementIndices(el) {
  if (!el) return [];
  const raw = el.dataset.indices || el.dataset.index;
  if (!raw) return [];
  return raw.split(/\s+/).filter(Boolean);
}

function elementMatchesActiveIndices(el, activeSet) {
  if (!activeSet || activeSet.size === 0) return false;
  return parseElementIndices(el).some((idx) => activeSet.has(idx));
}

function setPlateActiveIndex(plateEl, indices) {
  if (!plateEl) return;
  const list = normalizeActiveIndices(indices);
  if (list.length === 0) {
    delete plateEl.dataset.activeIndex;
  } else {
    plateEl.dataset.activeIndex = list.join(' ');
  }
  const activeSet = new Set(list);
  plateEl.querySelectorAll('.token').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
  plateEl.querySelectorAll('.plate-annotation').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
  plateEl.querySelectorAll('.timeline-seg').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
  plateEl.querySelectorAll('.cookie-matrix-row').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
}

function highlightRelatedHeaders(headerNames) {
  if (!headerNames || headerNames.length === 0) {
    clearNoteHighlight();
    return;
  }
  const set = new Set(headerNames);
  responseSheetEl.dataset.highlightNote = 'true';
  responseGroupsEl.querySelectorAll('.header-plate').forEach((plate) => {
    const matched = set.has(plate.dataset.header);
    if (matched) {
      plate.dataset.interplayMatch = 'true';
    } else {
      delete plate.dataset.interplayMatch;
    }
  });
}

function clearNoteHighlight() {
  delete responseSheetEl.dataset.highlightNote;
  responseGroupsEl.querySelectorAll('.header-plate[data-interplay-match]').forEach((plate) => {
    delete plate.dataset.interplayMatch;
  });
}

function renderTokensIntoElement(el, segments) {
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
  el.replaceChildren(frag);
}

function renderTokensIntoInput(segments) {
  renderTokensIntoElement(headerInputEl, segments);
}

function buildAnnotationListFragment(tokens, { itemClass = 'annotation', titleTag = 'h3', omitEmptyBody = false } = {}) {
  const frag = document.createDocumentFragment();
  for (const token of tokens) {
    const li = document.createElement('li');
    li.className = itemClass;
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
    appendDiagnosticSrSuffix(tokEl, diagKind);

    const titleEl = document.createElement(titleTag);
    titleEl.className = 'annotation-title';
    setTitleWithDiagnosticPrefix(titleEl, token.title, diagKind);

    const bodyText = token.detail || token.body || '';
    content.append(tokEl, titleEl);
    if (!omitEmptyBody || bodyText) {
      const bodyEl = document.createElement('p');
      bodyEl.className = 'annotation-body';
      bodyEl.textContent = bodyText;
      content.append(bodyEl);
    }

    li.append(dot, content);
    frag.append(li);
  }
  return frag;
}

function renderAnnotations(tokens) {
  annotationsEl.replaceChildren(buildAnnotationListFragment(tokens, {
    itemClass: 'annotation',
    titleTag: 'h3',
    omitEmptyBody: false,
  }));
}

function buildTimelineFragment(tracks, { ageSeconds = null, interactive = false } = {}) {
  const frag = document.createDocumentFragment();
  const caption = document.createElement('figcaption');
  caption.className = 'visually-hidden';
  caption.textContent = 'Relative caching lifecycle';
  frag.append(caption);

  const canScrub = interactive && getTimelineHorizonSeconds(tracks) > 0;
  let readoutEl = null;
  if (canScrub) {
    readoutEl = document.createElement('div');
    readoutEl.className = 'timeline-readout';
    readoutEl.setAttribute('aria-live', 'off');
    readoutEl.hidden = true;
    frag.append(readoutEl);
  }

  const tracksWrap = document.createElement('div');
  tracksWrap.className = 'timeline-tracks';
  if (canScrub) tracksWrap.dataset.scrubbable = 'true';

  for (const track of tracks) {
    const row = document.createElement('div');
    row.className = 'timeline-track';

    const scopeEl = document.createElement('span');
    scopeEl.className = 'timeline-scope';
    scopeEl.textContent = track.scope;

    const barWrap = document.createElement('div');
    barWrap.className = 'timeline-bar-wrap';

    const bar = document.createElement('ol');
    bar.className = 'timeline-bar';
    bar.setAttribute('role', 'list');
    bar.setAttribute('aria-label', `${track.scope} lifecycle phases`);

    for (const seg of track.segments) {
      const li = document.createElement('li');
      li.className = 'timeline-seg';
      li.dataset.kind = seg.kind;
      const fallbackIdx = seg.index ?? seg.tokenIndex;
      const tokenIndices = Array.isArray(seg.indices) && seg.indices.length > 0
        ? seg.indices.filter((idx) => idx !== null && idx !== undefined)
        : (fallbackIdx !== null && fallbackIdx !== undefined ? [fallbackIdx] : []);
      if (tokenIndices.length > 0) {
        li.dataset.index = String(tokenIndices[0]);
        li.dataset.indices = tokenIndices.join(' ');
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

    barWrap.append(bar);

    if (ageSeconds !== null && !track.bypass && track.hasExplicitTtl) {
      const agePct = secondsToTrackPct(track, ageSeconds);
      if (agePct !== null) {
        const clampedPin = Math.max(1, Math.min(99, agePct));
        const pin = document.createElement('div');
        pin.className = 'timeline-age-pin';
        pin.style.setProperty('--pin-pos', `${clampedPin.toFixed(2)}%`);
        if (clampedPin < 12) pin.dataset.edge = 'start';
        else if (clampedPin > 88) pin.dataset.edge = 'end';
        const pinLabel = document.createElement('span');
        pinLabel.className = 'timeline-age-label';
        pinLabel.textContent = `Age ${formatShortDuration(ageSeconds)}`;
        const pinLine = document.createElement('span');
        pinLine.className = 'timeline-age-line';
        pinLine.setAttribute('aria-hidden', 'true');
        pin.append(pinLabel, pinLine);
        barWrap.append(pin);
      }
    }

    row.append(scopeEl, barWrap);
    tracksWrap.append(row);
  }

  if (canScrub) {
    const playhead = document.createElement('div');
    playhead.className = 'timeline-playhead';
    playhead.setAttribute('aria-hidden', 'true');
    playhead.hidden = true;
    tracksWrap.append(playhead);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'timeline-scrubber';
    slider.min = '0';
    slider.max = '1000';
    slider.step = '5';
    slider.value = '0';
    slider.setAttribute('aria-label', 'Simulate cache behavior over elapsed time');
    tracksWrap.append(slider);
  }

  frag.append(tracksWrap);
  return frag;
}

function updateTimelineScrubFor(figEl, pct) {
  if (!figEl) return;
  const tracks = figEl === timelineEl ? currentTimelineTracks : (timelineTracksMap.get(figEl) || []);
  if (!tracks.length) return;
  const sim = pctToSimulatedTime(tracks, pct);
  if (!sim) return;
  const desc = describeTracksAtTime(tracks, sim.seconds);
  if (!desc) return;

  const readoutEl = figEl.querySelector('.timeline-readout');
  const playheadEl = figEl.querySelector('.timeline-playhead');
  const sliderEl = figEl.querySelector('.timeline-scrubber');
  const clamped = Math.max(0, Math.min(100, pct));

  figEl.dataset.scrubbing = 'true';
  if (playheadEl) {
    playheadEl.hidden = false;
    playheadEl.style.setProperty('--playhead-pos', `${clamped.toFixed(2)}%`);
  }
  if (readoutEl) {
    readoutEl.hidden = false;
    readoutEl.textContent = desc.summary;
  }
  if (sliderEl) {
    sliderEl.value = String(Math.round(clamped * 10));
    sliderEl.setAttribute('aria-valuetext', desc.summary);
  }
  const plateEl = figEl.closest('.header-plate');
  if (plateEl) {
    setPlateActiveIndex(plateEl, desc.activeIndices);
  } else {
    setActiveIndex(desc.activeIndices);
  }
}

function clearTimelineScrubFor(figEl) {
  if (!figEl) return;
  delete figEl.dataset.scrubbing;
  const readoutEl = figEl.querySelector('.timeline-readout');
  const playheadEl = figEl.querySelector('.timeline-playhead');
  if (readoutEl) {
    readoutEl.hidden = true;
    readoutEl.textContent = '';
  }
  if (playheadEl) {
    playheadEl.hidden = true;
  }
  const plateEl = figEl.closest('.header-plate');
  if (plateEl) {
    setPlateActiveIndex(plateEl, null);
  } else {
    setActiveIndex(null);
  }
}

function renderTimeline(tracks) {
  currentTimelineTracks = Array.isArray(tracks) ? tracks : [];
  timelineTracksMap.set(timelineEl, currentTimelineTracks);
  delete timelineEl.dataset.scrubbing;
  if (!tracks || tracks.length === 0) {
    timelineEl.hidden = true;
    return;
  }
  timelineEl.hidden = false;
  timelineEl.replaceChildren(buildTimelineFragment(tracks, { interactive: true }));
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

function buildCookieMatrixFragment(rows) {
  const frag = document.createDocumentFragment();
  for (const row of rows) {
    const div = document.createElement('div');
    div.className = 'cookie-matrix-row';
    div.dataset.tone = row.tone;
    if (row.role) {
      div.dataset.role = row.role;
    }
    const fallbackIdx = row.tokenIndex ?? row.index;
    const tokenIndices = Array.isArray(row.indices) && row.indices.length > 0
      ? row.indices.filter((idx) => idx !== null && idx !== undefined)
      : (fallbackIdx !== null && fallbackIdx !== undefined ? [fallbackIdx] : []);
    if (tokenIndices.length > 0) {
      div.dataset.index = String(tokenIndices[0]);
      div.dataset.indices = tokenIndices.join(' ');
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
  return frag;
}

function renderCookieMatrix(rows) {
  if (!rows || rows.length === 0) {
    cookieMatrixEl.hidden = true;
    cookieMatrixListEl.replaceChildren();
    return;
  }
  cookieMatrixEl.hidden = false;
  cookieMatrixListEl.replaceChildren(buildCookieMatrixFragment(rows));
}

function createCitationEl(source) {
  if (!source || !source.url || !source.label) return null;
  const cite = document.createElement('cite');
  cite.className = 'synthesis-fact-source';
  const link = document.createElement('a');
  link.href = source.url;
  link.rel = 'noopener';
  link.textContent = source.label;
  cite.append(document.createTextNode(' ('), link, document.createTextNode(')'));
  return cite;
}

function renderRichText(el, text, tokens, { family = 'other', headerName = '' } = {}) {
  el.replaceChildren();
  const parts = tokenizeInlineDirectives(text, {
    family,
    headerName,
    tokens,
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

function renderSynthesis(synthesis, { family = 'other', headerName = '', tokens = [], quickFix = null } = {}) {
  synthesisTextEl.textContent = synthesis.summary || '';
  const citedLabels = new Set();

  if (synthesis.bestFor) {
    synthesisUseEl.hidden = false;
    const text = synthesis.bestFor.trim();
    const formattedUse = /^best for\b/i.test(text)
      ? text
      : `Best for ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
    renderRichText(synthesisUseEl, formattedUse, tokens, { family, headerName });
    const useCite = createCitationEl(synthesis.bestForSource);
    if (useCite) {
      synthesisUseEl.append(useCite);
      citedLabels.add(synthesis.bestForSource.label);
    }
  } else {
    synthesisUseEl.hidden = true;
    synthesisUseEl.textContent = '';
  }

  if (synthesis.note || quickFix) {
    synthesisNoteEl.hidden = false;
    if (synthesis.note) {
      const noteText = synthesis.note.trim();
      const formatted = formatNotePrefix(noteText);
      renderRichText(synthesisNoteEl, formatted, tokens, { family, headerName });
      if (synthesis.noteSource && !citedLabels.has(synthesis.noteSource.label)) {
        const noteCite = createCitationEl(synthesis.noteSource);
        if (noteCite) synthesisNoteEl.append(noteCite);
      }
    } else {
      synthesisNoteEl.textContent = 'Fix available:';
    }
    if (quickFix) {
      synthesisNoteEl.append(
        document.createTextNode(' '),
        createQuickFixButton(quickFix.label, () => {
          const entry = getActiveEntry();
          if (!entry) return;
          runViewTransition(() => {
            entry.value = quickFix.nextValue;
            recordHistory(entry.value, { anchor: entry.value.length, focus: entry.value.length });
            renderActive({ syncUrl: true, immediateUrl: true, historyMode: 'replace' });
          });
          announce(quickFix.announcement);
        }),
      );
    }
    synthesisFactEl.hidden = true;
  } else {
    synthesisNoteEl.hidden = true;
    synthesisNoteEl.textContent = '';
    if (synthesis.fact) {
      synthesisFactEl.hidden = false;
      synthesisFactEl.replaceChildren();
      if (typeof synthesis.fact === 'string') {
        renderRichText(synthesisFactEl, `Fact: ${synthesis.fact}`, tokens, { family, headerName });
      } else {
        renderRichText(synthesisFactEl, `Fact: ${synthesis.fact.text || ''}`, tokens, { family, headerName });
        if (synthesis.fact.source) {
          const cite = document.createElement('cite');
          cite.className = 'synthesis-fact-source';
          const link = document.createElement('a');
          link.href = 'https://httparchive.org';
          link.rel = 'noopener';
          link.textContent = 'HTTP Archive';
          cite.append(document.createTextNode(' ('), link, document.createTextNode(`, ${ARCHIVE_STATS.label})`));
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

const wideViewportMql = window.matchMedia('(min-width: 760px)');

function applyTextFitFallback() {
  if (supportsTextFit || !wideViewportMql.matches) {
    headerEditorEl.style.removeProperty('--text-fit-scale');
    return;
  }
  headerEditorEl.style.removeProperty('--text-fit-scale');
  const available = explainerEl.clientWidth;
  const natural = headerInputEl.scrollWidth;
  if (natural > available && available > 0) {
    let scale = Math.max(0.4, (available - 12) / natural);
    headerEditorEl.style.setProperty('--text-fit-scale', scale.toFixed(4));
    const after = headerInputEl.scrollWidth;
    if (after > headerInputEl.clientWidth && after > 0) {
      scale = Math.max(0.4, scale * ((headerInputEl.clientWidth - 4) / after));
      headerEditorEl.style.setProperty('--text-fit-scale', scale.toFixed(4));
    }
  }
}

function layoutDiagram() {
  const n = currentTokens.length;
  const tokenEls = Array.from(headerInputEl.querySelectorAll('.token'));
  const annotationEls = Array.from(annotationsEl.querySelectorAll('.annotation'));

  tokenEls.forEach((el) => {
    delete el.dataset.allowWrap;
  });

  if (n === 0 || tokenEls.length !== n || annotationEls.length !== n) {
    diagramShellEl.dataset.mode = 'ledger';
    explainerEl.dataset.layout = 'ledger';
    delete diagramShellEl.dataset.positioned;
    diagramShellEl.style.height = '';
    diagramShellEl.style.minHeight = '';
    diagramSvgEl.replaceChildren();
    headerEditorEl.style.removeProperty('--text-fit-scale');
    syncObservedAnnotationHeights([]);
    return;
  }

  const isNarrowViewport = !wideViewportMql.matches;
  const tooManyTokens = n > 5;

  if (!isNarrowViewport && !tooManyTokens) {
    // Always reset both layout and diagram mode to full-width single-line before measuring
    // so transitioning from wrapped ledger back to single-line brackets is reversible.
    explainerEl.dataset.layout = 'brackets';
    diagramShellEl.dataset.mode = 'brackets';
    applyTextFitFallback();
  }

  const availableWidth = explainerEl.clientWidth;
  const shellRect = diagramShellEl.getBoundingClientRect();
  const tokenRects = tokenEls.map((el) => el.getBoundingClientRect());
  const firstTop = tokenRects[0].top;
  const wraps = tokenRects.some((r) => Math.abs(r.top - firstTop) > 10);
  const lastTokenRight = tokenRects[tokenRects.length - 1].right;
  const firstTokenLeft = tokenRects[0].left;
  const overflows =
    (lastTokenRight - firstTokenLeft) > availableWidth + 1 ||
    headerInputEl.scrollWidth > headerInputEl.clientWidth + 1;

  const shellWidth = shellRect.width;
  const colGap = 24;
  const maxColWidth = Math.min(250, Math.floor((shellWidth - colGap * (n - 1)) / n));
  const crampedColumns = maxColWidth < 155;

  if (isNarrowViewport || tooManyTokens || wraps || overflows || crampedColumns) {
    diagramShellEl.dataset.mode = 'ledger';
    explainerEl.dataset.layout = 'ledger';
    delete diagramShellEl.dataset.positioned;
    diagramShellEl.style.height = '';
    diagramShellEl.style.minHeight = '';
    diagramSvgEl.replaceChildren();
    headerEditorEl.style.removeProperty('--text-fit-scale');
    syncObservedAnnotationHeights([]);
    annotationEls.forEach((el) => {
      el.style.left = '';
      el.style.top = '';
      el.style.width = '';
    });
    // Allow wrapping only for individual tokens wider than the editor content box.
    // Measure each token's natural single-line width cleanly before enabling wrap.
    const inputStyle = getComputedStyle(headerInputEl);
    const padX = (parseFloat(inputStyle.paddingLeft) || 0) + (parseFloat(inputStyle.paddingRight) || 0);
    const maxTokenWidth = headerInputEl.clientWidth - padX - 4;
    if (maxTokenWidth > 0) {
      tokenEls.forEach((el) => { el.style.whiteSpace = 'nowrap'; });
      const tokenWidths = tokenEls.map((el) => el.getBoundingClientRect().width);
      tokenEls.forEach((el, i) => {
        el.style.whiteSpace = '';
        if (tokenWidths[i] > maxTokenWidth) {
          el.dataset.allowWrap = 'true';
        }
      });
    }
    return;
  }

  diagramShellEl.dataset.mode = 'brackets';
  diagramShellEl.dataset.positioned = 'true';
  explainerEl.dataset.layout = 'brackets';
  const minColWidth = Math.min(185, maxColWidth);

  const spans = tokenRects.map((rect, i) => {
    const x0 = Math.max(0, rect.left - shellRect.left);
    const x1 = Math.min(shellWidth, rect.right - shellRect.left);
    const mid = (x0 + x1) / 2;
    const colWidth = Math.max(minColWidth, Math.min(maxColWidth, Math.max(x1 - x0, 210)));
    return {
      index: i,
      role: currentTokens[i].role,
      x0,
      x1,
      mid,
      colWidth,
      width: colWidth,
      idealLeft: mid - colWidth / 2,
    };
  });

  const placements = resolveColumnPlacements(spans, shellWidth, colGap);

  const bracketY = 12;
  const baseStem = 46;
  const stepDelta = n <= 3 ? 28 : 22;
  const svgNS = 'http://www.w3.org/2000/svg';
  diagramSvgEl.replaceChildren();

  const dotYs = placements.map((_, i) => bracketY + baseStem + i * stepDelta);
  const maxJogY = Math.min(dotYs[0], 54) - 2;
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
      const rawJogY = Math.round(bracketY + (dotY - bracketY) * 0.32);
      const jogY = Math.min(maxJogY, rawJogY) + 0.5;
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
  diagramShellEl.style.height = '';
  diagramShellEl.style.minHeight = `${finalHeight}px`;
  syncObservedAnnotationHeights(annotationEls);
}

function scheduleLayout() {
  if (layoutRafId !== null) cancelAnimationFrame(layoutRafId);
  layoutRafId = requestAnimationFrame(() => {
    layoutRafId = null;
    layoutDiagram();
  });
}

function setActiveIndex(indices) {
  const list = normalizeActiveIndices(indices);
  if (list.length === 0) {
    delete explainerEl.dataset.activeIndex;
  } else {
    explainerEl.dataset.activeIndex = list.join(' ');
  }
  const activeSet = new Set(list);
  headerInputEl.querySelectorAll('.token').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
  annotationsEl.querySelectorAll('.annotation').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
  diagramSvgEl.querySelectorAll('.bracket-group').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
  timelineEl.querySelectorAll('.timeline-seg').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
  cookieMatrixListEl.querySelectorAll('.cookie-matrix-row').forEach((el) => {
    el.dataset.active = String(elementMatchesActiveIndices(el, activeSet));
  });
}

function buildShareUrl() {
  return buildAppUrl(window.location.origin, {
    mode: state.mode,
    entries: state.entries,
    activeEntry: getActiveEntry(),
    activeGroup: state.activeGroup,
    statusLine: state.statusLine,
  });
}

const UNREDACTED_STORAGE_PREFIX = 'headers-unredacted:';

function saveUnredactedState(href) {
  try {
    if (state.mode === 'multi') {
      const raw = serializeHttpHeaders(state.entries, state.statusLine);
      sessionStorage.setItem(UNREDACTED_STORAGE_PREFIX + href, JSON.stringify({ mode: 'multi', raw }));
    } else {
      const entry = getActiveEntry();
      sessionStorage.setItem(
        UNREDACTED_STORAGE_PREFIX + href,
        JSON.stringify({ mode: 'single', name: entry.name, value: entry.value }),
      );
    }
  } catch {}
}

function loadUnredactedState(href) {
  try {
    const rawJson = sessionStorage.getItem(UNREDACTED_STORAGE_PREFIX + href);
    if (!rawJson) return null;
    const parsed = JSON.parse(rawJson);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function syncUrl({ immediate = false, historyMode = 'replace' } = {}) {
  clearTimeout(urlSyncTimer);
  if (historyMode === 'none') return;
  const apply = () => {
    const { url, redacted } = buildShareUrl();
    const nextHref = url.toString();
    if (redacted) {
      saveUnredactedState(nextHref);
    } else {
      try { sessionStorage.removeItem(UNREDACTED_STORAGE_PREFIX + nextHref); } catch {}
    }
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
  const isMulti = state.mode === 'multi';

  brandNameEl.textContent = isMulti
    ? (state.statusLine || 'HTTP Response')
    : entry.canonicalName;
  document.title = isMulti
    ? `HTTP Headers (${state.entries.length}) · Powered by Capo`
    : `${entry.canonicalName} explainer · Powered by Capo`;

  headerSwitcherEl.querySelectorAll('[data-switch-header]').forEach((item) => {
    const isActive = !isMulti && item.dataset.switchHeader === entry.name;
    if (isActive) {
      item.setAttribute('aria-current', item.matches('a[href]') ? 'page' : 'true');
    } else {
      item.removeAttribute('aria-current');
    }
  });
  const multiSampleBtn = headerSwitcherEl.querySelector('[data-switch-action="multi-sample"]');
  if (multiSampleBtn) {
    if (isMulti) {
      multiSampleBtn.setAttribute('aria-current', 'true');
    } else {
      multiSampleBtn.removeAttribute('aria-current');
    }
  }

  renderResponseSheet();

  const analysis = analyzeEntry(entry);
  renderKeyRoles(analysis.roles, entry.canonicalName);
  renderPresetsForHeader(entry);

  if (isMulti) {
    if (shouldSync) syncUrl({ immediate: immediateUrl, historyMode });
    return;
  }

  delete explainerEl.dataset.activeIndex;

  const savedSel = preserveSelection && document.activeElement === headerInputEl
    ? getSelectionOffsets(headerInputEl)
    : null;

  headerInputLabelEl.textContent = `${entry.canonicalName} header value`;
  headerInputEl.dataset.placeholder = HEADER_DEFAULTS[entry.name] || 'Enter header value';

  currentTokens = analysis.tokens;
  renderTokensIntoInput(analysis.segments);
  headerInputEl.setAttribute(
    'aria-invalid',
    String(analysis.tokens.some((t) => t.invalid || t.diagnostic === 'error')),
  );

  if (savedSel && document.activeElement === headerInputEl) {
    setSelectionOffsets(headerInputEl, savedSel.anchor, savedSel.focus);
  }

  renderAnnotations(analysis.tokens);
  const quickFix = getHeaderQuickFix(entry.name, entry.value, analysis);
  renderSynthesis(analysis.synthesis, {
    family: analysis.family,
    headerName: analysis.headerName,
    tokens: analysis.tokens,
    quickFix,
  });
  const describedBy = ['synthesis-text'];
  if (!synthesisUseEl.hidden && synthesisUseEl.textContent) describedBy.push('synthesis-use');
  if (!synthesisNoteEl.hidden && synthesisNoteEl.textContent) describedBy.push('synthesis-note');
  headerInputEl.setAttribute('aria-describedby', describedBy.join(' '));
  renderTimeline(analysis.timeline);
  renderCookieMatrix(analysis.cookieMatrix);

  scheduleLayout();
  if (shouldSync) syncUrl({ immediate: immediateUrl, historyMode });
}

function setMultiSearchOpen(open, { focusInput = false } = {}) {
  if (!multiSearchBarEl || !multiSearchBtnEl) return;
  multiSearchBarEl.hidden = !open;
  multiSearchBtnEl.setAttribute('aria-expanded', String(open));
  if (open) {
    if (focusInput) {
      multiSearchInputEl?.focus();
      multiSearchInputEl?.select();
    }
  } else {
    const hadQuery = Boolean(state.searchQuery.trim());
    state.searchQuery = '';
    if (multiSearchInputEl) multiSearchInputEl.value = '';
    if (multiSearchCountEl) multiSearchCountEl.textContent = '';
    clearSearchHighlights();
    if (hadQuery && state.mode === 'multi') {
      renderResponseSheet();
    }
  }
}

function loadRawBlock(rawText, {
  syncUrl: shouldSync = true,
  historyMode = 'push',
  group = null,
  index = 0,
} = {}) {
  const current = getActiveEntry();
  const parsed = parseRawHttpHeaders(rawText, { defaultHeader: current ? current.name : 'cache-control' });
  const populatedBlocks = (parsed.blocks || [])
    .filter((b) => b.entries.length > 0)
    .map((b) => ({
      statusLine: b.statusLine,
      entries: b.entries.map((e) => ({ ...e })),
    }));

  state.mode = parsed.mode;
  state.blocks = parsed.mode === 'multi' ? populatedBlocks : [];
  state.activeBlockIndex = state.blocks.length > 0 ? state.blocks.length - 1 : 0;
  state.statusLine = parsed.statusLine;
  state.entries = parsed.entries.map((e) => ({ ...e }));
  state.searchQuery = '';
  setMultiSearchOpen(false);
  clearSheetUndo();

  const hasRequestedGroup =
    group === 'issues' ||
    (group && group !== 'all' && state.entries.some((e) => e.group === group));
  const targetGroup = parsed.mode === 'multi'
    ? (hasRequestedGroup ? group : 'all')
    : state.entries[0].group;
  const scopedEntries = targetGroup === 'all' || targetGroup === 'issues'
    ? state.entries
    : state.entries.filter((e) => e.group === targetGroup);
  const clampedIdx = Math.max(0, Math.min(scopedEntries.length - 1, Number(index) || 0));
  const targetEntry = scopedEntries[clampedIdx] || state.entries[0];

  state.activeGroup = targetGroup;
  state.activeEntryId = targetEntry.id;
  clearHistory();
  for (const entry of state.entries) {
    historyStore.record(entry.id, entry.value, { anchor: entry.value.length, focus: entry.value.length });
  }
  renderActive({ syncUrl: shouldSync, immediateUrl: true, historyMode });
}

function selectResponseHop(hopIndex) {
  if (state.mode !== 'multi' || state.blocks.length <= 1) return;
  const nextIdx = Math.max(0, Math.min(state.blocks.length - 1, Number(hopIndex)));
  if (nextIdx === state.activeBlockIndex) return;
  syncActiveBlockSnapshot();
  const block = state.blocks[nextIdx];
  if (!block) return;

  runViewTransition(() => {
    state.activeBlockIndex = nextIdx;
    state.statusLine = block.statusLine;
    state.entries = block.entries.map((e) => ({ ...e }));
    state.activeGroup = 'all';
    state.activeEntryId = state.entries[0]?.id || '';
    state.searchQuery = '';
    setMultiSearchOpen(false);
    clearHistory();
    for (const entry of state.entries) {
      historyStore.record(entry.id, entry.value, { anchor: entry.value.length, focus: entry.value.length });
    }
    renderActive({ syncUrl: true, immediateUrl: true, historyMode: 'push' });
  });
  announce(`Switched to hop ${nextIdx + 1}: ${block.statusLine || 'HTTP response'} (${block.entries.length} headers).`);
}

async function inspectCurrentPageHeaders() {
  try {
    const res = await fetch(`${window.location.origin}/`, {
      method: 'HEAD',
      cache: 'no-store',
    });
    const statusLine = `HTTP/2 ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
    const lines = [statusLine];
    res.headers.forEach((value, name) => {
      lines.push(`${canonicalHeaderName(name)}: ${value}`);
    });
    if (lines.length <= 1) {
      announce('No response headers were exposed by this origin.');
      return;
    }
    runViewTransition(() => {
      loadRawBlock(lines.join('\n'), { syncUrl: true, historyMode: 'push' });
    });
    announce(`Loaded ${state.entries.length} live HTTP response headers from this page.`);
  } catch {
    announce('Could not fetch live response headers for this page.');
  }
}

function switchToSingleHeader(headerName, valueOverride = null, { historyMode = 'push', syncUrl: shouldSync = true } = {}) {
  const lower = headerName.toLowerCase();
  const value = valueOverride !== null ? valueOverride : (HEADER_DEFAULTS[lower] || '');
  state.mode = 'single';
  state.statusLine = null;
  state.blocks = [];
  state.activeBlockIndex = 0;
  state.searchQuery = '';
  setMultiSearchOpen(false);
  clearSheetUndo();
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
  const isMulti = state.mode === 'multi';
  if (rawDialogTitleEl) {
    rawDialogTitleEl.textContent = isMulti ? 'Edit raw HTTP headers' : 'Paste HTTP response headers';
  }
  if (rawDialogSubmitEl) {
    rawDialogSubmitEl.textContent = isMulti ? 'Apply changes' : 'Inspect headers';
  }
  if (isMulti && state.blocks.length > 1) {
    syncActiveBlockSnapshot();
    rawDialogInputEl.value = state.blocks
      .map((b) => serializeHttpHeaders(b.entries, b.statusLine))
      .join('\n\n');
  } else {
    rawDialogInputEl.value = serializeHttpHeaders(state.entries, state.statusLine);
  }
  rawDialogEl.showModal();
  if (!isMulti) {
    rawDialogInputEl.select();
  }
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
  const isRtl = getComputedStyle(popover).direction === 'rtl';
  const alignRight = isRtl ? !alignEnd : alignEnd;
  let left = alignRight ? tRect.right - pRect.width : tRect.left;
  left = Math.max(pad, Math.min(left, window.innerWidth - pRect.width - pad));
  popover.style.top = `${Math.round(top)}px`;
  popover.style.left = `${Math.round(left)}px`;
  popover.style.right = 'auto';
}

if (!supportsPositionArea) {
  headerSwitcherEl?.addEventListener('toggle', (e) => {
    if (e.newState === 'open') {
      positionPopoverFallback(headerSwitcherEl, headerSwitcherBtnEl, { alignEnd: false, offset: 6 });
    }
  });
  window.addEventListener('resize', () => {
    if (headerSwitcherEl?.matches(':popover-open')) {
      positionPopoverFallback(headerSwitcherEl, headerSwitcherBtnEl, { alignEnd: false, offset: 6 });
    }
    if (colorKeyEl?.matches(':popover-open')) {
      positionPopoverFallback(colorKeyEl, keyBtnEl, { alignEnd: true, offset: 8 });
    }
    if (multiCopyMenuEl?.matches(':popover-open')) {
      positionPopoverFallback(multiCopyMenuEl, multiCopyBtnEl, { alignEnd: true, offset: 6 });
    }
  });
}

keyBtnEl?.setAttribute('aria-expanded', 'false');
colorKeyEl?.addEventListener('toggle', (e) => {
  const isOpen = e.newState === 'open';
  keyBtnEl?.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    const entry = getActiveEntry();
    if (entry) {
      const analysis = analyzeEntry(entry);
      renderKeyRoles(analysis.roles, entry.canonicalName);
    }
    if (!supportsPositionArea) {
      positionPopoverFallback(colorKeyEl, keyBtnEl, { alignEnd: true, offset: 8 });
    }
  }
});

// Header switcher disclosure navigation popover
let pointerOpeningSwitcher = false;
let pointerOpeningSwitcherTimer = null;

headerSwitcherBtnEl?.addEventListener('pointerdown', () => {
  clearTimeout(pointerOpeningSwitcherTimer);
  pointerOpeningSwitcher = true;
});

window.addEventListener('pointerup', () => {
  if (!pointerOpeningSwitcher) return;
  clearTimeout(pointerOpeningSwitcherTimer);
  pointerOpeningSwitcherTimer = setTimeout(() => {
    pointerOpeningSwitcher = false;
  }, 0);
});

window.addEventListener('pointercancel', () => {
  clearTimeout(pointerOpeningSwitcherTimer);
  pointerOpeningSwitcher = false;
});

headerSwitcherBtnEl?.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown') return;
  e.preventDefault();
  clearTimeout(pointerOpeningSwitcherTimer);
  pointerOpeningSwitcher = false;
  if (headerSwitcherEl.matches(':popover-open')) {
    const first = headerSwitcherMenuEl?.querySelector('a[href], button:not(:disabled)');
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
        headerSwitcherMenuEl?.querySelector(':is([aria-current="page"], [aria-current="true"]):is(a[href], button:not(:disabled))') ||
        headerSwitcherMenuEl?.querySelector('a[href], button:not(:disabled)');
      targetItem?.focus();
    }
    clearTimeout(pointerOpeningSwitcherTimer);
    pointerOpeningSwitcher = false;
  }
});

headerSwitcherEl.addEventListener('focusout', (e) => {
  if (!headerSwitcherEl.matches(':popover-open')) return;
  const nextTarget = e.relatedTarget;
  if (nextTarget && (headerSwitcherEl.contains(nextTarget) || nextTarget === headerSwitcherBtnEl)) {
    return;
  }
  if (nextTarget && typeof headerSwitcherEl.hidePopover === 'function') {
    try { headerSwitcherEl.hidePopover(); } catch {}
  }
});

headerSwitcherEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && headerSwitcherEl.matches(':popover-open')) {
    e.preventDefault();
    if (typeof headerSwitcherEl.hidePopover === 'function') {
      try { headerSwitcherEl.hidePopover(); } catch {}
    }
    headerSwitcherBtnEl?.focus();
  }
});

// Intentionally uses disclosure <nav> + manual arrow-key convenience instead of
// focusgroup="menu nomemory", because Chrome 159 leaves <a href> items as role="link"
// inside role="menu". See https://github.com/GoogleChrome/modern-web-guidance-src/issues/3873
headerSwitcherMenuEl?.addEventListener('keydown', (event) => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const items = Array.from(headerSwitcherMenuEl.querySelectorAll('a[href], button'))
    .filter((item) => !item.disabled && item.getAttribute('aria-disabled') !== 'true');
  const current = items.indexOf(document.activeElement);
  if (current < 0 || items.length === 0) return;
  const next = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? items.length - 1
      : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
  event.preventDefault();
  items[next].focus({ preventScroll: true });
});

headerSwitcherEl.addEventListener('click', (e) => {
  const item = e.target.closest('a[href], button');
  if (!item) return;
  if (typeof headerSwitcherEl.hidePopover === 'function') {
    try { headerSwitcherEl.hidePopover(); } catch {}
  }
  if (item.matches('a[href]') && (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) {
    return;
  }
  if (item.dataset.switchHeader) {
    if (item.matches('a[href]')) e.preventDefault();
    const targetName = item.dataset.switchHeader.toLowerCase();
    // Preserve pasted multi-header block when selecting a header that already exists in it
    if (state.mode === 'multi') {
      const existing = state.entries.find((entry) => entry.name.toLowerCase() === targetName);
      if (existing) {
        if (state.activeGroup !== 'all' && state.activeGroup !== existing.group) {
          state.activeGroup = 'all';
        }
        state.activeEntryId = existing.id;
        renderActive({ syncUrl: true, historyMode: 'push' });
        const plateEl = responseGroupsEl?.querySelector(`.header-plate[data-entry-id="${CSS.escape(existing.id)}"]`);
        plateEl?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
        plateEl?.querySelector('.plate-value')?.focus({ preventScroll: true });
        announce(`Focused ${existing.canonicalName} in multi-header response.`);
        return;
      }
    }
    // Preserve custom edits when re-selecting the already-active header in single mode
    if (state.mode === 'single' && getActiveEntry().name.toLowerCase() === targetName) {
      announce(`${getActiveEntry().canonicalName} is already active.`);
      return;
    }
    runViewTransition(() => {
      switchToSingleHeader(targetName);
    });
  } else if (item.dataset.switchAction === 'multi-sample') {
    runViewTransition(() => {
      loadRawBlock(SAMPLE_MULTI_RESPONSE, { syncUrl: true, historyMode: 'push' });
    });
    announce('Loaded multi-header HTTP response example.');
  } else if (item.dataset.switchAction === 'inspect-self') {
    inspectCurrentPageHeaders();
  }
});

// Top-bar Paste headers / Edit raw button
rawBtnEl.addEventListener('click', openRawDialog);

// Top-bar toolbar keyboard fallback (MWG toolbar + focusgroup)
// TODO(baseline/focusgroup): Remove manual toolbar roving-tabindex fallback.
const topbarToolbarEl = document.querySelector('.topbar-actions[focusgroup~="toolbar"]');
if (!supportsFocusGroup && topbarToolbarEl) {
  const toolbarItems = Array.from(topbarToolbarEl.querySelectorAll('button'))
    .filter((btn) => !btn.disabled);
  if (toolbarItems.length > 0) {
    toolbarItems.forEach((btn, i) => { btn.tabIndex = i === 0 ? 0 : -1; });
    topbarToolbarEl.addEventListener('focusin', ({ target }) => {
      if (toolbarItems.includes(target)) {
        toolbarItems.forEach((btn) => { btn.tabIndex = btn === target ? 0 : -1; });
      }
    });
    topbarToolbarEl.addEventListener('keydown', (event) => {
      const current = toolbarItems.indexOf(document.activeElement);
      if (current < 0) return;
      const rtl = getComputedStyle(topbarToolbarEl).direction === 'rtl';
      let next = -1;
      if (event.key === 'ArrowRight') next = (current + (rtl ? -1 : 1) + toolbarItems.length) % toolbarItems.length;
      else if (event.key === 'ArrowLeft') next = (current + (rtl ? 1 : -1) + toolbarItems.length) % toolbarItems.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = toolbarItems.length - 1;
      if (next < 0) return;
      event.preventDefault();
      toolbarItems[next].focus({ preventScroll: true });
    });
  }
}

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
  if (e.isComposing || e.keyCode === 229) return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    rawDialogFormEl.requestSubmit();
  }
});
rawDialogEl?.querySelectorAll('.raw-sample-btn[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => {
    clearRawDialogError();
    const key = btn.dataset.sample || 'default';
    rawDialogInputEl.value = RAW_SAMPLES[key] || SAMPLE_MULTI_RESPONSE;
    rawDialogInputEl.focus();
  });
});
rawDialogFormEl.addEventListener('submit', (e) => {
  const text = rawDialogInputEl.value.trim();
  const current = getActiveEntry();
  const check = validateRawHeaderInput(text, { defaultHeader: current ? current.name : 'cache-control' });
  if (!check.ok) {
    e.preventDefault();
    if (rawDialogErrorEl) {
      rawDialogErrorEl.textContent = '';
      rawDialogErrorEl.hidden = false;
      void rawDialogErrorEl.offsetWidth;
      rawDialogErrorEl.textContent = check.error;
      rawDialogInputEl.setAttribute('aria-invalid', 'true');
      rawDialogInputEl.setAttribute('aria-describedby', 'raw-dialog-error raw-dialog-hint');
    }
    rawDialogInputEl.focus();
    return;
  }
  clearRawDialogError();
  runViewTransition(() => {
    loadRawBlock(text, { syncUrl: true, historyMode: 'push' });
  });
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

// Group filter strip, redirect hops, search bar, export menu, add form, and sheet interactions
function selectGroupFilter(groupId, { historyMode = 'push' } = {}) {
  const health = summarizeResponseHealth(state.entries);
  if (groupId === 'issues') {
    if (health.issueCount === 0) return;
  } else if (groupId !== 'all' && getEntriesInGroup(groupId).length === 0) {
    return;
  }
  state.activeGroup = groupId;
  const visibleEntries = groupId === 'issues'
    ? state.entries.filter((e) => health.issueEntryIds.has(e.id))
    : groupId === 'all'
      ? state.entries
      : getEntriesInGroup(groupId);
  if (visibleEntries.length > 0 && !visibleEntries.some((e) => e.id === state.activeEntryId)) {
    state.activeEntryId = visibleEntries[0].id;
  }
  renderActive({ syncUrl: true, historyMode });
  scrollActiveGroupFilterIntoView();
  if (groupId === 'all') {
    announce(`Showing all ${state.entries.length} headers.`);
  } else if (groupId === 'issues') {
    announce(`Filtered to ${visibleEntries.length} header${visibleEntries.length === 1 ? '' : 's'} with issues.`);
  } else {
    const groupMeta = HEADER_GROUPS.find((g) => g.id === groupId);
    const groupLabel = groupMeta ? groupMeta.label : groupId;
    announce(`Filtered to ${groupLabel} (${visibleEntries.length} header${visibleEntries.length === 1 ? '' : 's'}).`);
  }
}

groupFiltersEl?.addEventListener('click', (e) => {
  const btn = e.target.closest('.group-filter[data-group]');
  if (!btn || btn.dataset.group === state.activeGroup) return;
  selectGroupFilter(btn.dataset.group, { historyMode: 'push' });
});

responseHopsEl?.addEventListener('click', (e) => {
  const btn = e.target.closest('.response-hop-btn[data-hop-index]');
  if (!btn) return;
  selectResponseHop(Number(btn.dataset.hopIndex));
});

// Live multi-header search filter with CSS Custom Highlight API
multiSearchBtnEl?.addEventListener('click', () => {
  const willOpen = multiSearchBarEl?.hidden;
  setMultiSearchOpen(Boolean(willOpen), { focusInput: Boolean(willOpen) });
});

multiSearchInputEl?.addEventListener('input', () => {
  state.searchQuery = multiSearchInputEl.value;
  renderResponseSheet();
});

multiSearchInputEl?.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    if (multiSearchInputEl.value) {
      state.searchQuery = '';
      multiSearchInputEl.value = '';
      renderResponseSheet();
    } else {
      setMultiSearchOpen(false);
      multiSearchBtnEl?.focus();
    }
  }
});

multiSearchClearEl?.addEventListener('click', () => {
  setMultiSearchOpen(false);
  multiSearchBtnEl?.focus();
});

// Multi-header Copy export menu (MWG menu pattern: button commands + focusgroup="menu nomemory")
let multiCopyResetTimer = null;
let pointerOpeningExportMenu = false;
let pointerOpeningExportMenuTimer = null;

multiCopyBtnEl?.addEventListener('pointerdown', () => {
  clearTimeout(pointerOpeningExportMenuTimer);
  pointerOpeningExportMenu = true;
});

window.addEventListener('pointerup', () => {
  if (!pointerOpeningExportMenu) return;
  clearTimeout(pointerOpeningExportMenuTimer);
  pointerOpeningExportMenuTimer = setTimeout(() => {
    pointerOpeningExportMenu = false;
  }, 0);
});

window.addEventListener('pointercancel', () => {
  clearTimeout(pointerOpeningExportMenuTimer);
  pointerOpeningExportMenu = false;
});

// TODO(baseline/invoker-commands): Remove click togglePopover fallback on #multi-copy-btn.
if (!supportsInvokerCommands) {
  multiCopyBtnEl?.addEventListener('click', () => {
    if (typeof multiCopyMenuEl?.togglePopover === 'function') {
      multiCopyMenuEl.togglePopover();
    }
  });
}

multiCopyBtnEl?.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown') return;
  e.preventDefault();
  clearTimeout(pointerOpeningExportMenuTimer);
  pointerOpeningExportMenu = false;
  if (multiCopyMenuEl?.matches(':popover-open')) {
    multiCopyMenuListEl?.querySelector('button:not(:disabled)')?.focus();
  } else {
    multiCopyBtnEl.click();
  }
});

multiCopyMenuEl?.addEventListener('toggle', (e) => {
  const isOpen = e.newState === 'open';
  multiCopyBtnEl?.setAttribute('aria-expanded', String(isOpen));
  if (isOpen) {
    if (!supportsPositionArea) {
      positionPopoverFallback(multiCopyMenuEl, multiCopyBtnEl, { alignEnd: true, offset: 6 });
    }
    if (!pointerOpeningExportMenu) {
      multiCopyMenuListEl?.querySelector('button:not(:disabled)')?.focus();
    }
    clearTimeout(pointerOpeningExportMenuTimer);
    pointerOpeningExportMenu = false;
  }
});

multiCopyMenuEl?.addEventListener('focusout', (e) => {
  if (!multiCopyMenuEl.matches(':popover-open')) return;
  const nextTarget = e.relatedTarget;
  if (nextTarget && (multiCopyMenuEl.contains(nextTarget) || nextTarget === multiCopyBtnEl)) {
    return;
  }
  if (nextTarget && typeof multiCopyMenuEl.hidePopover === 'function') {
    try { multiCopyMenuEl.hidePopover(); } catch {}
  }
});

multiCopyMenuEl?.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && multiCopyMenuEl.matches(':popover-open')) {
    e.preventDefault();
    if (typeof multiCopyMenuEl.hidePopover === 'function') {
      try { multiCopyMenuEl.hidePopover(); } catch {}
    }
    multiCopyBtnEl?.focus();
  }
});

// TODO(baseline/focusgroup): Remove manual menu role/menuitem and arrow-key fallback for #multi-copy-menu.
if (!supportsFocusGroup && multiCopyMenuListEl) {
  multiCopyMenuListEl.setAttribute('role', 'menu');
  const items = Array.from(multiCopyMenuListEl.querySelectorAll('button'));
  items.forEach((btn) => { btn.setAttribute('role', 'menuitem'); });
  multiCopyMenuListEl.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const enabled = items.filter((b) => !b.disabled);
    const current = enabled.indexOf(document.activeElement);
    if (current < 0 || enabled.length === 0) return;
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? enabled.length - 1
        : (current + (event.key === 'ArrowUp' ? -1 : 1) + enabled.length) % enabled.length;
    event.preventDefault();
    enabled[next].focus({ preventScroll: true });
  });
}

function showMultiCopyFeedback(label, srMessage) {
  clearTimeout(multiCopyResetTimer);
  if (multiCopyLabelEl) multiCopyLabelEl.textContent = label;
  if (multiCopyBtnEl) multiCopyBtnEl.dataset.copied = 'true';
  announce(srMessage);
  multiCopyResetTimer = setTimeout(() => {
    if (multiCopyLabelEl) multiCopyLabelEl.textContent = 'Copy';
    if (multiCopyBtnEl) delete multiCopyBtnEl.dataset.copied;
  }, 2000);
}

multiCopyMenuEl?.addEventListener('click', async (e) => {
  const item = e.target.closest('.export-menu-item[data-export]');
  if (!item) return;
  if (typeof multiCopyMenuEl.hidePopover === 'function') {
    try { multiCopyMenuEl.hidePopover(); } catch {}
  }
  multiCopyBtnEl?.focus({ preventScroll: true });

  const kind = item.dataset.export;
  try {
    if (kind === 'markdown') {
      const shareUrl = buildShareUrl().url.toString();
      const { markdown, redacted } = buildMarkdownAudit(state.entries, {
        statusLine: state.statusLine,
        shareUrl,
        redact: true,
      });
      await navigator.clipboard.writeText(markdown);
      showMultiCopyFeedback(
        redacted ? 'Copied audit' : 'Copied audit',
        redacted
          ? 'Copied redacted Markdown audit report to clipboard.'
          : 'Copied Markdown audit report to clipboard.',
      );
    } else {
      const serialized = serializeHttpHeaders(state.entries, state.statusLine);
      await navigator.clipboard.writeText(serialized);
      showMultiCopyFeedback(
        'Copied',
        `Copied ${state.entries.length} HTTP header${state.entries.length === 1 ? '' : 's'} to clipboard.`,
      );
    }
  } catch {
    announce('Failed to copy to clipboard.');
  }
});

// Inline "+ Add header" composer at bottom of multi-header sheet
plateAddNameEl?.addEventListener('input', () => {
  if (!plateAddValueEl) return;
  const raw = plateAddNameEl.value.trim();
  const colonIdx = raw.indexOf(':');
  const candidate = (colonIdx > 0 ? raw.slice(0, colonIdx) : raw).trim().toLowerCase();
  plateAddValueEl.placeholder = HEADER_DEFAULTS[candidate] || 'value (optional for known headers)';
});

plateAddFormEl?.addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.mode !== 'multi') return;
  let namePart = (plateAddNameEl?.value || '').trim();
  let valPart = (plateAddValueEl?.value || '').trim();

  // Support pasting "Header-Name: value" directly into the header name box
  const colonIdx = namePart.indexOf(':');
  if (colonIdx > 0) {
    const rest = namePart.slice(colonIdx + 1).trim();
    namePart = namePart.slice(0, colonIdx).trim();
    if (!valPart && rest) valPart = rest;
  }

  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(namePart)) {
    plateAddNameEl?.focus();
    announce('Enter a valid HTTP header name, such as Vary or Strict-Transport-Security.');
    return;
  }

  const lower = namePart.toLowerCase();
  const canonical = canonicalHeaderName(lower);
  const value = valPart || HEADER_DEFAULTS[lower] || '';
  const group = classifyHeaderGroup(lower);
  const newEntry = {
    id: `${lower}-${Date.now()}`,
    name: lower,
    canonicalName: canonical,
    value,
    group,
  };

  pushSheetUndo(`adding ${canonical}`);
  state.entries.push(newEntry);
  state.activeEntryId = newEntry.id;
  syncActiveBlockSnapshot();
  if (state.searchQuery.trim()) {
    setMultiSearchOpen(false);
  }
  if (state.activeGroup !== 'all' && state.activeGroup !== group) {
    state.activeGroup = 'all';
  }
  historyStore.record(newEntry.id, newEntry.value, { anchor: newEntry.value.length, focus: newEntry.value.length });

  if (plateAddNameEl) plateAddNameEl.value = '';
  if (plateAddValueEl) {
    plateAddValueEl.value = '';
    plateAddValueEl.placeholder = 'value (optional for known headers)';
  }

  runViewTransition(
    () => {
      renderActive({ syncUrl: true, immediateUrl: true, historyMode: 'push' });
    },
    {
      focusAfter: () => {
        const plateEl = responseGroupsEl?.querySelector(`.header-plate[data-entry-id="${CSS.escape(newEntry.id)}"]`);
        plateEl?.scrollIntoView({ behavior: reducedMotionMql.matches ? 'auto' : 'smooth', block: 'center' });
        const valEl = plateEl?.querySelector('.plate-value');
        if (valEl) {
          valEl.focus({ preventScroll: true });
          if (newEntry.value) selectAllInElement(valEl);
        }
      },
    },
  );
  announce(`Added ${canonical} header.`);
});

function jumpToHeaderPlate(headerLower) {
  const entry = state.entries.find((e) => e.name.toLowerCase() === headerLower);
  if (!entry) return;
  let plateEl = responseGroupsEl?.querySelector(`.header-plate[data-entry-id="${CSS.escape(entry.id)}"]`);
  if (!plateEl) {
    if (state.searchQuery.trim()) setMultiSearchOpen(false);
    state.activeGroup = 'all';
    state.activeEntryId = entry.id;
    renderActive({ syncUrl: true, historyMode: 'replace' });
    plateEl = responseGroupsEl?.querySelector(`.header-plate[data-entry-id="${CSS.escape(entry.id)}"]`);
  }
  if (!plateEl) return;
  state.activeEntryId = entry.id;
  clearNoteHighlight();
  plateEl.scrollIntoView({ behavior: reducedMotionMql.matches ? 'auto' : 'smooth', block: 'center' });
  plateEl.dataset.justJumped = 'true';
  setTimeout(() => { delete plateEl.dataset.justJumped; }, 950);
  const valEl = plateEl.querySelector('.plate-value');
  if (valEl) {
    pendingPointerFocus = true;
    valEl.focus({ preventScroll: true });
  }
  announce(`Jumped to ${entry.canonicalName}.`);
}

multiExitBtnEl?.addEventListener('click', () => {
  const active = getActiveEntry();
  const target = HEADER_DEFAULTS[active.name] ? active.name : 'cache-control';
  runViewTransition(
    () => {
      switchToSingleHeader(target, active.name === target ? active.value : HEADER_DEFAULTS[target], { historyMode: 'push' });
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
    { focusAfter: () => headerSwitcherBtnEl?.focus({ preventScroll: true }) },
  );
});

// Delegated interactions inside the vertical annotated response sheet
responseGroupsEl?.addEventListener('click', (e) => {
  const focusBtn = e.target.closest('.plate-focus-btn[data-focus-entry]');
  if (focusBtn) {
    const plateEl = focusBtn.closest('.header-plate');
    const entry = state.entries.find((item) => item.id === focusBtn.dataset.focusEntry);
    if (entry) {
      runViewTransition(
        () => {
          switchToSingleHeader(entry.name, entry.value, { historyMode: 'push' });
          window.scrollTo({ top: 0, behavior: 'instant' });
        },
        {
          morphPlateEl: plateEl,
          focusAfter: () => headerInputEl?.focus({ preventScroll: true }),
        },
      );
    }
    return;
  }

  const removeBtn = e.target.closest('.plate-remove-btn[data-remove-entry]');
  if (removeBtn) {
    if (state.entries.length <= 1) return;
    const targetId = removeBtn.dataset.removeEntry;
    const removed = state.entries.find((item) => item.id === targetId);
    if (!removed) return;
    pushSheetUndo(`removing ${removed.canonicalName}`);
    runViewTransition(() => {
      state.entries = state.entries.filter((item) => item.id !== targetId);
      if (!state.entries.some((item) => item.id === state.activeEntryId) && state.entries.length > 0) {
        state.activeEntryId = state.entries[0].id;
      }
      syncActiveBlockSnapshot();
      renderActive({ syncUrl: true, immediateUrl: true, historyMode: 'push' });
    });
    announce(`Removed ${removed.canonicalName}. Press Command or Control Z to undo.`);
    return;
  }

  const jumpBtn = e.target.closest('.note-header-jump[data-jump-header]');
  if (jumpBtn) {
    jumpToHeaderPlate(jumpBtn.dataset.jumpHeader);
    return;
  }

  // Click any plate annotation (desktop/mouse) to select and edit that exact token inline
  if (lastSyncPointerType !== 'touch' && !e.target.closest('a, button')) {
    const ann = e.target.closest('.plate-annotation[data-index]');
    if (ann) {
      const existingSel = window.getSelection();
      if (existingSel && !existingSel.isCollapsed && ann.contains(existingSel.anchorNode)) {
        return;
      }
      const plateEl = ann.closest('.header-plate');
      const valueEl = plateEl?.querySelector('.plate-value');
      const idx = ann.dataset.index;
      const tokenEl = valueEl?.querySelector(`.token[data-index="${CSS.escape(idx)}"]`);
      if (valueEl && tokenEl) {
        pendingPointerFocus = true;
        valueEl.focus({ preventScroll: true });
        selectAllInElement(tokenEl);
        setPlateActiveIndex(plateEl, [idx]);
      }
    }
  }
});

responseGroupsEl?.addEventListener('pointerdown', (e) => {
  const valueEl = e.target.closest('.plate-value[data-entry-id]');
  if (!valueEl) return;
  pendingPointerFocus = true;
  if (document.activeElement === valueEl) {
    valueEl.dataset.pointerFocus = 'true';
  }
});

responseGroupsEl?.addEventListener('focusin', (e) => {
  const valueEl = e.target.closest('.plate-value[data-entry-id]');
  if (valueEl) {
    if (pendingPointerFocus) {
      valueEl.dataset.pointerFocus = 'true';
      pendingPointerFocus = false;
    } else {
      delete valueEl.dataset.pointerFocus;
    }
    const entry = state.entries.find((item) => item.id === valueEl.dataset.entryId);
    if (entry) {
      state.activeEntryId = entry.id;
      const analysis = analyzeEntry(entry);
      renderKeyRoles(analysis.roles, entry.canonicalName);
    }
    return;
  }
  const noteEl = e.target.closest('.group-note[data-related-headers]');
  if (noteEl) {
    const names = noteEl.dataset.relatedHeaders.split(',').filter(Boolean);
    highlightRelatedHeaders(names);
  }
});

responseGroupsEl?.addEventListener('focusout', (e) => {
  const valueEl = e.target.closest('.plate-value[data-entry-id]');
  if (valueEl) {
    delete valueEl.dataset.pointerFocus;
    const plateEl = valueEl.closest('.header-plate');
    if (plateEl?.dataset.pendingDensity) {
      plateEl.dataset.density = plateEl.dataset.pendingDensity;
      delete plateEl.dataset.pendingDensity;
    }
  }
  const noteEl = e.target.closest('.group-note[data-related-headers]');
  if (noteEl) {
    if (e.relatedTarget && noteEl.contains(e.relatedTarget)) return;
    clearNoteHighlight();
  }
});

responseGroupsEl?.addEventListener('compositionstart', (e) => {
  if (e.target.closest('.plate-value[data-entry-id]')) isComposing = true;
});

responseGroupsEl?.addEventListener('compositionend', (e) => {
  const valueEl = e.target.closest('.plate-value[data-entry-id]');
  if (!valueEl) return;
  isComposing = false;
  const entry = state.entries.find((item) => item.id === valueEl.dataset.entryId);
  const plateEl = valueEl.closest('.header-plate');
  if (!entry || !plateEl) return;
  state.activeEntryId = entry.id;
  entry.value = getElementHeaderValue(valueEl);
  recordHistory(entry.value, getSelectionOffsets(valueEl));
  updatePlateInPlace(plateEl, entry, { preserveSelection: true });
  refreshResponseSheetInterplay();
  syncUrl({ immediate: false, historyMode: 'replace' });
});

responseGroupsEl?.addEventListener('keydown', (e) => {
  const valueEl = e.target.closest('.plate-value[data-entry-id]');
  if (!valueEl) return;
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

responseGroupsEl?.addEventListener('paste', (e) => {
  const valueEl = e.target.closest('.plate-value[data-entry-id]');
  if (!valueEl) return;
  e.preventDefault();
  const rawPasted = e.clipboardData?.getData('text/plain') || '';
  const trimmed = rawPasted.trim();
  const looksMulti = trimmed.includes('\n') && /^([A-Za-z][A-Za-z0-9-]*\s*:|HTTP\/\d)/im.test(trimmed);
  if (looksMulti) {
    loadRawBlock(trimmed, { syncUrl: true });
    announce(`Parsed ${state.entries.length} HTTP headers from pasted block.`);
    return;
  }
  const pasted = rawPasted.replace(/[\r\n]+/g, ' ');
  const cur = getElementHeaderValue(valueEl);
  const sel = getSelectionOffsets(valueEl);
  const start = sel ? Math.min(sel.anchor, sel.focus) : cur.length;
  const end = sel ? Math.max(sel.anchor, sel.focus) : cur.length;
  const next = cur.slice(0, start) + pasted + cur.slice(end);
  const caret = start + pasted.length;
  const entry = state.entries.find((item) => item.id === valueEl.dataset.entryId);
  const plateEl = valueEl.closest('.header-plate');
  if (!entry || !plateEl) return;
  state.activeEntryId = entry.id;
  entry.value = next;
  recordHistory(next, { anchor: caret, focus: caret });
  updatePlateInPlace(plateEl, entry, { preserveSelection: false });
  setSelectionOffsets(valueEl, caret, caret);
  refreshResponseSheetInterplay();
  syncUrl({ immediate: false, historyMode: 'replace' });
});

responseGroupsEl?.addEventListener('input', (e) => {
  if (e.isComposing || isComposing) return;
  const valueEl = e.target.closest('.plate-value[data-entry-id]');
  if (!valueEl) return;
  const entry = state.entries.find((item) => item.id === valueEl.dataset.entryId);
  const plateEl = valueEl.closest('.header-plate');
  if (!entry || !plateEl) return;
  state.activeEntryId = entry.id;
  entry.value = getElementHeaderValue(valueEl);
  recordHistory(entry.value, getSelectionOffsets(valueEl), { coalesce: true });
  updatePlateInPlace(plateEl, entry, { preserveSelection: true });
  refreshResponseSheetInterplay();
  syncUrl({ immediate: false, historyMode: 'replace' });
});

responseGroupsEl?.addEventListener('pointerover', (e) => {
  if (e.pointerType === 'touch') return;
  const noteEl = e.target.closest('.group-note[data-related-headers]');
  if (noteEl) {
    const names = noteEl.dataset.relatedHeaders.split(',').filter(Boolean);
    highlightRelatedHeaders(names);
    return;
  }
  const item = e.target.closest('.plate-annotation[data-index], .timeline-seg[data-index], .cookie-matrix-row[data-index]');
  if (item) {
    if (item.closest('.timeline[data-scrubbing="true"]')) return;
    setPlateActiveIndex(item.closest('.header-plate'), parseElementIndices(item));
  }
});

responseGroupsEl?.addEventListener('pointerout', (e) => {
  if (e.pointerType === 'touch') return;
  const noteEl = e.target.closest('.group-note[data-related-headers]');
  if (noteEl && (!e.relatedTarget || !noteEl.contains(e.relatedTarget))) {
    const focusedNote = responseGroupsEl.querySelector('.group-note[data-related-headers]:focus-within');
    if (focusedNote) {
      const names = focusedNote.dataset.relatedHeaders.split(',').filter(Boolean);
      highlightRelatedHeaders(names);
    } else {
      clearNoteHighlight();
    }
    return;
  }
  const item = e.target.closest('.plate-annotation[data-index], .timeline-seg[data-index], .cookie-matrix-row[data-index]');
  if (item && (!e.relatedTarget || !item.contains(e.relatedTarget))) {
    if (item.closest('.timeline[data-scrubbing="true"]')) return;
    setPlateActiveIndex(item.closest('.header-plate'), null);
  }
});

// Presets & Random dice
presetsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.preset-btn');
  if (!btn) return;
  if (btn.dataset.switchHeader) {
    runViewTransition(() => {
      switchToSingleHeader(btn.dataset.switchHeader, null, { historyMode: 'push' });
    });
    return;
  }
  if (btn.dataset.switchAction === 'multi-sample') {
    runViewTransition(() => {
      loadRawBlock(SAMPLE_MULTI_RESPONSE, { syncUrl: true, historyMode: 'push' });
    });
    return;
  }
  if (btn.dataset.switchAction === 'exit-multi') {
    const active = getActiveEntry();
    const target = HEADER_DEFAULTS[active.name] ? active.name : 'cache-control';
    runViewTransition(
      () => {
        switchToSingleHeader(target, active.name === target ? active.value : HEADER_DEFAULTS[target], { historyMode: 'push' });
        window.scrollTo({ top: 0, behavior: 'instant' });
      },
      { focusAfter: () => headerSwitcherBtnEl?.focus({ preventScroll: true }) },
    );
    return;
  }
  if (btn.dataset.value !== undefined) {
    const entry = getActiveEntry();
    if (entry.value.trim() === btn.dataset.value) return;
    runViewTransition(() => {
      entry.value = btn.dataset.value;
      recordHistory(entry.value, { anchor: entry.value.length, focus: entry.value.length });
      renderActive({ syncUrl: true, historyMode: 'replace' });
    });
    announce(`Loaded preset: ${btn.textContent}`);
  }
});

function renderDiePips(face) {
  if (!diceIconEl || !dicePipsEl) return;
  const coords = DICE_PIPS[face] || DICE_PIPS[5];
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

  const nextFace = nextDieFace(currentDieFace);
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
  runViewTransition(() => {
    entry.value = picked;
    recordHistory(picked, { anchor: picked.length, focus: picked.length });
    renderActive({ syncUrl: true });
  });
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

const URL_SCHEMES = new Set([
  'http', 'https', 'ws', 'wss', 'data', 'blob', 'ftp',
  'mailto', 'tel', 'javascript', 'filesystem', 'mediastream', 'about', 'file',
]);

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
    const isUrlScheme = namedMatch[2].startsWith('//') || URL_SCHEMES.has(pastedName);
    if (!isUrlScheme && state.mode === 'single') {
      if (pastedName !== getActiveEntry().name) {
        runViewTransition(() => {
          switchToSingleHeader(pastedName, pastedVal);
        });
        return;
      }
      // Same header pasted with its "Header-Name: " prefix: strip the prefix cleanly
      const cur = getHeaderValue();
      const sel = getSelectionOffsets(headerInputEl);
      const start = sel ? Math.min(sel.anchor, sel.focus) : 0;
      const end = sel ? Math.max(sel.anchor, sel.focus) : cur.length;
      if (cur.trim().length === 0 || (start === 0 && end >= cur.length)) {
        const entry = getActiveEntry();
        entry.value = pastedVal;
        recordHistory(pastedVal, { anchor: pastedVal.length, focus: pastedVal.length });
        renderActive({ syncUrl: true, preserveSelection: false });
        setSelectionOffsets(headerInputEl, pastedVal.length, pastedVal.length);
        return;
      }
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
  [document.documentElement, document.body, pageEl, mainEl, explainerEl, responseSheetEl].filter(Boolean),
);
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !bareBackgrounds.has(e.target)) return;
  e.preventDefault();
  const active = document.activeElement;
  if (active === headerInputEl || (active instanceof Element && active.classList.contains('plate-value'))) {
    active.blur();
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

// Keyboard shortcuts: Cmd/Ctrl+K to edit, Cmd/Ctrl+Z undo/redo, Cmd/Ctrl+Shift+C copy raw header, ? toggle Color Key
document.addEventListener('keydown', (e) => {
  pendingPointerFocus = false;
  if (e.defaultPrevented || e.isComposing) return;
  const target = e.target;
  const inHeaderInput =
    target === headerInputEl ||
    (target instanceof Node && headerInputEl.contains(target)) ||
    (target instanceof Element && Boolean(target.closest('.plate-value')));
  const inOtherEditable = !inHeaderInput && target instanceof Element && (target.matches('input, textarea, select') || target.isContentEditable);

  // Press "/" outside editable fields in multi-header mode to open and focus the filter bar
  if (
    e.key === '/' &&
    state.mode === 'multi' &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !inHeaderInput &&
    !inOtherEditable &&
    !rawDialogEl?.open
  ) {
    e.preventDefault();
    setMultiSearchOpen(true, { focusInput: true });
    return;
  }

  // Press "?" outside editable fields and open dialogs to toggle the Color Key popover
  if (
    e.key === '?' &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !inHeaderInput &&
    !inOtherEditable &&
    !rawDialogEl?.open
  ) {
    e.preventDefault();
    keyBtnEl?.click();
    return;
  }

  const mod = e.metaKey || e.ctrlKey;
  if (!mod || e.altKey) return;
  const key = e.key.toLowerCase();
  if (!e.shiftKey && key === 'k') {
    e.preventDefault();
    if (state.mode === 'multi') {
      const targetPlate =
        responseGroupsEl?.querySelector(`.plate-value[data-entry-id="${CSS.escape(state.activeEntryId)}"]`) ||
        responseGroupsEl?.querySelector('.plate-value');
      if (targetPlate) {
        targetPlate.focus();
        selectAllInElement(targetPlate);
      }
      return;
    }
    headerInputEl.focus();
    selectAllHeader();
    return;
  }
  if (e.shiftKey && key === 'c' && !inOtherEditable && !rawDialogEl?.open) {
    e.preventDefault();
    const copyBtn = document.querySelector('.copy-button');
    const serialized = state.mode === 'multi'
      ? serializeHttpHeaders(state.entries, state.statusLine)
      : `${getActiveEntry().canonicalName}: ${getActiveEntry().value.trim()}`;
    navigator.clipboard.writeText(serialized)
      .then(() => {
        if (copyBtn) reportCopy(copyBtn, true, 'Header copied');
        announce(state.mode === 'multi' ? 'Copied all HTTP headers.' : `Copied ${getActiveEntry().canonicalName} header.`);
      })
      .catch(() => {
        if (copyBtn) reportCopy(copyBtn, false);
      });
    return;
  }
  if (inOtherEditable) return;
  if (key === 'z' && !e.shiftKey) {
    if (undoHistory()) e.preventDefault();
  } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
    if (redoHistory()) e.preventDefault();
  }
});

// Global paste anywhere outside editable controls (Cmd/Ctrl+V loads pasted curl -I / headers immediately)
document.addEventListener('paste', (e) => {
  if (e.defaultPrevented || rawDialogEl?.open) return;
  const target = e.target;
  if (target instanceof Element && (target.matches('input, textarea, select') || target.isContentEditable || target.closest('[contenteditable]'))) {
    return;
  }
  const rawPasted = (e.clipboardData?.getData('text/plain') || '').trim();
  if (!rawPasted) return;
  const current = getActiveEntry();
  const check = validateRawHeaderInput(rawPasted, { defaultHeader: current ? current.name : 'cache-control' });
  if (!check.ok) return;
  e.preventDefault();
  runViewTransition(() => {
    loadRawBlock(rawPasted, { syncUrl: true, historyMode: 'push' });
  });
  announce(`Parsed ${state.entries.length} HTTP header${state.entries.length === 1 ? '' : 's'} from clipboard.`);
});

// Drag-and-drop import for .har, .http, .txt, .headers, or .json header dumps
let dragDepth = 0;
function hasDraggedFiles(e) {
  return Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
}

function hideDropOverlay() {
  dragDepth = 0;
  if (dropOverlayEl) dropOverlayEl.hidden = true;
}

window.addEventListener('dragenter', (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  dragDepth += 1;
  if (dropOverlayEl) dropOverlayEl.hidden = false;
});

window.addEventListener('dragover', (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', (e) => {
  if (!hasDraggedFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0 && dropOverlayEl) dropOverlayEl.hidden = true;
});

window.addEventListener('drop', async (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  hideDropOverlay();
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) {
    announce('File is too large to inspect (maximum 15 MB).');
    return;
  }
  try {
    const text = await file.text();
    const current = getActiveEntry();
    const check = validateRawHeaderInput(text, { defaultHeader: current ? current.name : 'cache-control' });
    if (!check.ok) {
      announce(check.error || 'No HTTP headers recognized in dropped file.');
      return;
    }
    runViewTransition(() => {
      loadRawBlock(text, { syncUrl: true, historyMode: 'push' });
    });
    announce(`Loaded ${state.entries.length} HTTP header${state.entries.length === 1 ? '' : 's'} from ${file.name}.`);
  } catch {
    announce('Could not read dropped file.');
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

  const baseMessage = ok ? (label || 'Copied') : 'Copy failed';
  let message = baseMessage;
  if (message === lastCopyMessage) message += '\u200B';
  lastCopyMessage = message;

  if (tip) {
    if (!wasShowing) {
      tip.textContent = '';
      void button.offsetWidth;
    }
    requestAnimationFrame(() => { tip.textContent = baseMessage; });
  }
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  const srMessage = ok
    ? (label === 'Copied (redacted)' ? 'Link copied with sensitive values redacted.' : 'Link copied to clipboard.')
    : 'Failed to copy link.';
  announce(srMessage);

  copyTimers.set(button, setTimeout(() => {
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    if (tip) tip.textContent = '';
  }, 2200));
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

// Delegated bidirectional hover sync across header input, annotations, timeline, and cookie matrix
let isDraggingHeaderSelection = false;
let lastSyncPointerType = '';

document.addEventListener('pointerdown', (e) => {
  lastSyncPointerType = e.pointerType || '';
}, true);

headerInputEl.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch') {
    isDraggingHeaderSelection = true;
    setActiveIndex(null);
  }
});

window.addEventListener('pointerup', () => {
  isDraggingHeaderSelection = false;
});

window.addEventListener('pointercancel', () => {
  isDraggingHeaderSelection = false;
});

for (const container of [headerInputEl, annotationsEl, timelineEl, cookieMatrixListEl]) {
  container.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    if (container === headerInputEl && (isDraggingHeaderSelection || (e.buttons & 1) !== 0)) return;
    if (container === timelineEl && timelineEl.dataset.scrubbing === 'true') return;
    const item = e.target.closest('[data-index], [data-indices]');
    if (item && container.contains(item)) {
      setActiveIndex(parseElementIndices(item));
    }
  });
  container.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    if (container === timelineEl && timelineEl.dataset.scrubbing === 'true') return;
    const item = e.target.closest('[data-index], [data-indices]');
    if (item && container.contains(item) && (!e.relatedTarget || !item.contains(e.relatedTarget))) {
      setActiveIndex(null);
    }
  });
}

// Interactive architectural timeline scrubber (works for both solo #timeline and multi-header .plate-timeline)
let activeScrubTimelineEl = null;

function isHorizontalTimelineLayout(figEl) {
  return Boolean(figEl && figEl.clientWidth > 520);
}

function pointerEventToTimelinePct(figEl, e) {
  const bar = figEl?.querySelector('.timeline-bar');
  if (!bar) return null;
  const rect = bar.getBoundingClientRect();
  if (rect.width <= 0) return null;
  return ((e.clientX - rect.left) / rect.width) * 100;
}

function bindTimelineScrubDelegation(container) {
  if (!container) return;

  container.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const figEl = activeScrubTimelineEl || e.target.closest('.timeline');
    if (!figEl || !container.contains(figEl) || !isHorizontalTimelineLayout(figEl)) return;
    const tracksWrap = e.target.closest('.timeline-tracks[data-scrubbable="true"]');
    if (!tracksWrap && activeScrubTimelineEl !== figEl) return;
    const pct = pointerEventToTimelinePct(figEl, e);
    if (pct !== null) updateTimelineScrubFor(figEl, pct);
  });

  container.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    const tracksWrap = e.target.closest('.timeline-tracks[data-scrubbable="true"]');
    const figEl = tracksWrap?.closest('.timeline');
    if (!figEl || !container.contains(figEl) || !isHorizontalTimelineLayout(figEl)) return;
    activeScrubTimelineEl = figEl;
    const pct = pointerEventToTimelinePct(figEl, e);
    if (pct !== null) updateTimelineScrubFor(figEl, pct);
  });

  container.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    const figEl = e.target.closest('.timeline');
    if (!figEl || !container.contains(figEl) || activeScrubTimelineEl === figEl) return;
    if (e.relatedTarget && figEl.contains(e.relatedTarget)) return;
    const slider = figEl.querySelector('.timeline-scrubber');
    if (slider && document.activeElement === slider) return;
    if (figEl.dataset.scrubbing === 'true') {
      clearTimelineScrubFor(figEl);
    }
  });

  container.addEventListener('input', (e) => {
    if (!e.target.matches('.timeline-scrubber')) return;
    const figEl = e.target.closest('.timeline');
    if (figEl) updateTimelineScrubFor(figEl, Number(e.target.value) / 10);
  });

  container.addEventListener('focusin', (e) => {
    if (!e.target.matches('.timeline-scrubber')) return;
    const figEl = e.target.closest('.timeline');
    if (figEl) updateTimelineScrubFor(figEl, Number(e.target.value) / 10);
  });

  container.addEventListener('focusout', (e) => {
    if (!e.target.matches('.timeline-scrubber')) return;
    const figEl = e.target.closest('.timeline');
    if (figEl) clearTimelineScrubFor(figEl);
  });
}

bindTimelineScrubDelegation(timelineEl);
bindTimelineScrubDelegation(responseGroupsEl);

window.addEventListener('pointerup', () => {
  activeScrubTimelineEl = null;
});

// Click any annotation in single-header view to select and edit that exact token in the hero
annotationsEl.addEventListener('click', (e) => {
  if (lastSyncPointerType === 'touch') return;
  if (e.target.closest('a, button')) return;
  const existingSel = window.getSelection();
  if (existingSel && !existingSel.isCollapsed && annotationsEl.contains(existingSel.anchorNode)) {
    return;
  }
  const ann = e.target.closest('.annotation[data-index]');
  if (!ann) return;
  const idx = ann.dataset.index;
  const tokenEl = headerInputEl.querySelector(`.token[data-index="${CSS.escape(idx)}"]`);
  if (!tokenEl) return;
  pendingPointerFocus = true;
  headerInputEl.focus({ preventScroll: false });
  selectAllInElement(tokenEl);
  setActiveIndex([idx]);
});

// Caret-tracking highlight: softly emphasize the annotation/bracket/timeline under the text caret while typing
function setCaretIndex(idx) {
  if (idx === null || idx === undefined) {
    delete explainerEl.dataset.caretIndex;
  } else {
    explainerEl.dataset.caretIndex = String(idx);
  }
  const matchStr = idx === null || idx === undefined ? '' : String(idx);
  annotationsEl.querySelectorAll('.annotation').forEach((el) => {
    el.dataset.caret = String(Boolean(matchStr) && el.dataset.index === matchStr);
  });
  diagramSvgEl.querySelectorAll('.bracket-group').forEach((el) => {
    el.dataset.caret = String(Boolean(matchStr) && el.dataset.index === matchStr);
  });
  timelineEl.querySelectorAll('.timeline-seg').forEach((el) => {
    el.dataset.caret = String(Boolean(matchStr) && parseElementIndices(el).includes(matchStr));
  });
  cookieMatrixListEl.querySelectorAll('.cookie-matrix-row').forEach((el) => {
    el.dataset.caret = String(Boolean(matchStr) && parseElementIndices(el).includes(matchStr));
  });
}

document.addEventListener('selectionchange', () => {
  if (state.mode !== 'single' || document.activeElement !== headerInputEl) return;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const node = sel.anchorNode;
  if (!node || !headerInputEl.contains(node)) return;
  const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const tokenEl = el?.closest?.('.token[data-index]');
  setCaretIndex(tokenEl ? tokenEl.dataset.index : null);
});

headerInputEl.addEventListener('blur', () => {
  setCaretIndex(null);
});

// Touch tap-toggle on Ledger, Timeline, and Cookie Matrix rows
for (const container of [annotationsEl, timelineEl, cookieMatrixListEl]) {
  container.addEventListener('click', (e) => {
    if (lastSyncPointerType !== 'touch') return;
    const item = e.target.closest('[data-index], [data-indices]');
    if (!item || !container.contains(item)) return;
    const indices = parseElementIndices(item);
    if (indices.length === 0) return;
    const key = indices.join(' ');
    if (explainerEl.dataset.activeIndex === key) {
      setActiveIndex(null);
    } else {
      setActiveIndex(indices);
    }
  });
}

document.addEventListener('click', (e) => {
  if (lastSyncPointerType !== 'touch' || !explainerEl.dataset.activeIndex) return;
  if (e.target.closest('#annotations [data-index], #timeline [data-index], #cookie-matrix-list [data-index]')) return;
  setActiveIndex(null);
});

// Relayout on resize, text-spacing / font-size changes, and font load
let lastObservedWidth = explainerEl.clientWidth;
let lastObservedInputHeight = headerInputEl.offsetHeight;
const lastObservedAnnotationHeights = new WeakMap();
let observedAnnotations = [];

const annotationResizeObserver = new ResizeObserver((entries) => {
  if (diagramShellEl.dataset.mode !== 'brackets') return;
  for (const entry of entries) {
    const el = entry.target;
    const nextHeight = Math.round(el.offsetHeight);
    const prevHeight = lastObservedAnnotationHeights.get(el);
    if (prevHeight !== undefined && Math.abs(nextHeight - prevHeight) > 1) {
      scheduleLayout();
      return;
    }
  }
});

function syncObservedAnnotationHeights(annotationEls) {
  for (const el of observedAnnotations) {
    annotationResizeObserver.unobserve(el);
  }
  observedAnnotations = Array.from(annotationEls);
  for (const el of observedAnnotations) {
    lastObservedAnnotationHeights.set(el, Math.round(el.offsetHeight));
    annotationResizeObserver.observe(el);
  }
}

const layoutResizeObserver = new ResizeObserver((entries) => {
  let needsLayout = false;
  for (const entry of entries) {
    if (entry.target === explainerEl) {
      const nextWidth = Math.round(entry.contentRect.width);
      if (nextWidth !== lastObservedWidth) {
        lastObservedWidth = nextWidth;
        needsLayout = true;
      }
    } else if (entry.target === headerInputEl) {
      const nextHeight = Math.round(headerInputEl.offsetHeight);
      if (Math.abs(nextHeight - lastObservedInputHeight) > 1) {
        lastObservedInputHeight = nextHeight;
        needsLayout = true;
      }
    }
  }
  if (needsLayout) scheduleLayout();
});
layoutResizeObserver.observe(explainerEl);
layoutResizeObserver.observe(headerInputEl);

wideViewportMql.addEventListener('change', scheduleLayout);
window.addEventListener('resize', scheduleLayout);
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(scheduleLayout);
}

// TODO(baseline/popover): Remove conditional @oddbird/popover-polyfill loader.
const POPOVER_POLYFILL_URL = 'https://unpkg.com/@oddbird/popover-polyfill@0.7.0/dist/popover.min.js';
if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  const s = document.createElement('script');
  s.type = 'module';
  // TODO(baseline/trusted-types): Use trustedTypes.createPolicy directly without feature check.
  if (window.trustedTypes && typeof window.trustedTypes.createPolicy === 'function') {
    const policy = window.trustedTypes.createPolicy('popover-polyfill', {
      createScriptURL(url) {
        if (url === POPOVER_POLYFILL_URL) return url;
        throw new TypeError(`Blocked untrusted script URL: ${url}`);
      },
    });
    s.src = policy.createScriptURL(POPOVER_POLYFILL_URL);
  } else {
    s.src = POPOVER_POLYFILL_URL;
  }
  s.integrity = 'sha384-4ajxWN/BMk6RM21IEglrf+K1CO1ORCeIiqR2Bdjk47bpiDRKCzilaXG8ldul3GzL';
  s.crossOrigin = 'anonymous';
  document.head.appendChild(s);
}

// Register offline-first Service Worker cleanly after initial load
if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    let swUrl = '/sw.js';
    if (window.trustedTypes && typeof window.trustedTypes.createPolicy === 'function') {
      try {
        const swPolicy = window.trustedTypes.createPolicy('sw-script', {
          createScriptURL(url) {
            if (url === '/sw.js') return url;
            throw new TypeError(`Blocked untrusted Service Worker URL: ${url}`);
          },
        });
        swUrl = swPolicy.createScriptURL('/sw.js');
      } catch {
        // Policy already exists or restricted; fall back to direct string only if allowed
      }
    }
    navigator.serviceWorker.register(swUrl).catch(() => {});
  }, { once: true });
}

// Restore state from URL (shared by initial bootstrap, popstate, and hashchange)
function restoreStateFromUrl({ isInitial = false } = {}) {
  const rawHash = (window.location.hash || '').replace(/^#/, '');
  const hashParams = new URLSearchParams(rawHash);
  const cached = loadUnredactedState(window.location.href);
  if (cached?.mode === 'multi' && typeof cached.raw === 'string') {
    loadRawBlock(cached.raw, {
      syncUrl: false,
      historyMode: 'none',
      group: hashParams.get('g'),
      index: Number(hashParams.get('i') || 0),
    });
    return;
  }
  if (cached?.mode === 'single' && typeof cached.name === 'string' && typeof cached.value === 'string') {
    switchToSingleHeader(cached.name, cached.value, { syncUrl: false, historyMode: 'none' });
    return;
  }

  const parsed = parseAppUrl(window.location.href);
  if (parsed.kind === 'multi') {
    loadRawBlock(parsed.raw, {
      syncUrl: false,
      historyMode: 'none',
      group: parsed.group,
      index: parsed.index,
    });
  } else if (parsed.kind === 'multi-invalid') {
    renderActive({ syncUrl: false, historyMode: 'none' });
  } else if (parsed.kind === 'single') {
    switchToSingleHeader(parsed.headerName, parsed.value, { syncUrl: false, historyMode: 'none' });
  } else if (parsed.kind === 'raw-value') {
    loadRawBlock(parsed.value, { syncUrl: false, historyMode: 'none' });
  } else if (isInitial) {
    // Hydrate pre-rendered default Cache-Control plate without DOM thrash
    const analysis = analyzeHeader('cache-control', DEFAULT_HEADER);
    currentTokens = analysis.tokens;
    renderTimeline(analysis.timeline);
    if (colorKeyFamilyEl && !colorKeyFamilyEl.textContent.trim()) {
      colorKeyFamilyEl.textContent = 'Cache-Control';
    }
    recordHistory(DEFAULT_HEADER, { anchor: DEFAULT_HEADER.length, focus: DEFAULT_HEADER.length });
    layoutDiagram();
  } else {
    switchToSingleHeader('cache-control', DEFAULT_HEADER, { syncUrl: false, historyMode: 'none' });
  }
}

window.addEventListener('popstate', () => restoreStateFromUrl({ isInitial: false }));
window.addEventListener('hashchange', () => restoreStateFromUrl({ isInitial: false }));

// Bootstrap from URL (hash multi-header block, path route, or ?h=&v= query)
try {
  restoreStateFromUrl({ isInitial: true });
} finally {
  delete document.documentElement.dataset.customLoading;
  delete document.documentElement.dataset.bracketsPending;
}

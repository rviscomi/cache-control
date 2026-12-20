/**
 * Bidirectional URL codec for single-header routes, ?h=&v= queries,
 * and base64url-encoded #b= multi-header response blocks with automatic redaction.
 *
 * @module lib/url-state
 */

import { DEFAULT_HEADER } from './cache-control.mjs';
import {
  PATH_TO_HEADER,
  HEADER_TO_PATH,
  HEADER_DEFAULTS,
  resolveHeaderName,
} from './headers.mjs';
import { serializeHttpHeaders } from './http-parser.mjs';
import { redactHeaderEntries } from './redact.mjs';

/**
 * Encode a UTF-8 string into URL-safe Base64 without padding.
 * @param {string} str
 * @returns {string}
 */
export function encodeBase64Url(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Decode a URL-safe Base64 string back to UTF-8.
 * @param {string} b64
 * @returns {string}
 */
export function decodeBase64Url(b64) {
  const norm = String(b64).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Build a shareable, redacted URL from current app state.
 *
 * @param {string} origin
 * @param {{
 *   mode: 'single' | 'multi',
 *   entries: Array<{ name: string, canonicalName: string, value: string }>,
 *   activeEntry?: { name: string, canonicalName: string, value: string },
 *   activeGroup?: string,
 *   statusLine?: string,
 * }} state
 * @returns {{ url: URL, redacted: boolean }}
 */
export function buildAppUrl(origin, { mode, entries, activeEntry, activeGroup = 'all', statusLine = '' }) {
  const url = new URL(origin);
  let redacted = false;

  if (mode === 'multi') {
    const safe = redactHeaderEntries(entries);
    redacted = safe.redactedCount > 0;
    const serialized = serializeHttpHeaders(safe.entries, statusLine);
    const hashParams = new URLSearchParams();
    if (activeGroup && activeGroup !== 'all') {
      hashParams.set('g', activeGroup);
    }
    hashParams.set('b', encodeBase64Url(serialized));
    url.pathname = '/';
    url.hash = hashParams.toString();
    return { url, redacted };
  }

  const entry = activeEntry || entries[0];
  const safeSingle = redactHeaderEntries([entry]);
  const val = safeSingle.entries[0].value.trim();
  redacted = safeSingle.redactedCount > 0;

  if (Object.hasOwn(HEADER_TO_PATH, entry.name)) {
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

/**
 * Parse an app URL into a normalized route instruction.
 *
 * @param {string | URL} inputUrl
 * @returns {
 *   | { kind: 'multi', raw: string, group: string | null, index: number }
 *   | { kind: 'multi-invalid', group: string | null, index: number }
 *   | { kind: 'single', headerName: string, value: string }
 *   | { kind: 'raw-value', value: string }
 *   | { kind: 'default', headerName: 'cache-control', value: string }
 * }
 */
export function parseAppUrl(inputUrl) {
  const url = inputUrl instanceof URL ? inputUrl : new URL(String(inputUrl));
  const params = url.searchParams;
  const rawHash = (url.hash || '').replace(/^#/, '');
  const hashParams = new URLSearchParams(rawHash);
  const hashBlock = hashParams.get('b');
  const group = hashParams.get('g');
  const index = Number(hashParams.get('i') || 0);

  if (hashBlock) {
    try {
      const raw = decodeBase64Url(hashBlock);
      return { kind: 'multi', raw, group, index };
    } catch {
      return { kind: 'multi-invalid', group, index };
    }
  }

  const normPath = (url.pathname.replace(/\/+$/, '') || '/').toLowerCase();
  const pathHeader = Object.hasOwn(PATH_TO_HEADER, normPath) ? PATH_TO_HEADER[normPath] : undefined;
  const paramHeader = params.get('h');
  const paramValue = params.get('v');

  if (pathHeader || paramHeader) {
    const headerName = resolveHeaderName(pathHeader || paramHeader);
    const value = paramValue !== null
      ? paramValue
      : (Object.hasOwn(HEADER_DEFAULTS, headerName) ? HEADER_DEFAULTS[headerName] : '');
    return { kind: 'single', headerName, value };
  }

  if (paramValue && paramValue !== DEFAULT_HEADER) {
    return { kind: 'raw-value', value: paramValue };
  }

  return { kind: 'default', headerName: 'cache-control', value: DEFAULT_HEADER };
}

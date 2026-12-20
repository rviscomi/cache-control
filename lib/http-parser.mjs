/**
 * Raw HTTP header block parser and header group classifier.
 * Designed for drop-in compatibility with @rviscomi/capo.js `NormalizedHeaders`.
 *
 * @module lib/http-parser
 */

const CANONICAL_NAMES = Object.freeze({
  'cache-control': 'Cache-Control',
  'cdn-cache-control': 'CDN-Cache-Control',
  'cloudflare-cdn-cache-control': 'Cloudflare-CDN-Cache-Control',
  'surrogate-control': 'Surrogate-Control',
  age: 'Age',
  expires: 'Expires',
  pragma: 'Pragma',
  etag: 'ETag',
  'last-modified': 'Last-Modified',
  vary: 'Vary',
  'clear-site-data': 'Clear-Site-Data',
  'set-cookie': 'Set-Cookie',
  cookie: 'Cookie',
  'content-security-policy': 'Content-Security-Policy',
  'content-security-policy-report-only': 'Content-Security-Policy-Report-Only',
  'strict-transport-security': 'Strict-Transport-Security',
  'x-frame-options': 'X-Frame-Options',
  'x-content-type-options': 'X-Content-Type-Options',
  'referrer-policy': 'Referrer-Policy',
  'permissions-policy': 'Permissions-Policy',
  'cross-origin-opener-policy': 'Cross-Origin-Opener-Policy',
  'cross-origin-opener-policy-report-only': 'Cross-Origin-Opener-Policy-Report-Only',
  'cross-origin-embedder-policy': 'Cross-Origin-Embedder-Policy',
  'cross-origin-embedder-policy-report-only': 'Cross-Origin-Embedder-Policy-Report-Only',
  'cross-origin-resource-policy': 'Cross-Origin-Resource-Policy',
  'document-isolation-policy': 'Document-Isolation-Policy',
  'document-policy': 'Document-Policy',
  'document-policy-report-only': 'Document-Policy-Report-Only',
  'reporting-endpoints': 'Reporting-Endpoints',
  'access-control-allow-origin': 'Access-Control-Allow-Origin',
  'access-control-allow-credentials': 'Access-Control-Allow-Credentials',
  'access-control-allow-methods': 'Access-Control-Allow-Methods',
  'access-control-allow-headers': 'Access-Control-Allow-Headers',
  'access-control-expose-headers': 'Access-Control-Expose-Headers',
  'access-control-max-age': 'Access-Control-Max-Age',
  'content-type': 'Content-Type',
  link: 'Link',
  'origin-trial': 'Origin-Trial',
  'accept-ch': 'Accept-CH',
  'critical-ch': 'Critical-CH',
  'speculation-rules': 'Speculation-Rules',
  'x-dns-prefetch-control': 'X-DNS-Prefetch-Control',
  'x-ua-compatible': 'X-UA-Compatible',
  authorization: 'Authorization',
  'proxy-authorization': 'Proxy-Authorization',
});

export const HEADER_GROUPS = Object.freeze([
  { id: 'caching', label: 'Caching' },
  { id: 'cookies', label: 'Cookies' },
  { id: 'security', label: 'Security' },
  { id: 'cors', label: 'CORS' },
  { id: 'other', label: 'Other' },
]);

const GROUP_BY_HEADER = Object.freeze({
  'cache-control': 'caching',
  'cdn-cache-control': 'caching',
  'cloudflare-cdn-cache-control': 'caching',
  'surrogate-control': 'caching',
  age: 'caching',
  expires: 'caching',
  pragma: 'caching',
  etag: 'caching',
  'last-modified': 'caching',
  vary: 'caching',
  'clear-site-data': 'caching',
  'set-cookie': 'cookies',
  cookie: 'cookies',
  'content-security-policy': 'security',
  'content-security-policy-report-only': 'security',
  'strict-transport-security': 'security',
  'x-frame-options': 'security',
  'x-content-type-options': 'security',
  'referrer-policy': 'security',
  'permissions-policy': 'security',
  'cross-origin-opener-policy': 'security',
  'cross-origin-opener-policy-report-only': 'security',
  'cross-origin-embedder-policy': 'security',
  'cross-origin-embedder-policy-report-only': 'security',
  'cross-origin-resource-policy': 'security',
  'document-isolation-policy': 'security',
  'document-policy': 'security',
  'document-policy-report-only': 'security',
  'reporting-endpoints': 'security',
  'access-control-allow-origin': 'cors',
  'access-control-allow-credentials': 'cors',
  'access-control-allow-methods': 'cors',
  'access-control-allow-headers': 'cors',
  'access-control-expose-headers': 'cors',
  'access-control-max-age': 'cors',
});

const HEADER_LINE_RE = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/;
const BARE_URL_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const STATUS_LINE_RE = /^HTTP\/\d(?:\.\d)?\s+\d{3}\b/i;
const DEVTOOLS_HEADING_RE = /^(?:response|request)\s+headers\s*(?:\([^)]*\))?$/i;
const SET_COOKIE_HEURISTIC_RE = /(?:^__Host-|^__Secure-|;\s*(?:httponly|secure|samesite|partitioned|path|domain|max-age|expires)\b)/i;
const HSTS_HEURISTIC_RE = /(?:^|;\s*)(?:includesubdomains|preload)(?:\s*;|\s*$)/i;
const CSP_HEURISTIC_RE = /(?:^|;\s*)(?:default-src|script-src(?:-elem|-attr)?|style-src(?:-elem|-attr)?|img-src|font-src|connect-src|object-src|frame-ancestors|base-uri|form-action|upgrade-insecure-requests|report-uri|report-to)(?:\s+[^=;]|\s*;|\s*$)/i;

/**
 * Format a header name into canonical Title-Kebab-Case.
 * @param {string} name
 * @returns {string}
 */
export function canonicalHeaderName(name) {
  const lower = String(name || '').trim().toLowerCase();
  if (!lower) return '';
  if (Object.hasOwn(CANONICAL_NAMES, lower)) return CANONICAL_NAMES[lower];
  return lower.replace(/(^|-)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

/**
 * Classify a header name into a high-level topic group.
 * @param {string} name
 * @returns {'caching' | 'cookies' | 'security' | 'cors' | 'other'}
 */
export function classifyHeaderGroup(name) {
  const lower = String(name || '').trim().toLowerCase();
  return Object.hasOwn(GROUP_BY_HEADER, lower) ? GROUP_BY_HEADER[lower] : 'other';
}

/**
 * Heuristic to detect whether a bare header value looks like an HSTS header.
 * @param {string} raw
 * @returns {boolean}
 */
export function looksLikeHstsValue(raw) {
  return HSTS_HEURISTIC_RE.test(String(raw || '').trim());
}

/**
 * Heuristic to detect whether a bare header value looks like a CSP header.
 * @param {string} raw
 * @returns {boolean}
 */
export function looksLikeCspValue(raw) {
  return CSP_HEURISTIC_RE.test(String(raw || '').trim());
}

/**
 * Heuristic to detect whether a bare header value looks like a Set-Cookie header.
 * @param {string} raw
 * @returns {boolean}
 */
export function looksLikeSetCookieValue(raw) {
  const s = String(raw || '').trim();
  if (looksLikeHstsValue(s) || looksLikeCspValue(s)) return false;
  return SET_COOKIE_HEURISTIC_RE.test(s);
}

/**
 * Build finalized block metadata from parsed directive lines.
 * @param {string | null} statusLine
 * @param {Array<{ name: string, value: string }>} parsedLines
 * @param {string[]} ignoredLines
 */
function finalizeHeaderBlock(statusLine, parsedLines, ignoredLines) {
  const seenCounts = new Map();
  const entries = [];
  const normalizedHeaders = {};
  for (const item of parsedLines) {
    const count = seenCounts.get(item.name) || 0;
    seenCounts.set(item.name, count + 1);
    const canonicalName = canonicalHeaderName(item.name);
    entries.push({
      id: `${item.name}-${count}`,
      name: item.name,
      canonicalName,
      value: item.value,
      group: classifyHeaderGroup(item.name),
    });
    if (!normalizedHeaders[item.name]) {
      normalizedHeaders[item.name] = [];
    }
    normalizedHeaders[item.name].push(item.value);
  }
  return { statusLine, entries, normalizedHeaders, ignoredLines };
}

/**
 * Parse raw user input: a bare header value, a single `Name: value` line,
 * or a multi-line `curl -I` / `curl -iL` / DevTools HTTP response header block.
 * For multi-block responses (e.g. redirects or 1xx informational responses),
 * defaults to the final non-empty response block while exposing `blocks` and
 * `skippedBlocks` metadata.
 *
 * @param {string} input
 * @param {{ defaultHeader?: string }} [options]
 * @returns {{
 *   mode: 'single' | 'multi',
 *   statusLine: string | null,
 *   entries: Array<{ id: string, name: string, canonicalName: string, value: string, group: string }>,
 *   normalizedHeaders: Record<string, string[]>,
 *   ignoredLines: string[],
 *   skippedBlocks: number,
 *   blocks: Array<{
 *     statusLine: string | null,
 *     entries: Array<{ id: string, name: string, canonicalName: string, value: string, group: string }>,
 *     normalizedHeaders: Record<string, string[]>,
 *     ignoredLines: string[],
 *   }>,
 * }}
 */
export function parseRawHttpHeaders(input, { defaultHeader = 'cache-control' } = {}) {
  const raw = String(input || '').replace(/\r\n?/g, '\n').trim();

  if (!raw) {
    const lower = defaultHeader.toLowerCase();
    return {
      mode: 'single',
      statusLine: null,
      entries: [{
        id: `${lower}-0`,
        name: lower,
        canonicalName: canonicalHeaderName(lower),
        value: '',
        group: classifyHeaderGroup(lower),
      }],
      normalizedHeaders: {},
      ignoredLines: [],
      skippedBlocks: 0,
      blocks: [],
    };
  }

  const allLines = raw.split('\n');
  const nonEmptyCount = allLines.filter((l) => l.trim().length > 0).length;
  const rawBlocks = [];
  let currentBlock = { statusLine: null, parsedLines: [], ignoredLines: [] };
  let sawBlankLine = false;

  const isBlockPopulated = (block) => (
    block.statusLine !== null || block.parsedLines.length > 0 || block.ignoredLines.length > 0
  );

  for (const rawLine of allLines) {
    const line = rawLine.trim();
    if (!line) {
      sawBlankLine = true;
      continue;
    }

    // Strip optional curl verbose `< ` prefix before checking for status lines
    const cleaned = line.startsWith('< ') ? line.slice(2).trim() : line;
    if (STATUS_LINE_RE.test(cleaned)) {
      if (isBlockPopulated(currentBlock)) {
        rawBlocks.push(currentBlock);
        currentBlock = { statusLine: cleaned, parsedLines: [], ignoredLines: [] };
      } else {
        currentBlock.statusLine = cleaned;
      }
      sawBlankLine = false;
      continue;
    }
    if (DEVTOOLS_HEADING_RE.test(line)) {
      sawBlankLine = false;
      continue;
    }
    // RFC 7230/9112 obs-fold continuation line: leading space or tab appends to previous header value.
    if (!sawBlankLine && /^[ \t]+/.test(rawLine) && currentBlock.parsedLines.length > 0) {
      const prev = currentBlock.parsedLines[currentBlock.parsedLines.length - 1];
      prev.value = prev.value ? `${prev.value} ${line}` : line;
      continue;
    }
    sawBlankLine = false;

    const isBareUrl = BARE_URL_RE.test(cleaned);
    const match = isBareUrl ? null : HEADER_LINE_RE.exec(cleaned);
    if (match) {
      const candidateName = match[1].toLowerCase();
      // Guard against Expires date colons (e.g. "07:28:00") if someone pastes a bare Set-Cookie value
      // on a single line without a header name prefix: header names never appear after `=`.
      const beforeColon = cleaned.slice(0, cleaned.indexOf(':'));
      if (!beforeColon.includes('=') && !beforeColon.includes(';')) {
        currentBlock.parsedLines.push({ name: candidateName, value: match[2].trim() });
        continue;
      }
    }
    // Single-line bare value
    if (nonEmptyCount === 1) {
      let inferred = defaultHeader.toLowerCase();
      if (defaultHeader === 'cache-control') {
        if (looksLikeHstsValue(cleaned)) inferred = 'strict-transport-security';
        else if (looksLikeCspValue(cleaned)) inferred = 'content-security-policy';
        else if (looksLikeSetCookieValue(cleaned)) inferred = 'set-cookie';
      }
      currentBlock.parsedLines.push({ name: inferred, value: cleaned });
      continue;
    }
    currentBlock.ignoredLines.push(cleaned);
  }

  if (isBlockPopulated(currentBlock)) {
    rawBlocks.push(currentBlock);
  }

  if (rawBlocks.length === 0) {
    const lower = defaultHeader.toLowerCase();
    rawBlocks.push({
      statusLine: null,
      parsedLines: [{ name: lower, value: raw.replace(/\n+/g, ' ') }],
      ignoredLines: [],
    });
  } else if (rawBlocks.length === 1 && rawBlocks[0].parsedLines.length === 0 && rawBlocks[0].statusLine === null) {
    const lower = defaultHeader.toLowerCase();
    rawBlocks[0].parsedLines.push({ name: lower, value: raw.replace(/\n+/g, ' ') });
    rawBlocks[0].ignoredLines.length = 0;
  } else if (rawBlocks.length === 1 && rawBlocks[0].parsedLines.length === 0 && rawBlocks[0].ignoredLines.length > 0) {
    const lower = defaultHeader.toLowerCase();
    rawBlocks[0].parsedLines.push({ name: lower, value: raw.replace(/\n+/g, ' ') });
    rawBlocks[0].ignoredLines.length = 0;
  }

  const blocks = rawBlocks.map((b) => finalizeHeaderBlock(b.statusLine, b.parsedLines, b.ignoredLines));
  const finalBlock = blocks[blocks.length - 1];
  const skippedBlocks = Math.max(0, blocks.length - 1);
  const { statusLine, entries, normalizedHeaders, ignoredLines } = finalBlock;
  const mode = entries.length > 1 || Boolean(statusLine) || skippedBlocks > 0 ? 'multi' : 'single';
  return { mode, statusLine, entries, normalizedHeaders, ignoredLines, skippedBlocks, blocks };
}

/**
 * Serialize header entries back into a clean HTTP header block string.
 * @param {Array<{ canonicalName: string, value: string }>} entries
 * @param {string | null} [statusLine]
 * @returns {string}
 */
export function serializeHttpHeaders(entries, statusLine = null) {
  const lines = [];
  if (statusLine) lines.push(statusLine);
  for (const entry of entries) {
    lines.push(`${entry.canonicalName}: ${entry.value}`);
  }
  return lines.join('\n');
}

/**
 * Structured analyzers for companion HTTP headers (caching, cookies, security, CORS, generic)
 * so every supported header in single or multi-header mode renders accurately in the Typographic Syntax Plate.
 *
 * @module lib/companions
 */

import { formatDuration } from './duration.mjs';
import { analyzeCspHeader } from './csp.mjs';
import { analyzeHstsHeader } from './hsts.mjs';
import { CITATIONS } from './citations.mjs';

export const GENERIC_ROLES = Object.freeze([
  { role: 'scope', label: 'Scope / Target', examples: ['directive', 'origin', 'header'] },
  { role: 'freshness', label: 'Lifetime / Timing', examples: ['Age', 'Expires', 'max-age'] },
  { role: 'revalidate', label: 'Security / Validation', examples: ['ETag', 'HSTS', 'CSP'] },
  { role: 'stale', label: 'Policy / Fallback', examples: ['Vary', 'SameSite', 'Report-Only'] },
  { role: 'restrict', label: 'Restriction / Unsafe', examples: ['unsafe-inline', '*', 'DENY'] },
]);

export const COMPANION_BANKS = Object.freeze({
  'reporting-endpoints': Object.freeze([
    'default="https://reports.example/default", main-endpoint="https://reports.example/main"',
    'default="https://reports.example/reports"',
    'csp-endpoint="https://reports.example/csp"',
    'csp=https://reports.example/csp',
  ]),
  'document-isolation-policy': Object.freeze([
    'isolate-and-credentialless',
    'isolate-and-require-corp',
    'none',
  ]),
  'cross-origin-opener-policy': Object.freeze([
    'same-origin-allow-popups',
    'same-origin',
    'same-origin; report-to="default"',
    'noopener-allow-popups',
    'unsafe-none',
  ]),
  'cross-origin-embedder-policy': Object.freeze([
    'require-corp',
    'credentialless',
    'require-corp; report-to="default"',
    'unsafe-none',
  ]),
  'cross-origin-resource-policy': Object.freeze([
    'same-origin',
    'same-site',
    'cross-origin',
  ]),
  'clear-site-data': Object.freeze([
    '"cookies", "storage", "cache"',
    '"*"',
    '"cookies"',
    '"cache", "storage", "clientHints"',
  ]),
  'permissions-policy': Object.freeze([
    'camera=(), geolocation=(), microphone=()',
    'camera=(), microphone=(), geolocation=(self)',
    'fullscreen=(self "https://trusted-video.example"), payment=()',
    'geolocation=self, accelerometer=(), autoplay=*',
  ]),
  'referrer-policy': Object.freeze([
    'strict-origin-when-cross-origin',
    'no-referrer',
    'same-origin',
    'no-referrer-when-downgrade, strict-origin-when-cross-origin',
    'unsafe-url',
  ]),
  'document-policy': Object.freeze([
    'document-write=?0, sync-xhr=?0',
    'oversized-images=2.0, unsized-media=?0',
    'force-load-at-top=?0',
  ]),
});

const HTTP_DATE_MONTH_RE = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i;

function parseHttpDate(val) {
  const s = String(val || '').trim();
  // Guard against JS Date.parse accepting bare integers like "12" or "2026" as valid HTTP dates.
  if (!HTTP_DATE_MONTH_RE.test(s) || !/\d{2}:\d{2}:\d{2}/.test(s)) {
    return NaN;
  }
  return Date.parse(s);
}

function singleTokenPlate(raw, { role = 'scope', title, detail, warn = false, invalid = false, summary, bestFor = null, bestForSource = null, note = null, noteSource = null }) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return {
      segments: [],
      tokens: [],
      synthesis: { summary: 'Empty header value.', bestFor: null, bestForSource: null, note: null, noteSource: null, fact: null },
    };
  }
  const token = {
    index: 0,
    raw: trimmed,
    role,
    title,
    detail,
    warn,
    invalid,
  };
  return {
    segments: [{ type: 'token', text: trimmed, token }],
    tokens: [token],
    synthesis: { summary: summary || detail, bestFor, bestForSource, note, noteSource, fact: null },
  };
}

function splitDelimitedTokens(raw, delimiter, buildToken) {
  const str = String(raw || '');
  const segments = [];
  const tokens = [];
  let cursor = 0;

  while (cursor <= str.length) {
    const idx = str.indexOf(delimiter, cursor);
    const end = idx === -1 ? str.length : idx;
    const slice = str.slice(cursor, end);
    const leadLen = (slice.match(/^\s*/) || [''])[0].length;
    const trailLen = (slice.match(/\s*$/) || [''])[0].length;
    const trimmed = slice.trim();

    if (leadLen > 0) segments.push({ type: 'sep', text: slice.slice(0, leadLen) });
    if (trimmed.length > 0) {
      const token = buildToken(trimmed, tokens.length);
      token.index = tokens.length;
      token.raw = trimmed;
      tokens.push(token);
      segments.push({ type: 'token', text: trimmed, token });
    }
    if (trailLen > 0 && trimmed.length > 0) {
      segments.push({ type: 'sep', text: slice.slice(slice.length - trailLen) });
    }
    if (idx === -1) break;
    segments.push({ type: 'sep', text: delimiter });
    cursor = idx + delimiter.length;
  }

  return { segments, tokens };
}

const REFERRER_POLICIES = Object.freeze({
  'no-referrer': { role: 'revalidate', title: 'Never send Referer', detail: 'Omits the Referer header completely on all requests.' },
  'no-referrer-when-downgrade': { role: 'stale', title: 'Omit on HTTPS->HTTP', detail: 'Sends full URL on HTTPS->HTTPS and HTTP->HTTP, but omits on HTTPS->HTTP downgrades.' },
  origin: { role: 'revalidate', title: 'Origin only', detail: 'Sends only the scheme, host, and port (strips paths and query strings).' },
  'origin-when-cross-origin': { role: 'scope', title: 'Full same-origin, origin cross-origin', detail: 'Sends full URL to same origin and only the origin to other sites.' },
  'same-origin': { role: 'revalidate', title: 'Same-origin only', detail: 'Sends full URL to same-origin requests and omits Referer on cross-origin requests.' },
  'strict-origin': { role: 'revalidate', title: 'Origin only (no downgrade)', detail: 'Sends only the origin on same-protocol requests and omits it on HTTPS->HTTP downgrades.' },
  'strict-origin-when-cross-origin': { role: 'revalidate', title: 'Recommended default', detail: 'Full URL on same origin; origin only on cross-origin HTTPS; omitted on HTTPS->HTTP downgrades.' },
  'unsafe-url': { role: 'restrict', title: 'Always send full URL (unsafe)', detail: 'Leaks full paths and query parameters across origins and even over insecure HTTP.', warn: true },
});

const COOP_VALUES = Object.freeze({
  'same-origin': { role: 'revalidate', title: 'Isolates browsing context', detail: 'Severs window.opener links to cross-origin popups; required for cross-origin isolation (with COEP). Verify no OAuth or payment popups need window.opener before enforcing.' },
  'same-origin-allow-popups': { role: 'scope', title: 'Allows outgoing popups', detail: 'Retains references to popups opened by this page while severing window.opener from cross-origin pages that open it (safe default for OAuth/payment flows).' },
  'noopener-allow-popups': { role: 'scope', title: 'Severs opener, allows popups', detail: 'Breaks window.opener from the opening document even for same-origin openers while allowing outgoing popups.' },
  'unsafe-none': { role: 'stale', title: 'No opener isolation (default)', detail: 'Allows the document to share a browsing context group with cross-origin popups.' },
});

const COEP_VALUES = Object.freeze({
  'require-corp': { role: 'revalidate', title: 'Requires CORP/CORS', detail: 'Cross-origin subresources must explicitly opt in via CORP or CORS headers; enables cross-origin isolation with COOP.' },
  credentialless: { role: 'revalidate', title: 'Credentialless cross-origin loads', detail: 'Loads no-CORS cross-origin subresources without cookies/credentials; enables cross-origin isolation with COOP.' },
  'unsafe-none': { role: 'stale', title: 'No embedder restriction (default)', detail: 'Allows loading cross-origin resources without explicit CORP or CORS opt-in.' },
});

const CORP_VALUES = Object.freeze({
  'same-origin': { role: 'revalidate', title: 'Same-origin loads only', detail: 'Blocks other origins from embedding or reading this resource via <img>, <script>, or no-CORS fetches.' },
  'same-site': { role: 'scope', title: 'Same-site loads only', detail: 'Allows same-scheme origins sharing the same registrable site (eTLD+1, including sibling subdomains) to embed this resource; blocks cross-site embeds.' },
  'cross-origin': { role: 'stale', title: 'Any site may embed', detail: 'Explicitly permits cross-origin no-CORS embeds (required for third-party CDNs under COEP: require-corp).' },
});

const DIP_VALUES = Object.freeze({
  'isolate-and-credentialless': { role: 'revalidate', title: 'Isolates document (credentialless)', detail: 'Enables document-level cross-origin isolation (SharedArrayBuffer) without severing cross-origin popups or requiring COEP on iframes; strips credentials from non-CORS cross-origin subresources.' },
  'isolate-and-require-corp': { role: 'revalidate', title: 'Isolates document (require-corp)', detail: 'Enables document-level cross-origin isolation (SharedArrayBuffer) without severing cross-origin popups; blocks cross-origin subresources lacking explicit CORP or CORS opt-in.' },
  none: { role: 'stale', title: 'No document isolation (default)', detail: 'Does not isolate the document in its own agent cluster.' },
});

const CLEAR_SITE_DATA_TYPES = Object.freeze({
  '"cache"': { role: 'freshness', title: 'Clears HTTP cache', detail: 'Removes locally cached responses for this origin.' },
  '"cookies"': { role: 'restrict', title: 'Clears cookies', detail: 'Deletes all cookies for this origin (including HttpOnly cookies).' },
  '"storage"': { role: 'scope', title: 'Clears web storage', detail: 'Wipes localStorage, sessionStorage, IndexedDB, and Service Worker registrations.' },
  '"executionContexts"': { role: 'stale', title: 'Reloads browsing contexts', detail: 'Triggers reload of open tabs/workers belonging to this origin.' },
  '"clientHints"': { role: 'scope', title: 'Clears Client Hints', detail: 'Resets persisted Accept-CH client hint preferences for this origin.' },
  '"*"': { role: 'restrict', title: 'Clears all site data (*)', detail: 'Wipes cache, cookies, storage, execution contexts, and client hints for this origin.' },
});

const CLEAR_SITE_DATA_CANONICAL_BY_LOWER = Object.freeze(
  Object.fromEntries(Object.keys(CLEAR_SITE_DATA_TYPES).map((key) => [key.toLowerCase(), key]))
);

function extractRoles(table, excludeKeys = []) {
  const excluded = new Set(excludeKeys);
  return Object.freeze(
    Object.fromEntries(
      Object.entries(table)
        .filter(([key]) => !excluded.has(key))
        .map(([key, info]) => [key, info.role])
    )
  );
}

export const COMPANION_DIRECTIVE_ROLES = Object.freeze({
  'referrer-policy': extractRoles(REFERRER_POLICIES),
  'cross-origin-opener-policy': extractRoles(COOP_VALUES),
  'cross-origin-embedder-policy': extractRoles(COEP_VALUES),
  'cross-origin-resource-policy': extractRoles(CORP_VALUES),
  'document-isolation-policy': Object.freeze({
    ...extractRoles(DIP_VALUES, ['none']),
    'same-origin': COOP_VALUES['same-origin'].role,
  }),
  'clear-site-data': Object.freeze({
    ...extractRoles(CLEAR_SITE_DATA_TYPES),
    ...Object.fromEntries(
      Object.entries(CLEAR_SITE_DATA_TYPES).map(([key, info]) => [key.toLowerCase(), info.role])
    ),
  }),
  'x-frame-options': Object.freeze({
    DENY: 'revalidate',
    SAMEORIGIN: 'revalidate',
    'ALLOW-FROM': 'restrict',
    'frame-ancestors': 'freshness',
  }),
  'x-content-type-options': Object.freeze({
    nosniff: 'revalidate',
  }),
  'access-control-allow-origin': Object.freeze({
    null: 'restrict',
    '"*"': 'stale',
  }),
  'access-control-allow-headers': Object.freeze({ '"*"': 'stale' }),
  'access-control-allow-methods': Object.freeze({ '"*"': 'stale' }),
  'access-control-expose-headers': Object.freeze({ '"*"': 'stale' }),
  'access-control-allow-credentials': Object.freeze({ true: 'revalidate' }),
  'reporting-endpoints': Object.freeze({
    '"default"': 'stale',
    'report-to': 'stale',
  }),
  vary: Object.freeze({
    '*': 'restrict',
    'no-store': 'restrict',
    'User-Agent': 'stale',
    Cookie: 'stale',
    Authorization: 'stale',
  }),
});

const STANDARD_HTTP_METHODS = new Set([
  'GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'CONNECT', 'OPTIONS', 'TRACE', 'PATCH',
]);

/**
 * Analyze a companion HTTP header (non-Cache-Control, non-Set-Cookie).
 *
 * @param {string} headerName
 * @param {string} rawValue
 * @param {{ now?: number }} [options]
 * @returns {{ segments: Array<any>, tokens: Array<any>, synthesis: { summary: string, bestFor: string | null, note: string | null, fact: string | null } }}
 */
export function analyzeCompanionHeader(headerName, rawValue, { now = Date.now() } = {}) {
  const lower = String(headerName || '').trim().toLowerCase();
  const val = String(rawValue || '').trim();

  switch (lower) {
    case 'age': {
      const valid = /^\d+$/.test(val);
      const sec = valid ? Number(val) : null;
      const isOverflow = valid && !Number.isSafeInteger(sec);
      return singleTokenPlate(val, {
        role: 'freshness',
        title: !valid
          ? 'Invalid Age value'
          : isOverflow
            ? 'Very large Age (overflow)'
            : `Cached for ${formatDuration(sec)}`,
        detail: !valid
          ? 'Age must be a non-negative integer number of seconds.'
          : isOverflow
            ? 'Exceeds JavaScript safe integer range; caches clamp extreme Age values.'
            : `This response has already spent ${sec.toLocaleString('en-US')} seconds in a shared cache.`,
        warn: isOverflow,
        invalid: !valid,
        summary: !valid
          ? 'Malformed Age header; caches expect a non-negative integer in seconds.'
          : isOverflow
            ? 'Shared cache reports an extreme Age value (exceeds normal cache lifetimes).'
            : `Shared cache reports this response is ${formatDuration(sec)} old (subtracted from Cache-Control max-age).`,
      });
    }

    case 'expires': {
      if (val === '0' || val === '-1') {
        return singleTokenPlate(val, {
          role: 'restrict',
          title: 'Already expired',
          detail: 'Treated as expired immediately; prefer Cache-Control: no-cache or max-age=0.',
          warn: true,
          summary: 'Marks the response as immediately stale using the legacy HTTP/1.0 Expires header.',
          note: 'Expires is superseded whenever Cache-Control includes max-age or s-maxage.',
        });
      }
      const ms = parseHttpDate(val);
      const valid = !Number.isNaN(ms);
      const diffSec = valid ? Math.round((ms - now) / 1000) : null;
      return singleTokenPlate(val, {
        role: valid && diffSec <= 0 ? 'restrict' : 'freshness',
        title: !valid
          ? 'Invalid HTTP date'
          : diffSec <= 0
            ? 'Expired date'
            : `Fresh for ~${formatDuration(diffSec)}`,
        detail: !valid
          ? 'Unparseable Expires values are treated as already expired per RFC 9111 (use IMF-fixdate, e.g., Wed, 21 Oct 2026 07:28:00 GMT).'
          : diffSec <= 0
            ? 'Date is in the past, so caches consider this response stale.'
            : 'Legacy HTTP/1.0 freshness deadline (overridden by Cache-Control max-age).',
        invalid: !valid,
        summary: !valid
          ? 'Invalid Expires date; treated as already expired.'
          : diffSec <= 0
            ? 'Response is already past its Expires date and must be revalidated.'
            : `Fresh until ${new Date(ms).toUTCString()} unless overridden by Cache-Control.`,
      });
    }

    case 'pragma': {
      const isNoCache = val.toLowerCase() === 'no-cache';
      return singleTokenPlate(val, {
        role: 'unknown',
        title: isNoCache ? 'Legacy HTTP/1.0 no-cache' : `Legacy Pragma (${val})`,
        detail: 'Deprecated in RFC 9111; modern browsers and CDNs use Cache-Control instead.',
        warn: true,
        summary: 'Pragma is an obsolete HTTP/1.0 header. Replace it with Cache-Control: no-cache.',
        note: 'Pragma is deprecated and ignored by modern shared caches when Cache-Control is present.',
      });
    }

    case 'etag': {
      const isWeak = /^W\/"[^"]*"$/.test(val);
      const isStrong = /^"[^"]*"$/.test(val);
      const isLowerWeak = /^w\/"[^"]*"$/.test(val);
      const valid = isWeak || isStrong;
      return singleTokenPlate(val, {
        role: 'revalidate',
        title: !valid
          ? (isLowerWeak ? 'Invalid lowercase w/ prefix' : 'Malformed ETag')
          : isWeak ? 'Weak validator' : 'Strong validator',
        detail: !valid
          ? (isLowerWeak
              ? 'The weak indicator "W/" is case-sensitive per RFC 9110; use uppercase W/.'
              : 'ETag values must be enclosed in double quotes (optionally prefixed with uppercase W/).')
          : isWeak
            ? 'Matches semantically equivalent representations (used for If-None-Match 304 checks).'
            : 'Matches byte-for-byte identical representations (supports 304 checks and Range requests).',
        invalid: !valid,
        summary: !valid
          ? (isLowerWeak
              ? 'Invalid ETag syntax: change lowercase w/ to uppercase W/.'
              : 'Invalid ETag syntax; wrap the validator token in double quotes.')
          : isWeak
            ? 'Weak ETag validator enabling conditional 304 Not Modified revalidation.'
            : 'Strong ETag validator enabling conditional 304 revalidation and byte-range requests.',
      });
    }

    case 'last-modified': {
      const ms = parseHttpDate(val);
      const valid = !Number.isNaN(ms);
      return singleTokenPlate(val, {
        role: 'revalidate',
        title: valid ? 'Modification timestamp' : 'Invalid HTTP date',
        detail: valid
          ? 'Enables conditional If-Modified-Since revalidation and heuristic freshness.'
          : 'Last-Modified must be a valid IMF-fixdate (e.g., Wed, 21 Oct 2026 07:28:00 GMT).',
        invalid: !valid,
        summary: valid
          ? 'Provides a timestamp validator for If-Modified-Since 304 checks.'
          : 'Malformed Last-Modified date.',
      });
    }

    case 'vary': {
      if (!val) {
        return {
          segments: [],
          tokens: [],
          synthesis: { summary: 'Empty Vary header.', bestFor: null, note: null, fact: null },
        };
      }
      const seenVary = new Set();
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        const lowerItem = item.toLowerCase();
        const isDup = seenVary.has(lowerItem);
        seenVary.add(lowerItem);
        if (isDup) {
          return {
            role: 'unknown',
            title: `Duplicate key (${item})`,
            detail: `Header name ${item} is listed more than once in Vary.`,
            warn: true,
            invalid: false,
          };
        }
        if (lowerItem === '*') {
          return {
            role: 'restrict',
            title: 'Uncacheable wildcard (*)',
            detail: 'Tells caches that every request varies unpredictably, preventing reuse.',
            warn: true,
            invalid: false,
          };
        }
        if (lowerItem === 'user-agent' || lowerItem === 'cookie') {
          return {
            role: 'stale',
            title: `High-cardinality key (${item})`,
            detail: `Varying on ${item} creates too many cache variants and destroys CDN hit rates.`,
            warn: true,
            invalid: false,
          };
        }
        if (lowerItem === 'authorization') {
          return {
            role: 'stale',
            title: 'Per-user key (Authorization)',
            detail: 'Varying on Authorization fragments shared caches; prefer Cache-Control: private for authenticated responses.',
            warn: true,
            invalid: false,
          };
        }
        return {
          role: 'scope',
          title: `Cache key: ${item}`,
          detail: `Caches store separate versions per distinct ${item} request header.`,
          warn: false,
          invalid: false,
        };
      });
      if (tokens.length === 0) {
        return {
          segments,
          tokens,
          synthesis: { summary: 'Empty Vary header.', bestFor: null, note: null, fact: null },
        };
      }
      const hasStar = tokens.some((t) => t.raw === '*');
      const hasHighCard = tokens.some((t) => ['user-agent', 'cookie', 'authorization'].includes(t.raw.toLowerCase()));
      return {
        segments,
        tokens,
        synthesis: {
          summary: hasStar
            ? 'Vary: * prevents caches from reusing this response for subsequent requests.'
            : `Caches partition stored responses by ${tokens.map((t) => t.raw).join(', ')}.`,
          bestFor: null,
          note: hasStar
            ? 'Vary: * effectively disables cache reuse; use Cache-Control: no-store if caching is not desired.'
            : hasHighCard
              ? 'Varying on User-Agent, Cookie, or Authorization severely fragments shared caches.'
              : null,
          fact: null,
        },
      };
    }

    case 'clear-site-data': {
      if (!val) {
        return {
          segments: [],
          tokens: [],
          synthesis: { summary: 'Empty Clear-Site-Data header.', bestFor: null, note: null, fact: null },
        };
      }
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        const spec = CLEAR_SITE_DATA_TYPES[item];
        if (spec) {
          return { ...spec, warn: false, invalid: false };
        }
        const lowerItem = item.toLowerCase();
        const canonicalQuoted = CLEAR_SITE_DATA_CANONICAL_BY_LOWER[lowerItem];
        if (canonicalQuoted) {
          return {
            role: 'restrict',
            title: `Wrong casing (${item})`,
            detail: `Clear-Site-Data values are case-sensitive; use exact canonical casing ${canonicalQuoted} instead of ${item}.`,
            warn: false,
            invalid: true,
          };
        }
        const canonicalUnquoted = CLEAR_SITE_DATA_CANONICAL_BY_LOWER[`"${lowerItem}"`];
        if (canonicalUnquoted) {
          return {
            role: 'restrict',
            title: `Missing quotes around "${item}"`,
            detail: `Clear-Site-Data values must be quoted strings with exact casing (use ${canonicalUnquoted}).`,
            warn: false,
            invalid: true,
          };
        }
        return {
          role: 'unknown',
          title: `Unknown data type (${item})`,
          detail: 'Expected quoted types: "cache", "cookies", "storage", "executionContexts", "clientHints", or "*".',
          warn: true,
          invalid: false,
        };
      });
      const hasInvalid = tokens.some((t) => t.invalid);
      const hasCasingError = tokens.some((t) => t.invalid && t.title.startsWith('Wrong casing'));
      const hasQuoteError = tokens.some((t) => t.invalid && t.title.startsWith('Missing quotes'));
      const validTypes = new Set(tokens.filter((t) => !t.invalid && !t.warn).map((t) => t.raw));
      const hasAll = validTypes.has('"*"');
      const clearsCache = hasAll || validTypes.has('"cache"');
      const missingLogoutTypes = [];
      if (!hasAll && (validTypes.has('"cookies"') || validTypes.has('"storage"'))) {
        if (!validTypes.has('"cookies"')) missingLogoutTypes.push('"cookies"');
        if (!validTypes.has('"storage"')) missingLogoutTypes.push('"storage"');
        if (!validTypes.has('"cache"')) missingLogoutTypes.push('"cache"');
      }
      let note = null;
      let noteSource = null;
      if (hasCasingError && hasQuoteError) {
        note = 'Clear-Site-Data types are case-sensitive and must be wrapped in double quotes (e.g., "cache", "cookies", "storage", "executionContexts", "clientHints").';
      } else if (hasCasingError) {
        note = 'Clear-Site-Data types are case-sensitive; use exact canonical casing ("cache", "cookies", "storage", "executionContexts", "clientHints", "*").';
      } else if (hasInvalid) {
        note = 'Wrap each Clear-Site-Data type in double quotes (e.g., "cache", "cookies", "storage").';
      } else if (missingLogoutTypes.length > 0) {
        note = `For complete logout session termination, also include ${missingLogoutTypes.join(' and ')} so no cookies, storage, or cached authenticated pages remain.`;
        noteSource = CITATIONS.mwgClearSiteData;
      } else if (clearsCache) {
        note = 'Clearing cache on a main navigation response can block rendering on slow devices; consider triggering it via a subresource.';
        noteSource = CITATIONS.mwgPrivacyClearSiteData;
      }
      return {
        segments,
        tokens,
        synthesis: {
          summary: hasCasingError && hasQuoteError
            ? 'Clear-Site-Data contains unquoted or incorrectly cased tokens that browsers will ignore.'
            : hasCasingError
              ? 'Clear-Site-Data contains incorrectly cased tokens that browsers will ignore.'
              : hasInvalid
                ? 'Clear-Site-Data contains unquoted tokens that browsers will ignore.'
                : `Instructs the browser to wipe ${tokens.map((t) => t.raw).join(', ')} for this origin.`,
          bestFor: 'Sign-out endpoints or account deletion flows that must purge local client state.',
          bestForSource: CITATIONS.mwgClearSiteData,
          note,
          noteSource,
          fact: null,
        },
      };
    }

    case 'cookie': {
      if (!val) {
        return {
          segments: [],
          tokens: [],
          synthesis: { summary: 'Empty Cookie request header.', bestFor: null, note: null, fact: null },
        };
      }
      const { segments, tokens } = splitDelimitedTokens(val, ';', (item) => {
        const eq = item.indexOf('=');
        const name = eq === -1 ? item : item.slice(0, eq).trim();
        return {
          role: 'scope',
          title: eq === -1 ? 'Malformed cookie pair' : `Request cookie "${name}"`,
          detail: eq === -1
            ? 'Cookie request entries should be name=value pairs.'
            : 'Sent by the browser; attributes like Secure, HttpOnly, and Path are never included on requests.',
          invalid: eq === -1,
          warn: false,
        };
      });
      return {
        segments,
        tokens,
        synthesis: {
          summary: `Request header carrying ${tokens.length} cookie${tokens.length === 1 ? '' : 's'} from the browser to the server.`,
          bestFor: null,
          note: 'Request Cookie headers only contain name=value pairs; inspect Set-Cookie response headers to audit security flags.',
          fact: null,
        },
      };
    }

    case 'strict-transport-security':
      return analyzeHstsHeader(val);

    case 'content-security-policy':
    case 'content-security-policy-report-only':
      return analyzeCspHeader(headerName, val);

    case 'x-frame-options': {
      const upper = val.toUpperCase();
      const valid = upper === 'DENY' || upper === 'SAMEORIGIN';
      const isAllowFrom = upper.startsWith('ALLOW-FROM');
      return singleTokenPlate(val, {
        role: valid ? 'revalidate' : 'restrict',
        title: upper === 'DENY'
          ? 'Blocks all framing'
          : upper === 'SAMEORIGIN'
            ? 'Same-origin framing only'
            : isAllowFrom
              ? 'Obsolete ALLOW-FROM'
              : `Invalid value (${val})`,
        detail: valid
          ? 'Prevents clickjacking in legacy browsers; superseded by CSP frame-ancestors.'
          : isAllowFrom
            ? 'ALLOW-FROM is obsolete and ignored by modern browsers; use CSP frame-ancestors instead.'
            : 'Only DENY and SAMEORIGIN are supported by modern browsers.',
        warn: !valid,
        summary: valid
          ? `Controls iframe embedding (${upper}); modern sites should also set CSP frame-ancestors.`
          : 'Unsupported X-Frame-Options value; use CSP frame-ancestors instead.',
      });
    }

    case 'x-content-type-options': {
      const isNoSniff = val.toLowerCase() === 'nosniff';
      return singleTokenPlate(val, {
        role: isNoSniff ? 'revalidate' : 'unknown',
        title: isNoSniff ? 'Blocks MIME sniffing' : `Invalid value (${val})`,
        detail: isNoSniff
          ? 'Forces browsers to honor the declared Content-Type instead of guessing executable types.'
          : 'The only valid value for X-Content-Type-Options is "nosniff".',
        invalid: !isNoSniff,
        summary: isNoSniff
          ? 'Prevents MIME-type confusion attacks by blocking browser content sniffing.'
          : 'Invalid X-Content-Type-Options value; set it to "nosniff".',
        bestFor: isNoSniff ? 'All responses (especially user uploads, scripts, and stylesheets).' : null,
        bestForSource: isNoSniff ? CITATIONS.mwgXcto : null,
      });
    }

    case 'referrer-policy': {
      if (!val) {
        return {
          segments: [],
          tokens: [],
          synthesis: { summary: 'Empty Referrer-Policy header.', bestFor: null, note: null, fact: null },
        };
      }
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        const lowerItem = item.toLowerCase();
        const spec = REFERRER_POLICIES[lowerItem];
        if (spec) {
          return { role: spec.role, title: spec.title, detail: spec.detail, warn: Boolean(spec.warn), invalid: false };
        }
        return {
          role: 'unknown',
          title: `Unknown policy (${item})`,
          detail: 'Unrecognized Referrer-Policy token; browsers ignore it and fall back to earlier tokens.',
          warn: true,
          invalid: false,
        };
      });
      const effective = tokens.findLast((t) => REFERRER_POLICIES[t.raw.toLowerCase()]);
      const effectiveName = effective ? effective.raw.toLowerCase() : null;
      return {
        segments,
        tokens,
        synthesis: {
          summary: !effective
            ? 'No recognized Referrer-Policy token; browsers fall back to their default policy.'
            : tokens.length > 1
              ? `Uses "${effectiveName}" in modern browsers (with earlier tokens as legacy fallbacks).`
              : `Sets Referrer-Policy to "${effectiveName}": ${REFERRER_POLICIES[effectiveName].detail}`,
          bestFor: effectiveName === 'unsafe-url' ? null : 'Controlling how much URL information is leaked in the Referer header.',
          bestForSource: effectiveName === 'strict-origin-when-cross-origin' ? CITATIONS.mwgReferrerPolicy : null,
          note: effectiveName === 'unsafe-url'
            ? 'unsafe-url leaks full paths and query parameters across origins and over HTTP; prefer strict-origin-when-cross-origin.'
            : null,
          noteSource: effectiveName === 'unsafe-url' ? CITATIONS.mwgReferrerPolicy : null,
          fact: null,
        },
      };
    }

    case 'permissions-policy': {
      if (!val) {
        return {
          segments: [],
          tokens: [],
          synthesis: { summary: 'Empty Permissions-Policy header.', bestFor: null, note: null, fact: null },
        };
      }
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        const eq = item.indexOf('=');
        if (eq === -1) {
          return {
            role: 'unknown',
            title: `Malformed directive (${item})`,
            detail: 'Permissions-Policy entries use structured dictionary syntax: feature=(self "https://example.com") or feature=().',
            warn: false,
            invalid: true,
          };
        }
        const feature = item.slice(0, eq).trim();
        const allowList = item.slice(eq + 1).trim();
        if (allowList === '()') {
          return {
            role: 'revalidate',
            title: `${feature}: disabled`,
            detail: `Blocks the ${feature} browser feature on this document and all embedded iframes.`,
            warn: false,
            invalid: false,
          };
        }
        if (allowList === '*') {
          return {
            role: 'restrict',
            title: `${feature}: any origin (*)`,
            detail: `Permits ${feature} for this document and any embedded cross-origin iframe.`,
            warn: true,
            invalid: false,
          };
        }
        if (allowList === '(self)' || allowList === 'self') {
          return {
            role: 'scope',
            title: `${feature}: same origin only`,
            detail: `Allows ${feature} only on this origin (blocked in cross-origin iframes).`,
            warn: false,
            invalid: false,
          };
        }
        return {
          role: 'scope',
          title: `${feature}: allowlist`,
          detail: `Restricts the ${feature} feature to ${allowList}.`,
          warn: false,
          invalid: false,
        };
      });
      const disabledCount = tokens.filter((t) => t.raw.endsWith('=()')).length;
      const hasDelegation = tokens.some((t) => !t.invalid && !t.raw.endsWith('=()') && !t.raw.endsWith('=(self)') && !t.raw.endsWith('=self'));
      const ppNote = hasDelegation
        ? 'When delegating features to an iframe, also set the HTML allow attribute on the <iframe> element.'
        : disabledCount > 0
          ? 'Audit embedded third-party widgets before blocking features (blocked features can fail silently); pair with the HTML allow attribute when delegating to iframes.'
          : null;
      return {
        segments,
        tokens,
        synthesis: {
          summary: `Controls ${tokens.length} browser feature permission${tokens.length === 1 ? '' : 's'}${disabledCount > 0 ? ` (${disabledCount} completely disabled)` : ''}.`,
          bestFor: 'Limiting access to sensitive APIs (camera, microphone, geolocation, payment) in third-party iframes.',
          bestForSource: CITATIONS.mwgPermissionsPolicy,
          note: ppNote,
          noteSource: ppNote ? CITATIONS.mwgPermissionsPolicy : null,
          fact: null,
        },
      };
    }

    case 'cross-origin-opener-policy':
    case 'cross-origin-opener-policy-report-only': {
      const isReportOnly = lower.endsWith('-report-only');
      const baseVal = val.split(';')[0].trim().toLowerCase();
      const spec = COOP_VALUES[baseVal];
      return singleTokenPlate(val, {
        role: isReportOnly && spec ? 'stale' : (spec ? spec.role : 'unknown'),
        title: spec ? (isReportOnly ? `Report-only: ${spec.title}` : spec.title) : `Unknown COOP (${val})`,
        detail: spec
          ? (isReportOnly ? `Logs violations without enforcing. ${spec.detail}` : spec.detail)
          : 'Expected same-origin, same-origin-allow-popups, noopener-allow-popups, or unsafe-none.',
        warn: !spec,
        summary: spec
          ? `${isReportOnly ? 'Report-only COOP' : 'COOP'} "${baseVal}": ${spec.detail}`
          : 'Unrecognized Cross-Origin-Opener-Policy value; browsers ignore it.',
        note: !isReportOnly && baseVal === 'same-origin'
          ? 'Verify no OAuth, payment, or SSO flows rely on cross-origin window.opener before enforcing same-origin; otherwise prefer same-origin-allow-popups.'
          : null,
        noteSource: !isReportOnly && baseVal === 'same-origin' ? CITATIONS.mwgCoop : null,
      });
    }

    case 'cross-origin-embedder-policy':
    case 'cross-origin-embedder-policy-report-only': {
      const isReportOnly = lower.endsWith('-report-only');
      const baseVal = val.split(';')[0].trim().toLowerCase();
      const spec = COEP_VALUES[baseVal];
      return singleTokenPlate(val, {
        role: isReportOnly && spec ? 'stale' : (spec ? spec.role : 'unknown'),
        title: spec ? (isReportOnly ? `Report-only: ${spec.title}` : spec.title) : `Unknown COEP (${val})`,
        detail: spec
          ? (isReportOnly ? `Logs violations without blocking resources. ${spec.detail}` : spec.detail)
          : 'Expected require-corp, credentialless, or unsafe-none.',
        warn: !spec,
        summary: spec
          ? `${isReportOnly ? 'Report-only COEP' : 'COEP'} "${baseVal}": ${spec.detail}`
          : 'Unrecognized Cross-Origin-Embedder-Policy value; browsers ignore it.',
      });
    }

    case 'cross-origin-resource-policy': {
      const lowerVal = val.toLowerCase();
      const spec = CORP_VALUES[lowerVal];
      return singleTokenPlate(val, {
        role: spec ? spec.role : 'unknown',
        title: spec ? spec.title : `Unknown CORP (${val})`,
        detail: spec ? spec.detail : 'Expected same-origin, same-site, or cross-origin.',
        warn: !spec,
        summary: spec
          ? `CORP "${lowerVal}": ${spec.detail}`
          : 'Unrecognized Cross-Origin-Resource-Policy value; browsers ignore it.',
      });
    }

    case 'document-isolation-policy': {
      const baseVal = val.split(';')[0].trim().toLowerCase();
      const spec = DIP_VALUES[baseVal];
      return singleTokenPlate(val, {
        role: spec ? spec.role : 'unknown',
        title: spec ? spec.title : `Unknown DIP (${val})`,
        detail: spec ? spec.detail : 'Expected isolate-and-credentialless, isolate-and-require-corp, or none.',
        warn: !spec,
        summary: spec
          ? `Document-Isolation-Policy "${baseVal}": ${spec.detail}`
          : 'Unrecognized Document-Isolation-Policy value; browsers ignore it.',
        note: spec && baseVal !== 'none'
          ? 'Limited browser availability (Chrome/Edge 137+); use COOP: same-origin with COEP for cross-browser isolation in Firefox and Safari.'
          : null,
        noteSource: spec && baseVal !== 'none' ? CITATIONS.mwgCrossOriginIsolation : null,
      });
    }

    case 'reporting-endpoints': {
      if (!val) {
        return {
          segments: [],
          tokens: [],
          synthesis: { summary: 'Empty Reporting-Endpoints header.', bestFor: null, note: null, fact: null },
        };
      }
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        const eq = item.indexOf('=');
        if (eq === -1) {
          return {
            role: 'restrict',
            title: `Malformed endpoint (${item})`,
            detail: 'Reporting-Endpoints uses Structured Dictionary syntax: name="https://reports.example/endpoint".',
            warn: false,
            invalid: true,
          };
        }
        const epName = item.slice(0, eq).trim();
        const rawUrl = item.slice(eq + 1).trim();
        const isQuoted = rawUrl.startsWith('"') && rawUrl.endsWith('"') && rawUrl.length >= 2;
        const url = isQuoted ? rawUrl.slice(1, -1) : rawUrl;
        const isHttps = /^https:\/\//i.test(url) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(url);
        if (!isQuoted) {
          return {
            role: 'restrict',
            title: `Endpoint "${epName}" (missing quotes)`,
            detail: 'Endpoint URLs must be enclosed in double quotes (e.g., default="https://reports.example/default").',
            warn: false,
            invalid: true,
          };
        }
        if (!isHttps) {
          return {
            role: 'restrict',
            title: `Endpoint "${epName}" (requires HTTPS)`,
            detail: 'Reporting API endpoints must use HTTPS (or localhost) to receive reports.',
            warn: true,
            invalid: false,
          };
        }
        const isDefault = epName === 'default';
        return {
          role: 'stale',
          title: isDefault ? 'Default reporting endpoint' : `Endpoint "${epName}"`,
          detail: isDefault
            ? `Receives reports routed to "default" plus automatic browser deprecation and crash reports at ${url}.`
            : `Receives CSP, COOP, COEP, or Document-Policy violation reports routed to report-to=${epName} at ${url}.`,
          warn: false,
          invalid: false,
        };
      });
      const hasDefault = tokens.some((t) => !t.invalid && t.raw.split('=')[0].trim() === 'default');
      const hasInvalid = tokens.some((t) => t.invalid);
      return {
        segments,
        tokens,
        synthesis: {
          summary: hasInvalid
            ? 'Reporting-Endpoints contains malformed entries that browsers will ignore.'
            : `Defines ${tokens.length} Reporting API endpoint${tokens.length === 1 ? '' : 's'} for browser violation and telemetry reports.`,
          bestFor: 'Receiving CSP, COOP, COEP, deprecation, and crash reports via the Reporting API.',
          bestForSource: hasInvalid ? null : CITATIONS.mwgReportOnly,
          note: hasInvalid
            ? 'Format each entry as name="https://..." using double-quoted HTTPS URLs.'
            : !hasDefault
              ? 'Consider adding a "default" endpoint to also capture browser deprecation and crash reports automatically.'
              : null,
          noteSource: !hasInvalid && !hasDefault ? CITATIONS.mwgReportOnly : null,
          fact: null,
        },
      };
    }

    case 'document-policy':
    case 'document-policy-report-only': {
      if (!val) {
        return {
          segments: [],
          tokens: [],
          synthesis: { summary: `Empty ${headerName} header.`, bestFor: null, note: null, fact: null },
        };
      }
      const isReportOnly = lower.endsWith('-report-only');
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        const basePart = item.split(';')[0].trim();
        const eq = basePart.indexOf('=');
        const feature = (eq === -1 ? basePart : basePart.slice(0, eq)).trim();
        const valPart = eq === -1 ? null : basePart.slice(eq + 1).trim();
        const isDisabled = feature.startsWith('no-') || valPart === '?0';
        return {
          role: isReportOnly ? 'stale' : (isDisabled ? 'revalidate' : 'scope'),
          title: isReportOnly ? `Report-only: ${feature}` : (valPart ? `${feature}=${valPart}` : feature),
          detail: isReportOnly
            ? `Logs Document-Policy violations for ${feature} without blocking document features.`
            : `Configures the ${feature} document behavior policy${valPart ? ` to ${valPart}` : ''}.`,
          warn: false,
          invalid: false,
        };
      });
      return {
        segments,
        tokens,
        synthesis: {
          summary: isReportOnly
            ? `Report-only Document-Policy auditing ${tokens.length} document feature rule${tokens.length === 1 ? '' : 's'} without enforcement.`
            : `Enforces ${tokens.length} Document-Policy rule${tokens.length === 1 ? '' : 's'} for this document.`,
          bestFor: isReportOnly
            ? 'Testing Document-Policy restrictions against real traffic before enforcing.'
            : 'Restricting legacy or performance-impacting document behaviors.',
          bestForSource: isReportOnly ? CITATIONS.mwgReportOnly : null,
          note: null,
          fact: null,
        },
      };
    }

    case 'access-control-allow-origin': {
      const isWildcard = val === '*';
      const isNull = val.toLowerCase() === 'null';
      const hasMultiple = val.includes(',') || /\s/.test(val);
      const hasTrailingSlash = !hasMultiple && /^https?:\/\/[^/]+\/$/.test(val);
      const invalid = hasMultiple || hasTrailingSlash;
      return singleTokenPlate(val, {
        role: invalid || isNull ? 'restrict' : isWildcard ? 'stale' : 'scope',
        title: hasMultiple
          ? 'Invalid multiple origins'
          : hasTrailingSlash
            ? 'Invalid trailing slash'
            : isNull
              ? 'Allows "null" origin (risky)'
              : isWildcard
                ? 'Any origin (*)'
                : `Allows ${val}`,
        detail: hasMultiple
          ? 'Only a single origin or "*" is valid per the Fetch spec; dynamically echo the matched request Origin with Vary: Origin.'
          : hasTrailingSlash
            ? 'CORS origins must be scheme + host (+ optional port) with no trailing slash or path.'
            : isNull
              ? 'Allows sandboxed iframes, data: URLs, and file:// documents to read this response; avoid "null" in production.'
              : isWildcard
                ? 'Permits any origin to read the response (cannot be combined with Allow-Credentials: true).'
                : `Permits cross-origin reads from ${val} (pair with Vary: Origin if cacheable).`,
        warn: isNull,
        invalid,
        summary: hasMultiple
          ? 'Invalid Access-Control-Allow-Origin: browsers only accept a single origin or "*".'
          : hasTrailingSlash
            ? 'Invalid Access-Control-Allow-Origin: remove the trailing slash from the origin.'
            : isNull
              ? 'Permits the opaque "null" origin via CORS, which sandboxed iframes can spoof.'
              : isWildcard
                ? 'Allows any origin to read this response via CORS (anonymous requests only).'
                : `Allows cross-origin reads from ${val}.`,
        note: isNull
          ? 'Avoid Access-Control-Allow-Origin: null; specify an explicit https:// origin instead.'
          : null,
      });
    }

    case 'access-control-allow-credentials': {
      const isTrue = val === 'true';
      return singleTokenPlate(val, {
        role: isTrue ? 'revalidate' : 'unknown',
        title: isTrue ? 'Allows cookies & auth' : `Ignored value (${val})`,
        detail: isTrue
          ? 'Exposes the response to credentialed cross-origin requests (cookies, Authorization).'
          : 'The only valid value is lowercase "true".',
        warn: !isTrue,
        summary: isTrue
          ? 'Allows browsers to expose credentialed cross-origin responses to JavaScript.'
          : 'Only "true" is valid for Access-Control-Allow-Credentials.',
      });
    }

    case 'access-control-allow-methods': {
      if (!val) {
        return { segments: [], tokens: [], synthesis: { summary: 'Empty Access-Control-Allow-Methods header.', bestFor: null, note: null, fact: null } };
      }
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        if (item === '*') {
          return {
            role: 'stale',
            title: 'Any method (*)',
            detail: 'Permits any HTTP method for non-credentialed cross-origin requests (treated literally when credentials are included).',
            warn: false,
            invalid: false,
          };
        }
        const isStd = STANDARD_HTTP_METHODS.has(item.toUpperCase());
        return {
          role: 'scope',
          title: `Allows ${item.toUpperCase()}`,
          detail: isStd
            ? `Permits cross-origin ${item.toUpperCase()} requests after a CORS preflight check.`
            : `Custom HTTP method "${item}" permitted in CORS preflight responses.`,
          warn: false,
          invalid: false,
        };
      });
      return {
        segments,
        tokens,
        synthesis: {
          summary: `Permits cross-origin ${tokens.map((t) => t.raw).join(', ')} requests during CORS preflight.`,
          bestFor: null,
          note: null,
          fact: null,
        },
      };
    }

    case 'access-control-allow-headers': {
      if (!val) {
        return { segments: [], tokens: [], synthesis: { summary: 'Empty Access-Control-Allow-Headers header.', bestFor: null, note: null, fact: null } };
      }
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        if (item === '*') {
          return {
            role: 'stale',
            title: 'Any request header (*)',
            detail: 'Allows arbitrary non-safelisted request headers (does not cover Authorization or credentialed requests).',
            warn: false,
            invalid: false,
          };
        }
        return {
          role: 'scope',
          title: `Allows ${item}`,
          detail: `Permits cross-origin requests to send the ${item} header.`,
          warn: false,
          invalid: false,
        };
      });
      const hasStar = tokens.some((t) => t.raw === '*');
      return {
        segments,
        tokens,
        synthesis: {
          summary: hasStar
            ? 'Allows cross-origin requests to send any header (except Authorization on credentialed requests).'
            : `Permits cross-origin requests to include ${tokens.map((t) => t.raw).join(', ')}.`,
          bestFor: null,
          note: hasStar ? '"*" does not cover the Authorization header; list Authorization explicitly if needed.' : null,
          fact: null,
        },
      };
    }

    case 'access-control-expose-headers': {
      if (!val) {
        return { segments: [], tokens: [], synthesis: { summary: 'Empty Access-Control-Expose-Headers header.', bestFor: null, note: null, fact: null } };
      }
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => ({
        role: item === '*' ? 'stale' : 'scope',
        title: item === '*' ? 'Exposes all headers (*)' : `Exposes ${item}`,
        detail: item === '*'
          ? 'Makes all response headers readable via fetch() on anonymous requests (ignored for credentialed requests).'
          : `Allows cross-origin JavaScript to read the ${item} response header.`,
        warn: false,
        invalid: false,
      }));
      return {
        segments,
        tokens,
        synthesis: {
          summary: `Exposes ${tokens.map((t) => t.raw).join(', ')} to cross-origin JavaScript callers.`,
          bestFor: null,
          note: null,
          fact: null,
        },
      };
    }

    case 'access-control-max-age': {
      const valid = /^(?:-1|\d+)$/.test(val);
      const sec = valid ? Number(val) : null;
      const isDisable = valid && sec <= 0;
      const isOverflow = valid && !Number.isSafeInteger(sec);
      const exceedsBrowserCap = valid && !isOverflow && sec > 7200;
      return singleTokenPlate(val, {
        role: isDisable ? 'restrict' : 'freshness',
        title: !valid
          ? 'Invalid CORS max-age'
          : isOverflow
            ? 'Very large preflight TTL (capped)'
            : isDisable
              ? 'Disables preflight caching'
              : `Cache preflight for ${formatDuration(sec)}`,
        detail: !valid
          ? 'Access-Control-Max-Age must be a non-negative integer number of seconds (or -1 to disable).'
          : isDisable
            ? 'Forces browsers to send a fresh OPTIONS preflight before every non-simple cross-origin request.'
            : exceedsBrowserCap || isOverflow
              ? 'Browsers clamp preflight cache lifetimes (Chromium caps at 2 hours / 7200s; Firefox caps at 24 hours).'
              : 'Caches the CORS OPTIONS preflight result for this duration to avoid repeated preflight round-trips.',
        warn: isOverflow || exceedsBrowserCap,
        invalid: !valid,
        summary: !valid
          ? 'Malformed Access-Control-Max-Age header; expect non-negative integer seconds (or -1).'
          : isDisable
            ? 'Disables caching of CORS OPTIONS preflight responses.'
            : `Caches CORS preflight responses for up to ${isOverflow ? 'the browser cap' : formatDuration(sec)}.`,
        note: exceedsBrowserCap || isOverflow
          ? 'Chromium caps Access-Control-Max-Age at 7200 seconds (2 hours) and Firefox caps it at 86400 seconds (24 hours).'
          : null,
      });
    }

    default:
      return singleTokenPlate(val, {
        role: 'unknown',
        title: `${headerName}`,
        detail: 'Standard or custom HTTP header value.',
        summary: `${headerName}: ${val}`,
      });
  }
}

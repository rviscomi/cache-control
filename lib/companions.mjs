/**
 * Lightweight structured analyzers for companion HTTP headers (caching, cookies, security, CORS, generic)
 * so every header in a pasted multi-header response renders cleanly in the Typographic Syntax Plate.
 *
 * @module lib/companions
 */

import { formatCookieDuration } from './set-cookie.mjs';

export const GENERIC_ROLES = Object.freeze([
  { role: 'scope', label: 'Scope / Target', examples: ['directive', 'origin', 'header'] },
  { role: 'freshness', label: 'Lifetime / Timing', examples: ['Age', 'Expires', 'max-age'] },
  { role: 'revalidate', label: 'Security / Validation', examples: ['ETag', 'HSTS', 'CSP'] },
  { role: 'stale', label: 'Policy / Fallback', examples: ['Vary', 'SameSite', 'Report-Only'] },
  { role: 'restrict', label: 'Restriction / Unsafe', examples: ['unsafe-inline', '*', 'DENY'] },
]);

function singleTokenPlate(raw, { role = 'scope', title, detail, warn = false, invalid = false, summary, bestFor = null, note = null }) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return {
      segments: [],
      tokens: [],
      synthesis: { summary: 'Empty header value.', bestFor: null, note: null, fact: null },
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
    synthesis: { summary: summary || detail, bestFor, note, fact: null },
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
      return singleTokenPlate(val, {
        role: 'freshness',
        title: valid ? `Cached for ${formatCookieDuration(sec)}` : 'Invalid Age value',
        detail: valid
          ? `This response has already spent ${sec.toLocaleString('en-US')} seconds in a shared cache.`
          : 'Age must be a non-negative integer number of seconds.',
        invalid: !valid,
        summary: valid
          ? `Shared cache reports this response is ${formatCookieDuration(sec)} old (subtracted from Cache-Control max-age).`
          : 'Malformed Age header; caches expect a non-negative integer in seconds.',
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
      const ms = Date.parse(val);
      const valid = !Number.isNaN(ms);
      const diffSec = valid ? Math.round((ms - now) / 1000) : null;
      return singleTokenPlate(val, {
        role: valid && diffSec <= 0 ? 'restrict' : 'freshness',
        title: !valid
          ? 'Invalid HTTP date'
          : diffSec <= 0
            ? 'Expired date'
            : `Fresh for ~${formatCookieDuration(diffSec)}`,
        detail: !valid
          ? 'Unparseable Expires values are treated as already expired per RFC 9111.'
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
      const valid = isWeak || isStrong;
      return singleTokenPlate(val, {
        role: 'revalidate',
        title: !valid ? 'Malformed ETag' : isWeak ? 'Weak validator' : 'Strong validator',
        detail: !valid
          ? 'ETag values must be enclosed in double quotes (optionally prefixed with W/).'
          : isWeak
            ? 'Matches semantically equivalent representations (used for If-None-Match 304 checks).'
            : 'Matches byte-for-byte identical representations (supports 304 checks and Range requests).',
        invalid: !valid,
        summary: !valid
          ? 'Invalid ETag syntax; wrap the validator token in double quotes.'
          : isWeak
            ? 'Weak ETag validator enabling conditional 304 Not Modified revalidation.'
            : 'Strong ETag validator enabling conditional 304 revalidation and byte-range requests.',
      });
    }

    case 'last-modified': {
      const ms = Date.parse(val);
      const valid = !Number.isNaN(ms);
      return singleTokenPlate(val, {
        role: 'revalidate',
        title: valid ? 'Modification timestamp' : 'Invalid HTTP date',
        detail: valid
          ? 'Enables conditional If-Modified-Since revalidation and heuristic freshness.'
          : 'Last-Modified should be a valid IMF-fixdate (RFC 9110).',
        invalid: !valid,
        summary: valid
          ? 'Provides a timestamp validator for If-Modified-Since 304 checks.'
          : 'Malformed Last-Modified date.',
      });
    }

    case 'vary': {
      const { segments, tokens } = splitDelimitedTokens(val, ',', (item) => {
        const lowerItem = item.toLowerCase();
        if (lowerItem === '*') {
          return {
            role: 'restrict',
            title: 'Uncacheable wildcard (*)',
            detail: 'Tells caches that every request varies unpredictably, preventing reuse.',
            warn: true,
          };
        }
        if (lowerItem === 'user-agent' || lowerItem === 'cookie') {
          return {
            role: 'stale',
            title: `High-cardinality key (${item})`,
            detail: `Varying on ${item} creates too many cache variants and destroys CDN hit rates.`,
            warn: true,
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
      const hasStar = tokens.some((t) => t.raw === '*');
      const hasHighCard = tokens.some((t) => ['user-agent', 'cookie'].includes(t.raw.toLowerCase()));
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
              ? 'Varying on User-Agent or Cookie severely fragments shared caches.'
              : null,
          fact: null,
        },
      };
    }

    case 'cookie': {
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

    case 'strict-transport-security': {
      const { segments, tokens } = splitDelimitedTokens(val, ';', (item) => {
        const lowerItem = item.toLowerCase();
        if (lowerItem.startsWith('max-age=')) {
          const sec = Number(item.slice(8).trim());
          const valid = /^\d+$/.test(item.slice(8).trim());
          return {
            role: valid && sec === 0 ? 'restrict' : 'freshness',
            title: !valid ? 'Invalid HSTS max-age' : sec === 0 ? 'Disables HSTS' : `HTTPS for ${formatCookieDuration(sec)}`,
            detail: !valid
              ? 'HSTS max-age must be a non-negative integer.'
              : sec === 0
                ? 'Removes this host from the browser HSTS list.'
                : 'Browsers automatically upgrade HTTP requests to HTTPS for this duration.',
            invalid: !valid,
            warn: valid && sec > 0 && sec < 31536000,
          };
        }
        if (lowerItem === 'includesubdomains') {
          return {
            role: 'scope',
            title: 'Includes all subdomains',
            detail: 'Applies HTTPS enforcement to every subdomain under this host.',
            warn: false,
            invalid: false,
          };
        }
        if (lowerItem === 'preload') {
          return {
            role: 'revalidate',
            title: 'HSTS preload eligible',
            detail: 'Signals intent to be included in browser built-in HSTS preload lists.',
            warn: false,
            invalid: false,
          };
        }
        return {
          role: 'unknown',
          title: `Unknown directive (${item})`,
          detail: 'Not a standard RFC 6797 HSTS directive.',
          warn: true,
          invalid: false,
        };
      });
      return {
        segments,
        tokens,
        synthesis: {
          summary: 'Enforces HTTPS-only connections via HTTP Strict Transport Security (HSTS).',
          bestFor: 'Preventing protocol downgrade and SSL-stripping attacks.',
          note: null,
          fact: null,
        },
      };
    }

    case 'content-security-policy':
    case 'content-security-policy-report-only': {
      const isReportOnly = lower.endsWith('-report-only');
      const { segments, tokens } = splitDelimitedTokens(val, ';', (item) => {
        const parts = item.split(/\s+/);
        const dir = parts[0].toLowerCase();
        const rest = parts.slice(1).join(' ');
        const hasUnsafe = /'unsafe-inline'|'unsafe-eval'/i.test(rest);
        const isReporting = dir === 'report-uri' || dir === 'report-to';
        return {
          role: hasUnsafe ? 'restrict' : isReporting ? 'stale' : 'revalidate',
          title: hasUnsafe ? `${dir} (allows unsafe execution)` : `${dir}`,
          detail: hasUnsafe
            ? 'Uses unsafe-inline or unsafe-eval, weakening XSS protection.'
            : rest ? `Allows: ${rest}` : 'Directive with no source expressions.',
          warn: hasUnsafe,
          invalid: false,
        };
      });
      const hasUnsafe = tokens.some((t) => t.warn);
      return {
        segments,
        tokens,
        synthesis: {
          summary: isReportOnly
            ? `Report-only Content Security Policy with ${tokens.length} directive${tokens.length === 1 ? '' : 's'} (logs violations without blocking).`
            : `Enforced Content Security Policy with ${tokens.length} directive${tokens.length === 1 ? '' : 's'}.`,
          bestFor: isReportOnly ? 'Safely testing new CSP rules in production before enforcing.' : 'Mitigating XSS, clickjacking, and data injection.',
          note: hasUnsafe ? 'Contains unsafe-inline or unsafe-eval; consider nonces or hashes instead.' : null,
          fact: null,
        },
      };
    }

    case 'x-frame-options': {
      const upper = val.toUpperCase();
      const valid = upper === 'DENY' || upper === 'SAMEORIGIN';
      return singleTokenPlate(val, {
        role: valid ? 'revalidate' : 'restrict',
        title: upper === 'DENY' ? 'Blocks all framing' : upper === 'SAMEORIGIN' ? 'Same-origin framing only' : `Deprecated/invalid (${val})`,
        detail: valid
          ? 'Prevents clickjacking in legacy browsers; superseded by CSP frame-ancestors.'
          : 'Only DENY and SAMEORIGIN are supported by modern browsers.',
        warn: !valid,
        summary: valid
          ? `Controls iframe embedding (${upper}); modern sites should also set CSP frame-ancestors.`
          : 'Unsupported X-Frame-Options value; use CSP frame-ancestors instead.',
      });
    }

    case 'access-control-allow-origin': {
      const isWildcard = val === '*';
      return singleTokenPlate(val, {
        role: isWildcard ? 'stale' : 'scope',
        title: isWildcard ? 'Any origin (*)' : `Allows ${val}`,
        detail: isWildcard
          ? 'Permits any origin to read the response (cannot be combined with Allow-Credentials: true).'
          : `Permits cross-origin reads from ${val}.`,
        summary: isWildcard
          ? 'Allows any origin to read this response via CORS (anonymous requests only).'
          : `Allows cross-origin reads from ${val}.`,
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

    default:
      return singleTokenPlate(val, {
        role: 'unknown',
        title: `${headerName}`,
        detail: 'Standard or custom HTTP header value.',
        summary: `${headerName}: ${val}`,
      });
  }
}

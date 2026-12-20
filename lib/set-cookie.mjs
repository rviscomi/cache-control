/**
 * RFC 6265bis Set-Cookie header parser, diagnostics, plain-English synthesizer,
 * Access & Delivery Matrix builder, and Capo-compatible HeaderValidation adapter.
 *
 * @module lib/set-cookie
 */

import { CITATIONS } from './citations.mjs';
import { formatDuration } from './duration.mjs';

export const DEFAULT_SET_COOKIE = '__Host-sid=a1b2c3d4; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax';

// Chromium & RFC 6265bis maximum cookie lifetime: 400 days in seconds
export const MAX_COOKIE_LIFETIME_SECONDS = 400 * 86400; // 34,560,000
export const MAX_COOKIE_BYTES = 4096;

const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CREDENTIAL_NAME_RE = /(?:^|[-_])(sess|session|sid|token|auth|jwt|csrf|xsrf|access|refresh|login|passwd|secret)(?:$|[-_])/i;

export const SET_COOKIE_ROLES = Object.freeze([
  { role: 'scope', label: 'Identity & Scope', examples: ['name=value', 'Domain', 'Path', 'Partitioned', '__Host-'] },
  { role: 'freshness', label: 'Lifetime', examples: ['Max-Age', 'Expires'] },
  { role: 'revalidate', label: 'Security', examples: ['Secure', 'HttpOnly'] },
  { role: 'stale', label: 'Cross-site', examples: ['SameSite=Strict', 'SameSite=Lax', 'SameSite=None'] },
  { role: 'restrict', label: 'Deletion', examples: ['Max-Age=0', 'expired date', 'name='] },
]);

export const SET_COOKIE_DIRECTIVE_ROLES = Object.freeze({
  '__host-http-': 'scope',
  '__host-': 'scope',
  '__http-': 'scope',
  '__secure-': 'scope',
  domain: 'scope',
  path: 'scope',
  partitioned: 'scope',
  'max-age': 'freshness',
  expires: 'freshness',
  secure: 'revalidate',
  httponly: 'revalidate',
  samesite: 'stale',
});

export const SET_COOKIE_PRESETS = Object.freeze([
  { label: 'Strict __Host-', value: '__Host-sid=a1b2c3d4; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Strict' },
  { label: 'Session auth', value: '__Host-sid=a1b2c3d4; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax' },
  { label: 'CHIPS 3P', value: 'embed_id=9f8e7d; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=None; Partitioned' },
  { label: 'Delete cookie', value: 'session=; Path=/; Max-Age=0; Secure; HttpOnly' },
  { label: 'Insecure legacy', value: 'auth_token=abc123; Domain=.example.com; Max-Age=63072000; SameSite=None' },
]);

export const SET_COOKIE_BANK = Object.freeze([
  '__Host-sid=a1b2c3d4; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Strict',
  '__Host-session_id=a1b2c3d4; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax',
  '__Host-csrf=tok_7f3a; Path=/; Secure; SameSite=Lax',
  '__Secure-session=s_91c2; Path=/; Max-Age=86400; Secure; HttpOnly; SameSite=Lax',
  '__Secure-sid=a1b2c3d4; Domain=example.com; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax',
  'embed_id=9f8e7d; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=None; Partitioned',
  'theme=dark; Path=/; Max-Age=31536000; SameSite=Lax',
  'locale=en-US; Domain=example.com; Path=/; Max-Age=2592000; Secure; SameSite=Lax',
  'session=; Path=/; Max-Age=0; Secure; HttpOnly',
  'legacy_sid=abc123; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Path=/; HttpOnly',
  'auth_token=abc123; Domain=.example.com; Max-Age=63072000; SameSite=None',
  '__Host-bad=1; Domain=example.com; Path=/app; Secure',
  'ab_bucket=control; Path=/; Max-Age=604800; Secure; SameSite=None; Priority=Low',
  'prefs=compact; Path=/account; Max-Age=1209600; Secure; SameSite=Strict',
  'ui_density=compact; Path=/; Max-Age=86400; Secure',
]);

/**
 * Format a non-negative number of seconds into a concise human duration.
 * Re-exported from lib/duration.mjs for backwards compatibility.
 */
export { formatDuration as formatCookieDuration };

/**
 * Format a Date as a short UTC timestamp for annotations.
 * @param {Date} date
 * @returns {string}
 */
function formatUtcDate(date) {
  return date.toUTCString().replace(/^[^,]+,\s*/, '').replace(/:00 GMT$/, ' UTC').replace(/ GMT$/, ' UTC');
}

function findNextSemicolon(str, start) {
  return str.indexOf(';', start);
}

/**
 * Parse a Set-Cookie header value into syntax segments and annotated tokens.
 *
 * @param {string} rawInput
 * @param {{ now?: number }} [options]
 * @returns {{
 *   raw: string,
 *   segments: Array<{ type: 'token' | 'sep', text: string, token?: any }>,
 *   tokens: Array<any>,
 * }}
 */
export function parseSetCookieHeader(rawInput, { now = Date.now() } = {}) {
  let raw = String(rawInput || '');
  raw = raw.replace(/^\s*set-cookie\s*:\s*/i, '');

  const segments = [];
  const tokens = [];

  if (!raw.trim()) {
    return { raw, segments, tokens };
  }

  let cursor = 0;
  let partIdx = 0;

  while (cursor <= raw.length) {
    const semi = findNextSemicolon(raw, cursor);
    const end = semi === -1 ? raw.length : semi;
    const slice = raw.slice(cursor, end);

    const leadMatch = slice.match(/^\s*/);
    const trailMatch = slice.match(/\s*$/);
    const leadLen = leadMatch ? leadMatch[0].length : 0;
    const trailLen = trailMatch ? trailMatch[0].length : 0;
    const trimmed = slice.trim();

    if (leadLen > 0) {
      segments.push({ type: 'sep', text: slice.slice(0, leadLen) });
    }

    if (trimmed.length > 0) {
      const tokenStart = cursor + leadLen;
      const tokenEnd = end - trailLen;
      const token = partIdx === 0
        ? parseCookiePair(trimmed, tokenStart, tokenEnd)
        : parseCookieAttribute(trimmed, tokenStart, tokenEnd, now);
      token.index = tokens.length;
      tokens.push(token);
      segments.push({ type: 'token', text: trimmed, token });
      partIdx += 1;
    }

    if (trailLen > 0 && trimmed.length > 0) {
      segments.push({ type: 'sep', text: slice.slice(slice.length - trailLen) });
    }

    if (semi === -1) break;
    segments.push({ type: 'sep', text: ';' });
    cursor = semi + 1;
  }

  return { raw, segments, tokens };
}

function parseCookiePair(raw, start, end) {
  const eqIdx = raw.indexOf('=');
  if (eqIdx === -1) {
    return {
      kind: 'pair',
      name: '',
      rawName: raw,
      value: null,
      raw,
      start,
      end,
      role: 'restrict',
      title: 'Missing "=" in cookie pair',
      detail: 'A Set-Cookie header must start with name=value.',
      invalid: true,
      warn: false,
      prefix: null,
    };
  }

  const rawName = raw.slice(0, eqIdx).trim();
  const rawVal = raw.slice(eqIdx + 1).trim();
  const prefix = rawName.startsWith('__Host-Http-')
    ? '__Host-Http-'
    : rawName.startsWith('__Host-')
      ? '__Host-'
      : rawName.startsWith('__Http-')
        ? '__Http-'
        : rawName.startsWith('__Secure-')
          ? '__Secure-'
          : null;

  if (!rawName) {
    return {
      kind: 'pair',
      name: '',
      rawName,
      value: rawVal,
      raw,
      start,
      end,
      role: 'restrict',
      title: 'Empty cookie name',
      detail: 'Nameless cookies are discouraged and rejected by strict parsers.',
      invalid: true,
      warn: false,
      prefix: null,
    };
  }

  if (!COOKIE_NAME_RE.test(rawName)) {
    return {
      kind: 'pair',
      name: rawName,
      rawName,
      value: rawVal,
      raw,
      start,
      end,
      role: 'restrict',
      title: 'Invalid cookie name',
      detail: 'Cookie names must be RFC 9110 tokens without spaces or separators.',
      invalid: true,
      warn: false,
      prefix,
    };
  }

  if (prefix === '__Host-Http-') {
    return {
      kind: 'pair',
      name: rawName,
      rawName,
      value: rawVal,
      raw,
      start,
      end,
      role: 'scope',
      title: 'Host-locked HTTP-only cookie',
      detail: '__Host-Http- enforces Secure, HttpOnly, Path=/, and host-only scope (no Domain).',
      invalid: false,
      warn: false,
      prefix,
    };
  }

  if (prefix === '__Host-') {
    return {
      kind: 'pair',
      name: rawName,
      rawName,
      value: rawVal,
      raw,
      start,
      end,
      role: 'scope',
      title: 'Host-locked cookie',
      detail: '__Host- enforces Secure, Path=/, and host-only scope (no Domain).',
      invalid: false,
      warn: false,
      prefix,
    };
  }

  if (prefix === '__Http-') {
    return {
      kind: 'pair',
      name: rawName,
      rawName,
      value: rawVal,
      raw,
      start,
      end,
      role: 'scope',
      title: 'HTTPS & HTTP-only cookie',
      detail: '__Http- requires both Secure and HttpOnly so it is only sent over HTTPS and hidden from JavaScript.',
      invalid: false,
      warn: false,
      prefix,
    };
  }

  if (prefix === '__Secure-') {
    return {
      kind: 'pair',
      name: rawName,
      rawName,
      value: rawVal,
      raw,
      start,
      end,
      role: 'scope',
      title: 'HTTPS-locked cookie',
      detail: '__Secure- requires the Secure attribute so it is only set over HTTPS.',
      invalid: false,
      warn: false,
      prefix,
    };
  }

  const isEmptyVal = rawVal === '' || rawVal === '""';
  return {
    kind: 'pair',
    name: rawName,
    rawName,
    value: rawVal,
    raw,
    start,
    end,
    role: isEmptyVal ? 'restrict' : 'scope',
    title: isEmptyVal ? `Clears "${rawName}"` : `Cookie "${rawName}"`,
    detail: isEmptyVal
      ? 'Empty value commonly paired with Max-Age=0 to delete the cookie.'
      : `Stores value for "${rawName}" on the client.`,
    invalid: false,
    warn: false,
    prefix: null,
  };
}

function parseCookieAttribute(raw, start, end, now) {
  const eqIdx = raw.indexOf('=');
  const rawName = (eqIdx === -1 ? raw : raw.slice(0, eqIdx)).trim();
  const name = rawName.toLowerCase();
  const hasValue = eqIdx !== -1;
  const value = hasValue ? raw.slice(eqIdx + 1).trim() : null;

  const base = {
    kind: 'attr',
    name,
    rawName,
    value,
    raw,
    start,
    end,
    invalid: false,
    warn: false,
    seconds: null,
    expiresAt: null,
  };

  switch (name) {
    case 'secure': {
      if (hasValue && value !== '') {
        return {
          ...base,
          role: 'revalidate',
          title: 'HTTPS only (unexpected value)',
          detail: 'Secure is a boolean flag and should not take a value. Browsers ignore the value and still treat Secure as present.',
          warn: true,
        };
      }
      return {
        ...base,
        role: 'revalidate',
        title: 'HTTPS only',
        detail: 'Sent only over encrypted HTTPS connections (plus localhost).',
      };
    }

    case 'httponly': {
      if (hasValue && value !== '') {
        return {
          ...base,
          role: 'revalidate',
          title: 'Hidden from JS (unexpected value)',
          detail: 'HttpOnly is a boolean flag and should not take a value. Browsers ignore the value and still treat HttpOnly as present.',
          warn: true,
        };
      }
      return {
        ...base,
        role: 'revalidate',
        title: 'Hidden from JavaScript',
        detail: 'Blocked from document.cookie, reducing XSS session theft.',
      };
    }

    case 'partitioned': {
      if (hasValue && value !== '') {
        return {
          ...base,
          role: 'scope',
          title: 'Partitioned (unexpected value)',
          detail: 'Partitioned is a boolean flag and should not take a value. Browsers ignore the value and still treat Partitioned as present.',
          warn: true,
        };
      }
      return {
        ...base,
        role: 'scope',
        title: 'Partitioned (CHIPS)',
        detail: 'Isolated per top-level site when used in third-party embeds.',
      };
    }

    case 'path': {
      if (!hasValue || !value) {
        return {
          ...base,
          role: 'scope',
          title: 'Empty Path attribute',
          detail: 'Without a path starting with "/", browsers fall back to the request path.',
          warn: true,
        };
      }
      if (!value.startsWith('/')) {
        return {
          ...base,
          role: 'scope',
          title: `Relative Path "${value}"`,
          detail: 'Paths should start with "/"; browsers ignore relative paths and use the default path.',
          warn: true,
        };
      }
      return {
        ...base,
        role: 'scope',
        title: value === '/' ? 'All paths on host' : `Path ${value}`,
        detail: value === '/'
          ? 'Sent on every URL path under the matching host.'
          : `Sent only on URLs under ${value}.`,
      };
    }

    case 'domain': {
      if (!hasValue || !value) {
        return {
          ...base,
          role: 'scope',
          title: 'Empty Domain attribute',
          detail: 'Ignored by browsers; the cookie stays host-only.',
          warn: true,
        };
      }
      const leadingDot = value.startsWith('.');
      const normalizedDomain = leadingDot ? value.slice(1) : value;
      return {
        ...base,
        role: 'scope',
        title: `Host + subdomains of ${normalizedDomain}`,
        detail: leadingDot
          ? `Sent to ${normalizedDomain} and all subdomains. The leading dot is ignored per RFC 6265.`
          : `Sent to ${normalizedDomain} and all of its subdomains (broader than omitting Domain).`,
        warn: leadingDot,
      };
    }

    case 'max-age': {
      if (!hasValue || !value || !/^-?\d+$/.test(value)) {
        return {
          ...base,
          role: 'freshness',
          title: 'Invalid Max-Age',
          detail: 'Max-Age must be an integer number of seconds.',
          invalid: true,
        };
      }
      const seconds = Number(value);
      if (!Number.isSafeInteger(seconds)) {
        if (value.startsWith('-')) {
          return {
            ...base,
            seconds: -1,
            role: 'restrict',
            title: 'Delete immediately',
            detail: 'Non-positive Max-Age instructs the browser to expire and remove the cookie now.',
          };
        }
        return {
          ...base,
          seconds: MAX_COOKIE_LIFETIME_SECONDS + 1,
          isOverflow: true,
          role: 'freshness',
          title: 'Very large Max-Age (capped at 400d)',
          detail: 'Exceeds JavaScript safe integer range and the 400-day RFC 6265bis / Chromium upper limit; browsers clamp it to 400 days.',
          warn: true,
        };
      }
      if (seconds <= 0) {
        return {
          ...base,
          seconds,
          role: 'restrict',
          title: 'Delete immediately',
          detail: 'Non-positive Max-Age instructs the browser to expire and remove the cookie now.',
        };
      }
      const capped = seconds > MAX_COOKIE_LIFETIME_SECONDS;
      const dur = formatDuration(seconds);
      return {
        ...base,
        seconds,
        role: 'freshness',
        title: capped ? `Lives ${dur} (capped at 400d)` : `Lives for ${dur}`,
        detail: capped
          ? 'Exceeds the 400-day RFC 6265bis / Chromium upper limit; browsers clamp it to 400 days.'
          : `Persists across restarts for ${seconds.toLocaleString('en-US')} seconds.`,
        warn: capped,
      };
    }

    case 'expires': {
      if (!hasValue || !value) {
        return {
          ...base,
          role: 'freshness',
          title: 'Empty Expires date',
          detail: 'Provide an RFC 1123 HTTP date (e.g., Wed, 21 Oct 2026 07:28:00 GMT).',
          invalid: true,
        };
      }
      const parsedMs = Date.parse(value);
      if (Number.isNaN(parsedMs)) {
        return {
          ...base,
          role: 'freshness',
          title: 'Invalid Expires date',
          detail: 'Could not parse HTTP date; browsers ignore unparseable Expires values.',
          invalid: true,
        };
      }
      const diffSec = Math.round((parsedMs - now) / 1000);
      const dateStr = formatUtcDate(new Date(parsedMs));
      if (diffSec <= 0) {
        return {
          ...base,
          expiresAt: parsedMs,
          seconds: diffSec,
          role: 'restrict',
          title: 'Expired (deletes cookie)',
          detail: `${dateStr} is in the past, so browsers remove the cookie immediately.`,
        };
      }
      const capped = diffSec > MAX_COOKIE_LIFETIME_SECONDS;
      return {
        ...base,
        expiresAt: parsedMs,
        seconds: diffSec,
        role: 'freshness',
        title: `Expires ${dateStr}`,
        detail: capped
          ? `About ${formatDuration(diffSec)} from now, which exceeds the 400-day browser cap.`
          : `Persists for about ${formatDuration(diffSec)} based on the client clock.`,
        warn: capped,
      };
    }

    case 'samesite': {
      const mode = (value || '').toLowerCase();
      if (mode === 'strict') {
        return {
          ...base,
          role: 'stale',
          title: 'Same-site only (Strict)',
          detail: 'Never sent on cross-site requests, including clicking a link from another site.',
        };
      }
      if (mode === 'lax') {
        return {
          ...base,
          role: 'stale',
          title: 'Links from other sites allowed (Lax)',
          detail: 'Sent on same-site requests and when clicking a link from another site (GET), but blocked in embeds, fetches, and cross-site POST forms.',
        };
      }
      if (mode === 'none') {
        return {
          ...base,
          role: 'stale',
          title: 'Sent cross-site (None)',
          detail: 'Sent in third-party contexts (iframes, cross-site fetches); requires Secure. Add Partitioned (CHIPS) because browsers systematically block unpartitioned third-party cookies.',
        };
      }
      return {
        ...base,
        role: 'stale',
        title: `Invalid SameSite "${value || ''}"`,
        detail: 'SameSite must be Strict, Lax, or None.',
        invalid: true,
      };
    }

    case 'priority': {
      const level = (value || '').toLowerCase();
      if (level === 'low' || level === 'medium' || level === 'high') {
        return {
          ...base,
          role: 'unknown',
          title: `Eviction priority: ${level}`,
          detail: 'Non-standard Chromium hint for which cookies to keep when storage limits are hit.',
        };
      }
      return {
        ...base,
        role: 'unknown',
        title: 'Invalid Priority value',
        detail: 'Chromium Priority accepts Low, Medium, or High.',
        warn: true,
      };
    }

    case 'version':
    case 'comment':
    case 'discard':
    case 'port':
      return {
        ...base,
        role: 'unknown',
        title: `Legacy attribute (${rawName})`,
        detail: 'Obsolete RFC 2965 attribute ignored by modern browsers.',
        warn: true,
      };

    default:
      return {
        ...base,
        role: 'unknown',
        title: `Unknown attribute (${rawName})`,
        detail: 'Not a standard RFC 6265bis Set-Cookie attribute; ignored by browsers.',
        warn: true,
      };
  }
}

/**
 * Run cross-attribute diagnostics on a parsed Set-Cookie token list.
 * Mutates `token.invalid` / `token.warn` and returns structured diagnostics.
 *
 * @param {Array<any>} tokens
 * @param {string} [rawValue]
 * @returns {{ notes: Array<{ severity: 'error' | 'warning', code: string, message: string, tokenIndex?: number }> }}
 */
export function markSetCookieDiagnostics(tokens, rawValue = '') {
  const notes = [];
  if (!tokens || tokens.length === 0) return { notes };

  const pair = tokens.find((t) => t.kind === 'pair');
  const attrs = tokens.filter((t) => t.kind === 'attr');

  const byName = new Map();
  for (const attr of attrs) {
    if (!byName.has(attr.name)) byName.set(attr.name, []);
    byName.get(attr.name).push(attr);
  }

  const hasSecure = byName.has('secure');
  const hasHttpOnly = byName.has('httponly');
  const hasPartitioned = byName.has('partitioned');
  const domainAttrs = byName.get('domain') || [];
  const pathAttrs = byName.get('path') || [];
  const maxAgeAttrs = byName.get('max-age') || [];
  const expiresAttrs = byName.get('expires') || [];
  const sameSiteAttrs = byName.get('samesite') || [];

  const effectiveMaxAge = maxAgeAttrs.findLast((t) => !t.invalid);
  const effectiveExpires = expiresAttrs.findLast((t) => !t.invalid);
  const effectiveSameSite = sameSiteAttrs.findLast((t) => !t.invalid);
  const effectivePath = pathAttrs.findLast((t) => t.value && t.value.startsWith('/'));
  const isDeletion = (effectiveMaxAge && effectiveMaxAge.seconds <= 0) ||
    (!effectiveMaxAge && effectiveExpires && effectiveExpires.seconds <= 0);

  // Duplicate attributes
  for (const [attrName, list] of byName.entries()) {
    if (list.length > 1) {
      for (let i = 0; i < list.length - 1; i++) {
        list[i].warn = true;
      }
      notes.push({
        severity: 'warning',
        code: 'duplicate-attribute',
        message: `Duplicate ${list[0].rawName} attribute; browsers use the last valid occurrence.`,
        tokenIndex: list[0].index,
      });
    }
  }

  // Boolean flags with unexpected values (RFC 6265bis presence behavior)
  for (const flag of ['secure', 'httponly', 'partitioned']) {
    for (const attr of (byName.get(flag) || [])) {
      if (attr.value !== null && attr.value !== '') {
        notes.push({
          severity: 'warning',
          code: 'boolean-flag-value',
          message: `${attr.rawName} is a boolean flag; browsers ignore "=${attr.value}" and still treat the flag as present.`,
          tokenIndex: attr.index,
        });
      }
    }
  }

  // SameSite=None requires Secure
  if (effectiveSameSite && (effectiveSameSite.value || '').toLowerCase() === 'none' && !hasSecure) {
    effectiveSameSite.invalid = true;
    notes.push({
      severity: 'error',
      code: 'samesite-none-requires-secure',
      message: 'SameSite=None requires the Secure attribute or modern browsers will reject the cookie.',
      tokenIndex: effectiveSameSite.index,
    });
  } else if (
    effectiveSameSite &&
    (effectiveSameSite.value || '').toLowerCase() === 'none' &&
    hasSecure &&
    !hasPartitioned &&
    !isDeletion
  ) {
    effectiveSameSite.warn = true;
    notes.push({
      severity: 'warning',
      code: 'samesite-none-unpartitioned',
      message: 'Unpartitioned SameSite=None cookies are systematically blocked for tracking prevention; add Partitioned (CHIPS) for third-party embeds.',
      tokenIndex: effectiveSameSite.index,
    });
  }

  // Partitioned requires Secure
  if (hasPartitioned && !hasSecure) {
    const partToken = byName.get('partitioned')[0];
    partToken.invalid = true;
    notes.push({
      severity: 'error',
      code: 'partitioned-requires-secure',
      message: 'Partitioned (CHIPS) cookies must include the Secure attribute.',
      tokenIndex: partToken.index,
    });
  }

  // __Host-Http- prefix requirements (RFC 6265bis)
  if (pair && pair.prefix === '__Host-Http-') {
    const violations = [];
    if (!hasSecure) violations.push('include Secure');
    if (!hasHttpOnly) violations.push('include HttpOnly');
    if (!effectivePath || effectivePath.value !== '/') violations.push('set Path=/');
    if (domainAttrs.length > 0) {
      violations.push('omit Domain');
      domainAttrs.forEach((t) => { t.invalid = true; });
    }
    if (violations.length > 0) {
      pair.invalid = true;
      notes.push({
        severity: 'error',
        code: 'host-http-prefix-violation',
        message: `__Host-Http- cookies must ${violations.join(', ')}; otherwise browsers reject them.`,
        tokenIndex: pair.index,
      });
    }
  }

  // __Host- prefix requirements
  if (pair && pair.prefix === '__Host-') {
    const violations = [];
    if (!hasSecure) violations.push('include Secure');
    if (!effectivePath || effectivePath.value !== '/') violations.push('set Path=/');
    if (domainAttrs.length > 0) {
      violations.push('omit Domain');
      domainAttrs.forEach((t) => { t.invalid = true; });
    }
    if (violations.length > 0) {
      pair.invalid = true;
      notes.push({
        severity: 'error',
        code: 'host-prefix-violation',
        message: `__Host- cookies must ${violations.join(', ')}; otherwise browsers reject them.`,
        tokenIndex: pair.index,
      });
    }
  }

  // __Http- prefix requirements (RFC 6265bis)
  if (pair && pair.prefix === '__Http-') {
    const violations = [];
    if (!hasSecure) violations.push('include Secure');
    if (!hasHttpOnly) violations.push('include HttpOnly');
    if (violations.length > 0) {
      pair.invalid = true;
      notes.push({
        severity: 'error',
        code: 'http-prefix-violation',
        message: `__Http- cookies must ${violations.join(', ')}; otherwise browsers reject them.`,
        tokenIndex: pair.index,
      });
    }
  }

  // __Secure- prefix requirement
  if (pair && pair.prefix === '__Secure-' && !hasSecure) {
    pair.invalid = true;
    notes.push({
      severity: 'error',
      code: 'secure-prefix-violation',
      message: '__Secure- cookies must include the Secure attribute and be set over HTTPS.',
      tokenIndex: pair.index,
    });
  }

  // Max-Age supersedes Expires
  if (effectiveMaxAge && effectiveExpires) {
    effectiveExpires.warn = true;
    notes.push({
      severity: 'warning',
      code: 'max-age-supersedes-expires',
      message: 'Max-Age takes precedence over Expires in modern browsers; Expires is only a legacy fallback.',
      tokenIndex: effectiveExpires.index,
    });
  }

  // 400-day cap warning
  if (effectiveMaxAge && effectiveMaxAge.seconds > MAX_COOKIE_LIFETIME_SECONDS) {
    notes.push({
      severity: 'warning',
      code: 'lifetime-exceeds-400d',
      message: 'Browsers cap persistent cookie lifetimes at 400 days (34,560,000 seconds) per RFC 6265bis.',
      tokenIndex: effectiveMaxAge.index,
    });
  } else if (!effectiveMaxAge && effectiveExpires && effectiveExpires.seconds > MAX_COOKIE_LIFETIME_SECONDS) {
    notes.push({
      severity: 'warning',
      code: 'lifetime-exceeds-400d',
      message: 'Expires is more than 400 days out; modern browsers clamp it to 400 days.',
      tokenIndex: effectiveExpires.index,
    });
  }

  // Leading dot in Domain
  const dotDomain = domainAttrs.find((t) => t.value && t.value.startsWith('.'));
  if (dotDomain && !dotDomain.invalid) {
    notes.push({
      severity: 'warning',
      code: 'domain-leading-dot',
      message: 'A leading dot in Domain is ignored per RFC 6265; omit it or omit Domain entirely for a host-only cookie.',
      tokenIndex: dotDomain.index,
    });
  }

  // Credential-like cookie missing HttpOnly or Secure (when not deleting)
  if (pair && !pair.invalid && !isDeletion && CREDENTIAL_NAME_RE.test(pair.name)) {
    const missing = [];
    if (!hasSecure) missing.push('Secure');
    if (!hasHttpOnly) missing.push('HttpOnly');
    if (missing.length > 0) {
      pair.warn = true;
      notes.push({
        severity: 'warning',
        code: 'credential-missing-flags',
        message: `"${pair.name}" looks like a session or auth cookie but is missing ${missing.join(' and ')}.`,
        tokenIndex: pair.index,
      });
    }
  }

  // Size limit check
  if (rawValue && new TextEncoder().encode(rawValue).length > MAX_COOKIE_BYTES) {
    if (pair) pair.invalid = true;
    notes.push({
      severity: 'error',
      code: 'cookie-too-large',
      message: 'Cookie exceeds the 4,096-byte browser limit and may be truncated or rejected.',
      tokenIndex: pair ? pair.index : 0,
    });
  }

  return { notes };
}

/**
 * Synthesize a plain-English summary, use-case, and primary note for a Set-Cookie header.
 *
 * @param {Array<any>} tokens
 * @param {{ notes?: Array<any> }} [diag]
 * @returns {{ summary: string, bestFor: string | null, note: string | null, fact: string | null }}
 */
export function synthesizeSetCookie(tokens, diag = { notes: [] }) {
  if (!tokens || tokens.length === 0) {
    return {
      summary: 'Enter or paste a Set-Cookie header above to inspect its scope, lifetime, and security flags.',
      bestFor: null,
      note: null,
      fact: null,
    };
  }

  const pair = tokens.find((t) => t.kind === 'pair');
  const attrs = tokens.filter((t) => t.kind === 'attr');
  const findLastValid = (name) => attrs.findLast((t) => t.name === name && !t.invalid);

  const hasSecure = attrs.some((t) => t.name === 'secure');
  const hasHttpOnly = attrs.some((t) => t.name === 'httponly');
  const hasPartitioned = attrs.some((t) => t.name === 'partitioned');
  const maxAge = findLastValid('max-age');
  const expires = findLastValid('expires');
  const sameSite = findLastValid('samesite');
  const domain = findLastValid('domain');
  const path = findLastValid('path');

  const errorNote = (diag.notes || []).find((n) => n.severity === 'error');
  const warnNote = (diag.notes || []).find((n) => n.severity === 'warning');
  const primaryNoteObj = errorNote || warnNote || null;
  const primaryNote = primaryNoteObj ? primaryNoteObj.message : null;
  const noteSource = primaryNoteObj && primaryNoteObj.code === 'samesite-none-unpartitioned'
    ? CITATIONS.mwgCookies
    : null;

  if (!pair || pair.invalid) {
    return {
      summary: errorNote
        ? `Invalid Set-Cookie header: ${errorNote.message}`
        : 'Malformed Set-Cookie header; browsers will ignore or reject it.',
      bestFor: null,
      note: primaryNote,
      fact: null,
    };
  }

  const rejectionError = (diag.notes || []).find(
    (n) => n.severity === 'error' && (n.code === 'samesite-none-requires-secure' || n.code === 'partitioned-requires-secure')
  );
  if (rejectionError) {
    return {
      summary: `Rejected by modern browsers: ${rejectionError.message}`,
      bestFor: null,
      note: primaryNote,
      fact: null,
    };
  }

  const isDeletion = (maxAge && maxAge.seconds <= 0) || (!maxAge && expires && expires.seconds <= 0);
  if (isDeletion) {
    const scopeText = domain && domain.value
      ? `on ${domain.value.replace(/^\./, '')} and subdomains`
      : 'on the current host';
    const pathText = path && path.value ? ` (path ${path.value})` : '';
    return {
      summary: `Deletes the "${pair.name}" cookie immediately ${scopeText}${pathText}.`,
      bestFor: 'Signing users out or revoking stale cookies (Path and Domain must match the original cookie).',
      note: primaryNote,
      fact: null,
    };
  }

  const parts = [];
  const transport = hasSecure ? 'over HTTPS only' : 'over HTTP and HTTPS';
  const scope = domain && domain.value
    ? `for ${domain.value.replace(/^\./, '')} and its subdomains`
    : 'for the current host only';

  let lifetime = 'for this browser session';
  if (maxAge && maxAge.seconds > 0) {
    lifetime = maxAge.isOverflow
      ? 'for up to 400 days (clamped from an extreme Max-Age)'
      : maxAge.seconds > MAX_COOKIE_LIFETIME_SECONDS
        ? `for up to 400 days (clamped from ${formatDuration(maxAge.seconds)})`
        : `for ${formatDuration(maxAge.seconds)}`;
  } else if (expires && expires.seconds > 0) {
    lifetime = `until ${formatUtcDate(new Date(expires.expiresAt))}`;
  }

  parts.push(`Sets "${pair.name}" ${scope} ${lifetime}, sent ${transport}`);

  const sameSiteVal = sameSite ? (sameSite.value || '').toLowerCase() : 'lax';
  const sameSiteDesc = sameSiteVal === 'strict'
    ? 'same-site requests only'
    : sameSiteVal === 'none'
      ? (hasPartitioned ? 'cross-site contexts (partitioned per top-level site)' : 'all cross-site requests')
      : (sameSite ? 'same-site requests and incoming links' : 'same-site requests and incoming links (Lax by default in most browsers; set SameSite=Lax explicitly)');

  const jsDesc = hasHttpOnly ? 'hidden from JavaScript' : 'readable by JavaScript';
  parts.push(`${jsDesc}, allowed on ${sameSiteDesc}.`);

  let bestFor = null;
  let bestForSource = null;
  if ((pair.prefix === '__Host-' || pair.prefix === '__Host-Http-') && hasSecure && hasHttpOnly && !errorNote) {
    bestFor = 'High-security session or auth cookies locked to a single HTTPS host (not shared with subdomains).';
    bestForSource = CITATIONS.mwgCookies;
  } else if (sameSiteVal === 'none' && hasPartitioned && hasSecure && !errorNote) {
    bestFor = 'Third-party widgets, embeds, or chat frames that need isolated state without cross-site tracking.';
    bestForSource = CITATIONS.mwgCookies;
  } else if (hasSecure && hasHttpOnly && sameSiteVal !== 'none') {
    bestFor = 'First-party authentication and session state protected against XSS and most CSRF attacks.';
    if (sameSite) bestForSource = CITATIONS.mwgCookies;
  } else if (!hasHttpOnly && !CREDENTIAL_NAME_RE.test(pair.name)) {
    bestFor = 'Non-sensitive client preferences (theme, locale) that JavaScript needs to read.';
  }

  return {
    summary: parts.join('; '),
    bestFor,
    bestForSource,
    note: primaryNote,
    noteSource,
    fact: null,
  };
}

/**
 * Build structured rows for the Cookie Access & Delivery Matrix.
 *
 * @param {Array<any>} tokens
 * @returns {Array<{ label: string, value: string, tone: 'good' | 'neutral' | 'warn' | 'error', role: string | null, tokenIndex: number | null, indices: number[] }>}
 */
export function buildCookieMatrix(tokens) {
  if (!tokens || tokens.length === 0) return [];
  const pair = tokens.find((t) => t.kind === 'pair');
  if (!pair) return [];

  const attrs = tokens.filter((t) => t.kind === 'attr');
  const findLast = (name) => attrs.findLast((t) => t.name === name);
  const findLastValid = (name) => attrs.findLast((t) => t.name === name && !t.invalid);
  const collectIndices = (...toks) => {
    const out = [];
    for (const t of toks) {
      if (t && t.index !== null && t.index !== undefined && !out.includes(t.index)) {
        out.push(t.index);
      }
    }
    return out;
  };

  const secure = findLast('secure');
  const httpOnly = findLast('httponly');
  const domain = findLastValid('domain');
  const path = findLastValid('path');
  const maxAge = findLastValid('max-age');
  const expires = findLastValid('expires');
  const sameSite = findLast('samesite');
  const partitioned = findLast('partitioned');

  const isDeletion = (maxAge && maxAge.seconds <= 0) || (!maxAge && expires && expires.seconds <= 0);
  const rawSameSiteMode = sameSite ? (sameSite.value || '').toLowerCase() : null;
  const sameSiteMode = sameSite && !sameSite.invalid ? rawSameSiteMode : null;

  let persistenceValue = 'Session (cleared on close)';
  let persistenceTone = 'neutral';
  let persistenceRole = null;
  let persistenceIdx = null;
  let persistenceToken = null;
  if (isDeletion) {
    const deletionToken = (maxAge && maxAge.seconds <= 0) ? maxAge : expires;
    persistenceValue = 'Deleted immediately';
    persistenceTone = 'neutral';
    persistenceRole = deletionToken ? deletionToken.role : null;
    persistenceIdx = deletionToken ? deletionToken.index : null;
    persistenceToken = deletionToken || null;
  } else if (maxAge && maxAge.seconds > 0) {
    const capped = maxAge.seconds > MAX_COOKIE_LIFETIME_SECONDS;
    persistenceValue = maxAge.isOverflow
      ? '400 days max (clamped)'
      : capped
        ? `400 days max (requested ${formatDuration(maxAge.seconds)})`
        : formatDuration(maxAge.seconds);
    persistenceTone = capped ? 'warn' : 'neutral';
    persistenceRole = maxAge.role;
    persistenceIdx = maxAge.index;
    persistenceToken = maxAge;
  } else if (expires && expires.seconds > 0) {
    persistenceValue = formatDuration(expires.seconds);
    persistenceTone = expires.seconds > MAX_COOKIE_LIFETIME_SECONDS ? 'warn' : 'neutral';
    persistenceRole = expires.role;
    persistenceIdx = expires.index;
    persistenceToken = expires;
  }

  const hostValue = domain && domain.value
    ? `${domain.value.replace(/^\./, '')} + subdomains`
    : 'Exact host only';
  const validPath = path && path.value && path.value.startsWith('/') ? path.value : null;
  const pathSuffix = validPath && validPath !== '/' ? ` (${validPath})` : '';
  const hostPrefixPair = (pair.prefix === '__Host-' || pair.prefix === '__Host-Http-') ? pair : null;
  const scopeToken = domain || path || (pair.role === 'scope' ? pair : null);
  const scopeIndices = collectIndices(scopeToken, domain, path, hostPrefixPair);

  let crossSiteValue = 'Incoming links only (unspecified; set SameSite=Lax explicitly)';
  let crossSiteTone = 'neutral';
  if (sameSite && sameSite.invalid) {
    crossSiteValue = rawSameSiteMode === 'none' ? 'Rejected (SameSite=None needs Secure)' : 'Invalid SameSite value';
    crossSiteTone = 'error';
  } else if (sameSiteMode === 'strict') {
    crossSiteValue = 'Blocked (SameSite=Strict)';
    crossSiteTone = 'good';
  } else if (sameSiteMode === 'lax') {
    crossSiteValue = 'Incoming links only (SameSite=Lax)';
    crossSiteTone = 'good';
  } else if (sameSiteMode === 'none') {
    crossSiteValue = partitioned
      ? 'Cross-site, partitioned per site (CHIPS)'
      : 'All cross-site requests (SameSite=None)';
    crossSiteTone = partitioned ? 'good' : 'warn';
  }
  const crossSiteToken = sameSite || partitioned || null;
  const crossSiteIndices = collectIndices(sameSite, partitioned);

  return [
    {
      label: 'Transport',
      value: secure ? 'HTTPS only' : 'HTTP and HTTPS (cleartext allowed)',
      tone: secure ? 'good' : 'warn',
      role: secure ? secure.role : null,
      tokenIndex: secure ? secure.index : null,
      indices: collectIndices(secure),
    },
    {
      label: 'Scope',
      value: `${hostValue}${pathSuffix}`,
      tone: domain ? 'neutral' : 'good',
      role: scopeToken ? scopeToken.role : null,
      tokenIndex: scopeToken ? scopeToken.index : null,
      indices: scopeIndices,
    },
    {
      label: 'JavaScript',
      value: httpOnly ? 'Blocked from document.cookie' : 'Readable via document.cookie',
      tone: httpOnly ? 'good' : (CREDENTIAL_NAME_RE.test(pair.name) ? 'warn' : 'neutral'),
      role: httpOnly ? httpOnly.role : null,
      tokenIndex: httpOnly ? httpOnly.index : null,
      indices: collectIndices(httpOnly),
    },
    {
      label: 'Cross-site',
      value: crossSiteValue,
      tone: crossSiteTone,
      role: crossSiteToken ? crossSiteToken.role : null,
      tokenIndex: crossSiteToken ? crossSiteToken.index : null,
      indices: crossSiteIndices,
    },
    {
      label: 'Persistence',
      value: persistenceValue,
      tone: persistenceTone,
      role: persistenceRole,
      tokenIndex: persistenceIdx,
      indices: collectIndices(persistenceToken),
    },
  ];
}

/**
 * Capo-compatible validator for NormalizedHeaders (`Record<string, string[]>`).
 * Matches `@rviscomi/capo.js` `HeaderValidation` shape for direct upstreaming.
 *
 * @param {Record<string, string[]>} normalizedHeaders
 * @param {{ now?: number }} [options]
 * @returns {Array<{ ruleId: string, header: string, value: string, warnings: string[], payload: any }>}
 */
export function validateSetCookieHeaders(normalizedHeaders, options = {}) {
  const values = (normalizedHeaders && normalizedHeaders['set-cookie']) || [];
  const validations = [];

  for (const rawValue of values) {
    const parsed = parseSetCookieHeader(rawValue, options);
    const diag = markSetCookieDiagnostics(parsed.tokens, rawValue);
    if (diag.notes.length > 0) {
      validations.push({
        ruleId: 'http-set-cookie',
        header: 'Set-Cookie',
        value: rawValue,
        warnings: diag.notes.map((n) => n.message),
        payload: {
          diagnostics: diag.notes,
          tokens: parsed.tokens,
        },
      });
    }
  }

  return validations;
}

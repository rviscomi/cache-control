/**
 * Privacy-first redaction helpers for Set-Cookie and sensitive HTTP headers.
 * Prevents accidental sharing of live session tokens, JWTs, or Authorization secrets.
 *
 * @module lib/redact
 */

const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'x-auth-token',
  'x-session-id',
  'x-access-token',
  'x-csrf-token',
  'x-xsrf-token',
  'private-token',
]);

const SENSITIVE_COOKIE_NAME_RE = /(?:^|[-_])(?:session|sess|sid|token|tok|auth|jwt|csrf|xsrf|key|secret|bearer|oauth|sso|ticket)(?:$|[-_])/i;
const AUTH_SCHEME_VALUE_RE = /^(?:bearer|basic|token|digest)\s+\S{6,}/i;
const JWT_RE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
const SAFE_LITERAL_RE = /^(?:true|false|yes|no|on|off|dark|light|en|en-US|fr|de|es|ja|zh|accepted|declined|essential|0|1|2|3|4|5|6|7|8|9|abc123|a1b2c3d4|9f8e7d|<redacted>)$/i;

function unquote(value) {
  return value.startsWith('"') && value.endsWith('"') && value.length >= 2
    ? value.slice(1, -1)
    : value;
}

function findUnquotedSemicolon(str, fromIndex = 0) {
  let inQuotes = false;
  for (let i = fromIndex; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '\\' && inQuotes) {
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === ';' && !inQuotes) {
      return i;
    }
  }
  return -1;
}

function splitUnquotedSemicolons(str) {
  const parts = [];
  let start = 0;
  while (start <= str.length) {
    const idx = findUnquotedSemicolon(str, start);
    if (idx === -1) {
      parts.push(str.slice(start));
      break;
    }
    parts.push(str.slice(start, idx));
    start = idx + 1;
  }
  return parts;
}

/**
 * Heuristic check for whether a cookie or token value looks like a real secret/session token.
 * @param {string} value
 * @param {string} [cookieName]
 * @returns {boolean}
 */
export function looksLikeSecret(value, cookieName = '') {
  const raw = String(value || '').trim();
  const v = unquote(raw).trim();
  if (!v || v.length < 10) return false;
  if (SAFE_LITERAL_RE.test(v)) return false;
  if (JWT_RE.test(v)) return true;
  if (AUTH_SCHEME_VALUE_RE.test(v)) return true;

  // Handle quoted values containing whitespace (e.g. "Bearer ..." or "prefix <token>")
  if (/\s/.test(v)) {
    return v.split(/\s+/).some((part) => part.length >= 10 && looksLikeSecret(part, cookieName));
  }

  // Numeric-only 10+ digit session IDs
  if (/^\d{10,}$/.test(v)) return true;
  // Hex (with optional hyphens) 12+ chars (e.g. short tokens, MD5/SHA prefixes, UUIDs)
  if (/^[0-9a-f-]{12,}$/i.test(v)) return true;
  // Long opaque non-whitespace token
  if (v.length >= 24) return true;

  const hasLower = /[a-z]/.test(v);
  const hasUpper = /[A-Z]/.test(v);
  const hasDigit = /\d/.test(v);
  const hasSymbol = /[^A-Za-z0-9]/.test(v);
  const classes = Number(hasLower) + Number(hasUpper) + Number(hasDigit) + Number(hasSymbol);

  // Mixed alphanumeric (10+ chars) catches compact random session IDs like Ab1Cd2Ef3Gh
  if (hasDigit && (hasLower || hasUpper)) return true;
  // 16+ chars with 2+ classes catches base64/symbol tokens like abcd_efgh-ijkl!mno
  if (v.length >= 16 && classes >= 2) return true;
  // 16+ chars lowercase-only values when the cookie name itself indicates a secret/session
  if (cookieName && SENSITIVE_COOKIE_NAME_RE.test(cookieName) && v.length >= 16) return true;

  return false;
}

/**
 * Redact the cookie value in a Set-Cookie header if it looks like a secret.
 * Preserves cookie name and all attributes intact.
 *
 * @param {string} rawSetCookie
 * @returns {{ value: string, redacted: boolean }}
 */
export function redactSetCookieHeader(rawSetCookie) {
  const str = String(rawSetCookie || '');
  const leadingMatch = str.match(/^[\s;]*/);
  const leading = leadingMatch ? leadingMatch[0] : '';
  const body = str.slice(leading.length);

  const semiIdx = findUnquotedSemicolon(body);
  const firstPart = semiIdx === -1 ? body : body.slice(0, semiIdx);
  const rest = semiIdx === -1 ? '' : body.slice(semiIdx);

  const eqIdx = firstPart.indexOf('=');
  if (eqIdx === -1) return { value: str, redacted: false };

  const namePart = firstPart.slice(0, eqIdx);
  const valPart = firstPart.slice(eqIdx + 1).trim();
  const unquoted = unquote(valPart);

  if (!looksLikeSecret(unquoted, namePart.trim())) {
    return { value: str, redacted: false };
  }

  return {
    value: `${leading}${namePart}=<redacted>${rest}`,
    redacted: true,
  };
}

/**
 * Redact sensitive values in a Cookie request header (`a=secret; b=1`).
 * @param {string} rawCookie
 * @returns {{ value: string, redacted: boolean }}
 */
export function redactCookieRequestHeader(rawCookie) {
  let redacted = false;
  const parts = splitUnquotedSemicolons(String(rawCookie || '')).map((part) => {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) return part;
    const name = part.slice(0, eqIdx);
    const val = part.slice(eqIdx + 1).trim();
    if (looksLikeSecret(unquote(val), name.trim())) {
      redacted = true;
      return `${name}=<redacted>`;
    }
    return part;
  });
  return { value: parts.join(';'), redacted };
}

/**
 * Redact a single header value based on its header name.
 * @param {string} headerName
 * @param {string} rawValue
 * @returns {{ value: string, redacted: boolean }}
 */
export function redactHeaderValue(headerName, rawValue) {
  const lower = String(headerName || '').toLowerCase();
  const str = String(rawValue || '');
  if (lower === 'set-cookie') {
    return redactSetCookieHeader(str);
  }
  if (lower === 'cookie') {
    return redactCookieRequestHeader(str);
  }
  if (SENSITIVE_HEADER_NAMES.has(lower) && str.trim()) {
    const scheme = str.trim().match(/^([A-Za-z]+)\s+/);
    return {
      value: scheme ? `${scheme[1]} <redacted>` : '<redacted>',
      redacted: true,
    };
  }
  return { value: str, redacted: false };
}

/**
 * Redact sensitive values across a list of parsed header entries.
 *
 * @param {Array<{ name: string, canonicalName: string, value: string }>} entries
 * @returns {{ entries: Array<{ name: string, canonicalName: string, value: string }>, redactedCount: number }}
 */
export function redactHeaderEntries(entries) {
  let redactedCount = 0;
  const safeEntries = entries.map((entry) => {
    const res = redactHeaderValue(entry.name, entry.value);
    if (res.redacted) {
      redactedCount += 1;
      return { ...entry, value: res.value };
    }
    return entry;
  });
  return { entries: safeEntries, redactedCount };
}

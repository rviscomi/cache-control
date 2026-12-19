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
]);

const JWT_RE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
const SAFE_LITERAL_RE = /^(?:true|false|yes|no|on|off|dark|light|en|en-US|fr|de|es|ja|zh|0|1|2|3|4|5|6|7|8|9|abc123|a1b2c3d4|9f8e7d|<redacted>)$/i;

/**
 * Heuristic check for whether a cookie or token value looks like a real secret/session token.
 * @param {string} value
 * @returns {boolean}
 */
export function looksLikeSecret(value) {
  const v = String(value || '').trim();
  if (!v || v.length < 12) return false;
  if (SAFE_LITERAL_RE.test(v)) return false;
  if (JWT_RE.test(v)) return true;

  // High character diversity or long opaque token (hex, base64, UUID, signed cookies)
  const hasLower = /[a-z]/.test(v);
  const hasUpper = /[A-Z]/.test(v);
  const hasDigit = /\d/.test(v);
  const classes = Number(hasLower) + Number(hasUpper) + Number(hasDigit);

  if (v.length >= 24 && !/\s/.test(v)) return true;
  if (v.length >= 16 && classes >= 2 && !/\s/.test(v)) return true;
  if (/^[0-9a-f-]{16,}$/i.test(v)) return true;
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
  const semiIdx = str.indexOf(';');
  const firstPart = semiIdx === -1 ? str : str.slice(0, semiIdx);
  const rest = semiIdx === -1 ? '' : str.slice(semiIdx);

  const eqIdx = firstPart.indexOf('=');
  if (eqIdx === -1) return { value: str, redacted: false };

  const namePart = firstPart.slice(0, eqIdx);
  const valPart = firstPart.slice(eqIdx + 1).trim();
  const unquoted = valPart.startsWith('"') && valPart.endsWith('"') && valPart.length >= 2
    ? valPart.slice(1, -1)
    : valPart;

  if (!looksLikeSecret(unquoted)) {
    return { value: str, redacted: false };
  }

  return {
    value: `${namePart}=<redacted>${rest}`,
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
  const parts = String(rawCookie || '').split(';').map((part) => {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) return part;
    const name = part.slice(0, eqIdx);
    const val = part.slice(eqIdx + 1).trim();
    if (looksLikeSecret(val)) {
      redacted = true;
      return `${name}=<redacted>`;
    }
    return part;
  });
  return { value: parts.join(';'), redacted };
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
    const lower = entry.name.toLowerCase();
    if (lower === 'set-cookie') {
      const res = redactSetCookieHeader(entry.value);
      if (res.redacted) redactedCount += 1;
      return { ...entry, value: res.value };
    }
    if (lower === 'cookie') {
      const res = redactCookieRequestHeader(entry.value);
      if (res.redacted) redactedCount += 1;
      return { ...entry, value: res.value };
    }
    if (SENSITIVE_HEADER_NAMES.has(lower) && entry.value.trim()) {
      redactedCount += 1;
      const scheme = entry.value.match(/^([A-Za-z]+)\s+/);
      return {
        ...entry,
        value: scheme ? `${scheme[1]} <redacted>` : '<redacted>',
      };
    }
    return entry;
  });
  return { entries: safeEntries, redactedCount };
}

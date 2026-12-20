/**
 * Privacy-first redaction helpers for Set-Cookie and sensitive HTTP headers.
 * Prevents accidental sharing of live session tokens, JWTs, or Authorization secrets.
 *
 * @module lib/redact
 */

const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'x-forwarded-authorization',
  'www-authenticate',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'ocp-apim-subscription-key',
  'x-auth-token',
  'x-session-id',
  'x-access-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-gitlab-token',
  'x-amz-security-token',
  'x-slack-signature',
  'x-hub-signature',
  'x-hub-signature-256',
  'sec-websocket-key',
  'private-token',
]);

const SAFE_HEADER_NAMES = new Set([
  'access-control-allow-credentials',
  'access-control-allow-headers',
  'access-control-allow-methods',
  'access-control-allow-origin',
  'access-control-expose-headers',
  'access-control-max-age',
  'access-control-request-headers',
  'access-control-request-method',
  'vary',
  'cache-control',
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'surrogate-control',
  'content-security-policy',
  'content-security-policy-report-only',
  'strict-transport-security',
  'x-frame-options',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
  'document-policy',
  'document-policy-report-only',
  'cross-origin-opener-policy',
  'cross-origin-opener-policy-report-only',
  'cross-origin-embedder-policy',
  'cross-origin-embedder-policy-report-only',
  'cross-origin-resource-policy',
  'document-isolation-policy',
  'clear-site-data',
  'reporting-endpoints',
  'timing-allow-origin',
]);

const URL_BEARING_HEADERS = new Set([
  'location',
  'referer',
  'link',
  'refresh',
  'content-location',
]);

const SENSITIVE_HEADER_NAME_RE = /(?:auth|token|secret|api[-_]?key|signature|credential|session)/i;
const SENSITIVE_COOKIE_NAME_RE = /(?:^__host-|^__secure-|^__http-|(?:^|[-_.])(?:session|sess|sessionid|jsessionid|phpsessid|sid|token|tok|auth|authtoken|accesstoken|refreshtoken|idtoken|apikey|jwt|csrf|csrftoken|xsrf|xsrftoken|key|secret|bearer|oauth|sso|ticket)(?:$|[-_.]))/i;
const AUTH_SCHEME_VALUE_RE = /^(?:bearer|basic|token|digest)\s+\S{6,}/i;
const JWT_RE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
const INLINE_BEARER_RE = /\b(Bearer)\s+([A-Za-z0-9._~+/=-]{6,})/gi;
const INLINE_BASIC_RE = /\b(Basic)\s+([A-Za-z0-9+/=]{6,})/gi;
const INLINE_JWT_RE = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
const SENSITIVE_QUERY_PARAM_RE = /([?&])(token|access_token|id_token|refresh_token|code|api_key|apikey|key|secret|sig|signature|x-amz-signature|x-amz-security-token|x-amz-credential|auth|password|pwd|session|sid)=(<redacted>|[^&#;\s>,"']+)/gi;
const TRIVIAL_LITERAL_RE = /^(?:true|false|none|null|<redacted>)$/i;
const SAFE_LITERAL_RE = /^(?:true|false|yes|no|on|off|dark|light|en|en-US|fr|de|es|ja|zh|accepted|declined|essential|0|1|2|3|4|5|6|7|8|9|abc123|a1b2c3d4|9f8e7d|<redacted>)$/i;

function unquote(value) {
  return value.startsWith('"') && value.endsWith('"') && value.length >= 2
    ? value.slice(1, -1)
    : value;
}

function isSensitiveHeaderName(lower) {
  if (SENSITIVE_HEADER_NAMES.has(lower)) return true;
  if (SAFE_HEADER_NAMES.has(lower)) return false;
  return SENSITIVE_HEADER_NAME_RE.test(lower);
}

function redactUrlQuerySecrets(str) {
  let redacted = false;
  const out = str.replace(SENSITIVE_QUERY_PARAM_RE, (match, sep, param, val) => {
    if (val.toLowerCase() === '<redacted>') return match;
    redacted = true;
    return `${sep}${param}=<redacted>`;
  });
  return { value: out, redacted };
}

function redactInlineSecrets(str) {
  let redacted = false;
  let out = str.replace(INLINE_BEARER_RE, (_, scheme) => {
    redacted = true;
    return `${scheme} <redacted>`;
  });
  out = out.replace(INLINE_BASIC_RE, (_, scheme) => {
    redacted = true;
    return `${scheme} <redacted>`;
  });
  out = out.replace(INLINE_JWT_RE, () => {
    redacted = true;
    return '<redacted>';
  });
  return { value: out, redacted };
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
  if (!v) return false;
  if (TRIVIAL_LITERAL_RE.test(v)) return false;

  // When a cookie name itself indicates a session, token, or secret,
  // redact any non-empty value with length >= 4 unless it is a trivial literal.
  if (cookieName && SENSITIVE_COOKIE_NAME_RE.test(String(cookieName).trim()) && v.length >= 4) {
    return true;
  }

  if (v.length < 10) return false;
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

  const semiIdx = body.indexOf(';');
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
  const parts = String(rawCookie || '').split(';').map((part) => {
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
  if (isSensitiveHeaderName(lower) && str.trim()) {
    const scheme = str.trim().match(/^([A-Za-z]+)\s+/);
    return {
      value: scheme ? `${scheme[1]} <redacted>` : '<redacted>',
      redacted: true,
    };
  }
  let out = str;
  let redacted = false;
  if (URL_BEARING_HEADERS.has(lower)) {
    const urlRes = redactUrlQuerySecrets(out);
    if (urlRes.redacted) {
      out = urlRes.value;
      redacted = true;
    }
  }
  const inlineRes = redactInlineSecrets(out);
  if (inlineRes.redacted) {
    out = inlineRes.value;
    redacted = true;
  }
  return { value: out, redacted };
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

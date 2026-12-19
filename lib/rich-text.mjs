/**
 * Tokenizes inline directive/attribute references in synthesis notes and facts
 * so they can be rendered with the same role color coding as the header plate.
 *
 * @module lib/rich-text
 */

const CACHE_CONTROL_RE =
  /\b(stale-while-revalidate|stale-if-error|must-revalidate|proxy-revalidate|must-understand|no-transform|no-store|no-cache|s-maxage|immutable|max-age|private|public)(?:=(\d+))?\b/g;

const SET_COOKIE_RE =
  /(?<![A-Za-z0-9_-])(__Host-|__Secure-|SameSite(?:=(?:Strict|Lax|None))?|Max-Age(?:=\d+)?|Expires|Domain|Path(?:=\/[^\s;,)]*)?|HttpOnly|Secure|Partitioned)(?![A-Za-z0-9_-])/gi;

const HSTS_RE =
  /(?<![A-Za-z0-9_-])(max-age(?:\s*>=\s*\d+|=\d+)?|includeSubDomains|preload)(?![A-Za-z0-9_-])/gi;

const CSP_RE =
  /('(?:unsafe-inline|unsafe-eval|wasm-unsafe-eval|unsafe-hashes|unsafe-allow-redirects|strict-dynamic|report-sample|script|self|none|nonce-[^']*|sha(?:256|384|512)-[^']*)')|(?<![A-Za-z0-9_-])(require-trusted-types-for|trusted-types|script-src-elem|script-src-attr|script-src|style-src-elem|style-src-attr|style-src|default-src|object-src|base-uri|frame-ancestors|form-action|img-src|font-src|connect-src|media-src|frame-src|child-src|worker-src|manifest-src|upgrade-insecure-requests|block-all-mixed-content|report-uri|report-to)(?![A-Za-z0-9_-])/g;

const CC_FALLBACK_ROLES = Object.freeze({
  public: 'scope',
  private: 'scope',
  'no-transform': 'scope',
  'max-age': 'freshness',
  's-maxage': 'freshness',
  immutable: 'freshness',
  'stale-while-revalidate': 'stale',
  'stale-if-error': 'stale',
  'no-cache': 'revalidate',
  'must-revalidate': 'revalidate',
  'proxy-revalidate': 'revalidate',
  'must-understand': 'revalidate',
  'no-store': 'restrict',
});

const SET_COOKIE_FALLBACK_ROLES = Object.freeze({
  '__host-': 'scope',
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

const HSTS_FALLBACK_ROLES = Object.freeze({
  'max-age': 'freshness',
  includesubdomains: 'scope',
  preload: 'revalidate',
});

const CSP_DIRECTIVE_FALLBACK_ROLES = Object.freeze({
  'default-src': 'scope',
  'style-src': 'scope',
  'style-src-elem': 'scope',
  'style-src-attr': 'scope',
  'img-src': 'scope',
  'font-src': 'scope',
  'connect-src': 'scope',
  'media-src': 'scope',
  'frame-src': 'scope',
  'child-src': 'scope',
  'worker-src': 'scope',
  'manifest-src': 'scope',
  'script-src': 'revalidate',
  'script-src-elem': 'revalidate',
  'script-src-attr': 'revalidate',
  'object-src': 'revalidate',
  'require-trusted-types-for': 'revalidate',
  'trusted-types': 'revalidate',
  'frame-ancestors': 'freshness',
  'base-uri': 'freshness',
  'form-action': 'freshness',
  'upgrade-insecure-requests': 'freshness',
  'block-all-mixed-content': 'freshness',
  'report-uri': 'stale',
  'report-to': 'stale',
});

function findTokenRole(tokens, matcher) {
  if (!Array.isArray(tokens) || tokens.length === 0) return null;
  const match = tokens.find((t) => matcher(t) && t.diagnostic !== 'error')
    || tokens.find(matcher);
  return match && match.role ? match.role : null;
}

function getSetCookieInlineRole(rawMatch, tokens) {
  const eqIdx = rawMatch.indexOf('=');
  const name = (eqIdx === -1 ? rawMatch : rawMatch.slice(0, eqIdx)).toLowerCase();
  const val = eqIdx === -1 ? null : rawMatch.slice(eqIdx + 1);
  if (name === 'max-age' && val === '0') return 'restrict';
  const tokenRole = findTokenRole(tokens, (t) => (t.name || '').toLowerCase() === name);
  if (tokenRole) return tokenRole;
  return SET_COOKIE_FALLBACK_ROLES[name] || 'unknown';
}

function getHstsInlineRole(rawMatch, tokens) {
  const lower = rawMatch.toLowerCase();
  const eqIdx = lower.indexOf('=');
  const geIdx = lower.indexOf('>=');
  const splitIdx = eqIdx !== -1 ? (geIdx !== -1 ? Math.min(eqIdx, geIdx) : eqIdx) : geIdx;
  const name = (splitIdx === -1 ? lower : lower.slice(0, splitIdx)).trim();
  const val = splitIdx === -1 ? null : lower.slice(splitIdx + (splitIdx === geIdx ? 2 : 1)).trim();
  if (name === 'max-age' && val === '0') return 'restrict';
  const tokenRole = findTokenRole(tokens, (t) => (t.directive || t.name || '').toLowerCase() === name);
  if (tokenRole) return tokenRole;
  return HSTS_FALLBACK_ROLES[name] || 'unknown';
}

function getCspInlineRole(keyword, directive, tokens) {
  if (keyword) {
    if (
      keyword === "'unsafe-inline'" ||
      keyword === "'unsafe-eval'" ||
      keyword === "'wasm-unsafe-eval'" ||
      keyword === "'unsafe-hashes'" ||
      keyword === "'unsafe-allow-redirects'"
    ) {
      return 'restrict';
    }
    if (
      keyword === "'strict-dynamic'" ||
      keyword === "'script'" ||
      keyword.startsWith("'nonce-") ||
      keyword.startsWith("'sha")
    ) {
      return 'revalidate';
    }
    if (keyword === "'report-sample'") {
      return 'stale';
    }
    return 'scope';
  }
  const tokenRole = findTokenRole(tokens, (t) => (t.directive || t.name || '').toLowerCase() === directive);
  if (tokenRole) return tokenRole;
  return CSP_DIRECTIVE_FALLBACK_ROLES[directive] || 'unknown';
}

function defaultCacheControlRole(name, value, tokens) {
  if ((name === 'max-age' || name === 's-maxage') && value === '0') return 'revalidate';
  const tokenRole = findTokenRole(tokens, (t) => t.name === name);
  if (tokenRole) return tokenRole;
  return CC_FALLBACK_ROLES[name] || 'unknown';
}

/**
 * Split text into alternating plain-text and directive segments with role annotations.
 *
 * @param {string} text
 * @param {{
 *   family?: string,
 *   tokens?: Array<any>,
 *   resolveCacheControlRole?: (name: string, value: string | undefined, tokens: Array<any>) => string,
 * }} [options]
 * @returns {Array<{ type: 'text', text: string } | { type: 'directive', text: string, role: string }>}
 */
export function tokenizeInlineDirectives(text, { family = 'other', tokens = [], resolveCacheControlRole } = {}) {
  const str = String(text || '');
  if (!str) return [];

  let re;
  let getRole;
  if (family === 'set-cookie') {
    re = SET_COOKIE_RE;
    getRole = (match) => getSetCookieInlineRole(match[0], tokens);
  } else if (family === 'hsts') {
    re = HSTS_RE;
    getRole = (match) => getHstsInlineRole(match[0], tokens);
  } else if (family === 'csp') {
    re = CSP_RE;
    getRole = (match) => getCspInlineRole(match[1], match[2], tokens);
  } else {
    re = CACHE_CONTROL_RE;
    const resolver = resolveCacheControlRole || defaultCacheControlRole;
    getRole = (match) => resolver(match[1], match[2], tokens);
  }

  re.lastIndex = 0;
  const parts = [];
  let lastIdx = 0;
  for (const match of str.matchAll(re)) {
    const idx = match.index;
    if (idx > lastIdx) {
      parts.push({ type: 'text', text: str.slice(lastIdx, idx) });
    }
    parts.push({ type: 'directive', text: match[0], role: getRole(match) });
    lastIdx = idx + match[0].length;
  }
  if (lastIdx < str.length) {
    parts.push({ type: 'text', text: str.slice(lastIdx) });
  }
  return parts;
}

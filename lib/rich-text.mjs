/**
 * Tokenizes inline directive/attribute references in synthesis notes and facts
 * so they can be rendered with the same role color coding as the header plate.
 *
 * @module lib/rich-text
 */

const CACHE_CONTROL_RE =
  /\b(stale-while-revalidate|stale-if-error|must-revalidate|proxy-revalidate|must-understand|no-transform|no-store|no-cache|s-maxage|immutable|max-age|private|public)(?:=(\d+))?\b/g;

const SET_COOKIE_RE =
  /(?<![A-Za-z0-9_-])(__Host-Http-|__Host-|__Http-|__Secure-|SameSite(?:=(?:Strict|Lax|None))?|Max-Age(?:=\d+)?|Expires|Domain|Path(?:=\/[^\s;,)]*)?|HttpOnly|Secure|Partitioned)(?![A-Za-z0-9_-])/gi;

const HSTS_RE =
  /(?<![A-Za-z0-9_-])(max-age(?:\s*>=\s*\d+|=\d+)?|includeSubDomains|preload)(?![A-Za-z0-9_-])/gi;

const CSP_RE =
  /('(?:unsafe-inline|unsafe-eval|wasm-unsafe-eval|unsafe-hashes|unsafe-allow-redirects|strict-dynamic|report-sample|script|self|none|nonce-[^']*|sha(?:256|384|512)-[^']*)')|(?<![A-Za-z0-9_-])(require-trusted-types-for|trusted-types|script-src-elem|script-src-attr|script-src|style-src-elem|style-src-attr|style-src|default-src|object-src|base-uri|frame-ancestors|form-action|img-src|font-src|connect-src|media-src|frame-src|child-src|worker-src|manifest-src|[Ss]andbox|upgrade-insecure-requests|block-all-mixed-content|report-uri|report-to)(?![A-Za-z0-9_-])/g;

const CC_FALLBACK_ROLES = Object.freeze({
  public: 'scope',
  private: 'scope',
  'no-transform': 'restrict',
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
  sandbox: 'freshness',
  'upgrade-insecure-requests': 'freshness',
  'block-all-mixed-content': 'freshness',
  'report-uri': 'stale',
  'report-to': 'stale',
});

const COMPANION_SPECS = Object.freeze({
  'referrer-policy': {
    re: /(?<![A-Za-z0-9_-])(strict-origin-when-cross-origin|no-referrer-when-downgrade|origin-when-cross-origin|strict-origin|no-referrer|same-origin|unsafe-url|origin)(?![A-Za-z0-9_-])/g,
    roles: {
      'no-referrer': 'revalidate',
      'no-referrer-when-downgrade': 'stale',
      origin: 'revalidate',
      'origin-when-cross-origin': 'scope',
      'same-origin': 'revalidate',
      'strict-origin': 'revalidate',
      'strict-origin-when-cross-origin': 'revalidate',
      'unsafe-url': 'restrict',
    },
  },
  'cross-origin-opener-policy': {
    re: /(?<![A-Za-z0-9_-])(same-origin-allow-popups|noopener-allow-popups|same-origin|unsafe-none)(?![A-Za-z0-9_-])/g,
    roles: {
      'same-origin': 'revalidate',
      'same-origin-allow-popups': 'scope',
      'noopener-allow-popups': 'scope',
      'unsafe-none': 'stale',
    },
  },
  'cross-origin-embedder-policy': {
    re: /(?<![A-Za-z0-9_-])(require-corp|credentialless|unsafe-none)(?![A-Za-z0-9_-])/g,
    roles: {
      'require-corp': 'revalidate',
      credentialless: 'revalidate',
      'unsafe-none': 'stale',
    },
  },
  'cross-origin-resource-policy': {
    re: /(?<![A-Za-z0-9_-])(same-origin|same-site|cross-origin)(?![A-Za-z0-9_-])/g,
    roles: {
      'same-origin': 'revalidate',
      'same-site': 'scope',
      'cross-origin': 'stale',
    },
  },
  'document-isolation-policy': {
    re: /(?<![A-Za-z0-9_-])(isolate-and-credentialless|isolate-and-require-corp|same-origin)(?![A-Za-z0-9_-])/g,
    roles: {
      'isolate-and-credentialless': 'revalidate',
      'isolate-and-require-corp': 'revalidate',
      'same-origin': 'revalidate',
    },
  },
  'clear-site-data': {
    re: /"(executionContexts|clientHints|cookies|storage|cache|\*)"/gi,
    roles: {
      '"cache"': 'freshness',
      '"cookies"': 'restrict',
      '"storage"': 'scope',
      '"executioncontexts"': 'stale',
      '"clienthints"': 'scope',
      '"*"': 'restrict',
    },
  },
  'x-frame-options': {
    re: /(?<![A-Za-z0-9_-])(DENY|SAMEORIGIN|ALLOW-FROM|frame-ancestors)(?![A-Za-z0-9_-])/g,
    roles: {
      DENY: 'revalidate',
      SAMEORIGIN: 'revalidate',
      'ALLOW-FROM': 'restrict',
      'frame-ancestors': 'freshness',
    },
  },
  'x-content-type-options': {
    re: /(?<![A-Za-z0-9_-])(nosniff)(?![A-Za-z0-9_-])/g,
    roles: { nosniff: 'revalidate' },
  },
  'access-control-allow-origin': {
    re: /(?<![A-Za-z0-9_-])(null)(?![A-Za-z0-9_-])|"\*"/g,
    roles: { null: 'restrict', '"*"': 'stale' },
  },
  'access-control-allow-headers': {
    re: /"\*"/g,
    roles: { '"*"': 'stale' },
  },
  'access-control-allow-methods': {
    re: /"\*"/g,
    roles: { '"*"': 'stale' },
  },
  'access-control-expose-headers': {
    re: /"\*"/g,
    roles: { '"*"': 'stale' },
  },
  'access-control-allow-credentials': {
    re: /(?<![A-Za-z0-9_-])(true)(?![A-Za-z0-9_-])/g,
    roles: { true: 'revalidate' },
  },
  'reporting-endpoints': {
    re: /"(default)"|(?<![A-Za-z0-9_-])(report-to)(?![A-Za-z0-9_-])/g,
    roles: { '"default"': 'stale', 'report-to': 'stale' },
  },
  vary: {
    re: /(?<![A-Za-z0-9_-])(User-Agent|Cookie|Authorization|no-store|\*)(?![A-Za-z0-9_-])/g,
    roles: {
      '*': 'restrict',
      'no-store': 'restrict',
      'User-Agent': 'stale',
      Cookie: 'stale',
      Authorization: 'stale',
    },
  },
});

const INTERPLAY_DIRECTIVE_ROLES = Object.freeze({
  'no-cache': 'revalidate',
  'must-revalidate': 'revalidate',
  'proxy-revalidate': 'revalidate',
  'must-understand': 'revalidate',
  'max-age': 'freshness',
  's-maxage': 'freshness',
  immutable: 'freshness',
  'stale-while-revalidate': 'stale',
  'stale-if-error': 'stale',
  private: 'scope',
  public: 'scope',
  'no-store': 'restrict',
  'no-transform': 'restrict',
  'frame-ancestors': 'freshness',
  "'none'": 'scope',
  "'self'": 'scope',
  'report-to': 'stale',
  'same-origin': 'revalidate',
  DENY: 'revalidate',
  SAMEORIGIN: 'revalidate',
  null: 'restrict',
  true: 'revalidate',
  '*': 'restrict',
});

const DEFAULT_INTERPLAY_HEADERS = Object.freeze([
  'Cache-Control',
  'Set-Cookie',
  'Reporting-Endpoints',
  'X-Frame-Options',
  'Content-Security-Policy',
  'Strict-Transport-Security',
  'Access-Control-Allow-Origin',
  'Access-Control-Allow-Credentials',
  'Vary',
  'Age',
  'ETag',
  'Last-Modified',
  'Expires',
  'Pragma',
  'COOP',
  'COEP',
  'CSP',
]);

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
  const lowerDir = directive.toLowerCase();
  const tokenRole = findTokenRole(tokens, (t) => (t.directive || t.name || '').toLowerCase() === lowerDir);
  if (tokenRole) return tokenRole;
  return CSP_DIRECTIVE_FALLBACK_ROLES[lowerDir] || 'unknown';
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
 *   headerName?: string,
 *   tokens?: Array<any>,
 *   resolveCacheControlRole?: (name: string, value: string | undefined, tokens: Array<any>) => string,
 * }} [options]
 * @returns {Array<{ type: 'text', text: string } | { type: 'directive', text: string, role: string }>}
 */
export function tokenizeInlineDirectives(text, { family = 'other', headerName = '', tokens = [], resolveCacheControlRole } = {}) {
  const str = String(text || '');
  if (!str) return [];

  const normalizedHeader = String(headerName || '').trim().toLowerCase().replace(/-report-only$/, '');
  const companionSpec = family === 'other' && normalizedHeader ? COMPANION_SPECS[normalizedHeader] : null;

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
  } else if (companionSpec) {
    re = companionSpec.re;
    getRole = (match) => {
      const raw = match[0];
      const role = companionSpec.roles[raw] || companionSpec.roles[raw.toLowerCase()];
      if (role) return role;
      const tokenRole = findTokenRole(tokens, (t) => (t.raw || '').toLowerCase() === raw.toLowerCase());
      return tokenRole || 'unknown';
    };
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

/**
 * Split cross-header interplay messages into plain text, header references, and role-colored directives.
 *
 * @param {string} message
 * @param {Array<string>} [relatedHeaders]
 * @returns {Array<{ type: 'text', text: string } | { type: 'header', text: string } | { type: 'directive', text: string, role: string }>}
 */
export function tokenizeInterplayMessage(message, relatedHeaders = []) {
  const str = String(message || '');
  if (!str) return [];

  const headerSet = new Set([...relatedHeaders, ...DEFAULT_INTERPLAY_HEADERS].filter(Boolean));
  const directiveNames = Object.keys(INTERPLAY_DIRECTIVE_ROLES);
  const candidates = [...new Set([...headerSet, ...directiveNames])]
    .sort((a, b) => b.length - a.length)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  if (candidates.length === 0) {
    return [{ type: 'text', text: str }];
  }

  const re = new RegExp(`(?<![A-Za-z0-9_-])(${candidates.join('|')})(?![A-Za-z0-9_-])`, 'g');
  const parts = [];
  let lastIdx = 0;
  for (const match of str.matchAll(re)) {
    const idx = match.index;
    if (idx > lastIdx) {
      parts.push({ type: 'text', text: str.slice(lastIdx, idx) });
    }
    const token = match[1];
    const role = INTERPLAY_DIRECTIVE_ROLES[token];
    if (role) {
      parts.push({ type: 'directive', text: token, role });
    } else {
      parts.push({ type: 'header', text: token });
    }
    lastIdx = idx + token.length;
  }
  if (lastIdx < str.length) {
    parts.push({ type: 'text', text: str.slice(lastIdx) });
  }
  return parts;
}

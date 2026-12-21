/**
 * Tokenizes inline directive/attribute references in synthesis notes, facts,
 * and cross-header interplay messages using canonical role tables exported
 * directly from each header analyzer module.
 *
 * @module lib/rich-text
 */

import {
  CACHE_CONTROL_DIRECTIVE_ROLES,
  getInlineDirectiveRole,
} from './cache-control.mjs';
import { SET_COOKIE_DIRECTIVE_ROLES } from './set-cookie.mjs';
import { HSTS_DIRECTIVE_ROLES } from './hsts.mjs';
import { CSP_DIRECTIVE_ROLES } from './csp.mjs';
import { COMPANION_DIRECTIVE_ROLES } from './companions.mjs';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sortedPattern(keys, mapKey = escapeRegex) {
  return [...new Set(keys)]
    .sort((a, b) => b.length - a.length)
    .map(mapKey)
    .join('|');
}

const CACHE_CONTROL_RE = new RegExp(
  `\\b(${sortedPattern(Object.keys(CACHE_CONTROL_DIRECTIVE_ROLES))})(?:=(\\d+))?\\b`,
  'g'
);

const SET_COOKIE_RE =
  /(?<![A-Za-z0-9_-])(__Host-Http-|__Host-|__Http-|__Secure-|SameSite(?:=(?:Strict|Lax|None))?|Max-Age(?:=\d+)?|Expires|Domain|Path(?:=\/[^\s;,)]*)?|HttpOnly|Secure|Partitioned)(?![A-Za-z0-9_-])/gi;

const HSTS_RE =
  /(?<![A-Za-z0-9_-])(max-age(?:\s*>=\s*\d+|=\d+)?|includeSubDomains|preload)(?![A-Za-z0-9_-])/gi;

const CSP_KEYWORDS_PATTERN =
  "('(?:unsafe-inline|unsafe-eval|wasm-unsafe-eval|unsafe-hashes|unsafe-allow-redirects|strict-dynamic|report-sample|script|self|none|nonce-[^']*|sha(?:256|384|512)-[^']*)')";

const CSP_DIRECTIVES_PATTERN = sortedPattern(
  Object.keys(CSP_DIRECTIVE_ROLES),
  (name) => (name === 'sandbox' ? '[Ss]andbox' : escapeRegex(name))
);

const CSP_RE = new RegExp(
  `${CSP_KEYWORDS_PATTERN}|(?<![A-Za-z0-9_-])(${CSP_DIRECTIVES_PATTERN})(?![A-Za-z0-9_-])`,
  'g'
);

/**
 * Compile a companion header matcher directly from its canonical role map.
 */
function buildCompanionMatcher(roles, { caseInsensitive = false } = {}) {
  const keys = Object.keys(roles);
  const quoted = keys.filter((k) => k.startsWith('"') && k.endsWith('"'));
  const bare = keys.filter((k) => !(k.startsWith('"') && k.endsWith('"')));

  const branches = [];
  if (quoted.length > 0) {
    branches.push(sortedPattern(quoted));
  }
  if (bare.length > 0) {
    branches.push(`(?<![A-Za-z0-9_-])(${sortedPattern(bare)})(?![A-Za-z0-9_-])`);
  }
  return {
    re: new RegExp(branches.join('|'), caseInsensitive ? 'gi' : 'g'),
    roles,
  };
}

const COMPANION_MATCHERS = Object.freeze(
  Object.fromEntries(
    Object.entries(COMPANION_DIRECTIVE_ROLES).map(([header, roles]) => [
      header,
      buildCompanionMatcher(roles, { caseInsensitive: header === 'clear-site-data' }),
    ])
  )
);

const INTERPLAY_DIRECTIVE_ROLES = Object.freeze({
  ...CACHE_CONTROL_DIRECTIVE_ROLES,
  'frame-ancestors': CSP_DIRECTIVE_ROLES['frame-ancestors'],
  "'none'": 'scope',
  "'self'": 'scope',
  'report-to': CSP_DIRECTIVE_ROLES['report-to'],
  'same-origin': COMPANION_DIRECTIVE_ROLES['cross-origin-opener-policy']['same-origin'],
  'require-corp': COMPANION_DIRECTIVE_ROLES['cross-origin-embedder-policy']['require-corp'],
  credentialless: COMPANION_DIRECTIVE_ROLES['cross-origin-embedder-policy'].credentialless,
  Secure: SET_COOKIE_DIRECTIVE_ROLES.secure,
  DENY: COMPANION_DIRECTIVE_ROLES['x-frame-options'].DENY,
  SAMEORIGIN: COMPANION_DIRECTIVE_ROLES['x-frame-options'].SAMEORIGIN,
  null: COMPANION_DIRECTIVE_ROLES['access-control-allow-origin'].null,
  true: COMPANION_DIRECTIVE_ROLES['access-control-allow-credentials'].true,
  '*': 'restrict',
});

const DEFAULT_INTERPLAY_HEADERS = Object.freeze([
  'Cache-Control',
  'Set-Cookie',
  'Reporting-Endpoints',
  'X-Frame-Options',
  'Content-Security-Policy',
  'Strict-Transport-Security',
  'Cross-Origin-Opener-Policy',
  'Cross-Origin-Embedder-Policy',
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
  return SET_COOKIE_DIRECTIVE_ROLES[name] || 'unknown';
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
  return HSTS_DIRECTIVE_ROLES[name] || 'unknown';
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
  return CSP_DIRECTIVE_ROLES[lowerDir] || 'unknown';
}

/**
 * Split text into alternating plain-text and directive segments with role annotations.
 *
 * @param {string} text
 * @param {{
 *   family?: string,
 *   headerName?: string,
 *   tokens?: Array<any>,
 * }} [options]
 * @returns {Array<{ type: 'text', text: string } | { type: 'directive', text: string, role: string }>}
 */
export function tokenizeInlineDirectives(text, { family = 'other', headerName = '', tokens = [] } = {}) {
  const str = String(text || '');
  if (!str) return [];

  const normalizedHeader = String(headerName || '').trim().toLowerCase().replace(/-report-only$/, '');
  const companionMatcher = family === 'other' && normalizedHeader && Object.hasOwn(COMPANION_MATCHERS, normalizedHeader)
    ? COMPANION_MATCHERS[normalizedHeader]
    : null;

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
  } else if (companionMatcher) {
    re = companionMatcher.re;
    getRole = (match) => {
      const raw = match[0];
      const role = companionMatcher.roles[raw] || companionMatcher.roles[raw.toLowerCase()];
      if (role) return role;
      const tokenRole = findTokenRole(tokens, (t) => (t.raw || '').toLowerCase() === raw.toLowerCase());
      return tokenRole || 'unknown';
    };
  } else {
    re = CACHE_CONTROL_RE;
    getRole = (match) => getInlineDirectiveRole(match[1], match[2], tokens);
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
    .map(escapeRegex);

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
    const role = Object.hasOwn(INTERPLAY_DIRECTIVE_ROLES, token) ? INTERPLAY_DIRECTIVE_ROLES[token] : null;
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

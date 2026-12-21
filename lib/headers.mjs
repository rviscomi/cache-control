/**
 * Unified HTTP Header Registry and Analysis Pipeline.
 * Single source of truth for header family descriptors (aliases, routes, defaults,
 * presets, random banks, role legends, delimiters) and uniform plate analysis
 * shared by the browser UI and Cloudflare Worker (meta + OG card rendering).
 *
 * @module lib/headers
 */

import { canonicalHeaderName } from './http-parser.mjs';
import {
  DEFAULT_HEADER,
  REAL_WORLD_BANK,
  CACHE_CONTROL_ROLES,
  CACHE_CONTROL_PRESETS,
  parseHeader as parseCacheControlHeader,
  markDiagnostics as markCacheControlDiagnostics,
  synthesize as synthesizeCacheControl,
  getUseCase as getCacheControlUseCase,
  getArchiveFact as getCacheControlArchiveFact,
  buildTimelineTracks,
} from './cache-control.mjs';
import {
  DEFAULT_SET_COOKIE,
  SET_COOKIE_ROLES,
  SET_COOKIE_PRESETS,
  SET_COOKIE_BANK,
  parseSetCookieHeader,
  markSetCookieDiagnostics,
  synthesizeSetCookie,
  buildCookieMatrix,
} from './set-cookie.mjs';
import { CSP_ROLES, CSP_BANK, analyzeCspHeader } from './csp.mjs';
import { HSTS_ROLES, HSTS_BANK, analyzeHstsHeader } from './hsts.mjs';
import { GENERIC_ROLES, COMPANION_BANKS, analyzeCompanionHeader } from './companions.mjs';
import { redactHeaderValue } from './redact.mjs';

export const HEADER_ALIASES = Object.freeze({
  csp: 'content-security-policy',
  hsts: 'strict-transport-security',
});

export const PATH_TO_HEADER = Object.freeze({
  '/cache-control': 'cache-control',
  '/set-cookie': 'set-cookie',
  '/cookie': 'set-cookie',
  '/csp': 'content-security-policy',
  '/hsts': 'strict-transport-security',
});

export const HEADER_TO_PATH = Object.freeze({
  'cache-control': '/cache-control',
  'set-cookie': '/set-cookie',
  'content-security-policy': '/csp',
  'strict-transport-security': '/hsts',
});

export const CACHE_CONTROL_LIKE = new Set([
  'cache-control',
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'surrogate-control',
]);

export const CSP_PRESETS = Object.freeze([
  { label: 'Strict self', value: "default-src 'self'; script-src 'self' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'" },
  { label: 'Nonce scripts', value: "script-src 'nonce-r4nd0m' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; report-to main-endpoint" },
  { label: 'Upgrade HTTPS', value: "default-src 'self' https:; upgrade-insecure-requests; frame-ancestors 'self'" },
  { label: 'Unsafe legacy', value: "default-src *; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'" },
]);

export const HSTS_PRESETS = Object.freeze([
  { label: 'Preload (2y)', value: 'max-age=63072000; includeSubDomains; preload' },
  { label: '1 year', value: 'max-age=31536000; includeSubDomains' },
  { label: 'Short test', value: 'max-age=300' },
  { label: 'Disable', value: 'max-age=0' },
]);

export const COMPANION_PRESETS = Object.freeze({
  'permissions-policy': Object.freeze([
    { label: 'Lock down all', value: 'camera=(), microphone=(), geolocation=()' },
    { label: 'Allow geolocation', value: 'camera=(), microphone=(), geolocation=(self)' },
    { label: 'Partner video', value: 'fullscreen=(self "https://trusted-video.example"), payment=()' },
    { label: 'Legacy syntax', value: 'geolocation=self, accelerometer=(), autoplay=*' },
  ]),
  'referrer-policy': Object.freeze([
    { label: 'Strict default', value: 'strict-origin-when-cross-origin' },
    { label: 'No referrer', value: 'no-referrer' },
    { label: 'Same-origin', value: 'same-origin' },
    { label: 'Fallback chain', value: 'no-referrer-when-downgrade, strict-origin-when-cross-origin' },
    { label: 'Unsafe URL', value: 'unsafe-url' },
  ]),
});

export const HEADER_DEFAULTS = Object.freeze({
  'cache-control': DEFAULT_HEADER,
  'set-cookie': DEFAULT_SET_COOKIE,
  cookie: DEFAULT_SET_COOKIE,
  'content-security-policy': "default-src 'self'; script-src 'self' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'",
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(self)',
  'referrer-policy': 'strict-origin-when-cross-origin',
});

const SEMICOLON_DELIMITED_HEADERS = new Set([
  'set-cookie',
  'cookie',
  'content-security-policy',
  'content-security-policy-report-only',
  'strict-transport-security',
]);

/**
 * Resolve a raw header name or short alias (e.g. "csp", "hsts") to its
 * canonical lowercase header name.
 *
 * @param {string} rawHeaderName
 * @param {string} [fallback='cache-control']
 * @returns {string}
 */
export function resolveHeaderName(rawHeaderName, fallback = 'cache-control') {
  const lower = String(rawHeaderName || '').trim().toLowerCase();
  if (!lower) return fallback;
  return Object.hasOwn(HEADER_ALIASES, lower) ? HEADER_ALIASES[lower] : lower;
}

/**
 * Look up the full descriptor for any header name (or alias).
 *
 * @param {string} rawHeaderName
 */
export function getHeaderDescriptor(rawHeaderName) {
  const name = resolveHeaderName(rawHeaderName);
  const canonical = canonicalHeaderName(name);
  const routePath = Object.hasOwn(HEADER_TO_PATH, name) ? HEADER_TO_PATH[name] : '/';
  const defaultValue = Object.hasOwn(HEADER_DEFAULTS, name) ? HEADER_DEFAULTS[name] : '';
  const delimiter = SEMICOLON_DELIMITED_HEADERS.has(name) ? '; ' : ', ';

  if (CACHE_CONTROL_LIKE.has(name)) {
    const cacheControlOptions = {
      scope: name === 'cache-control' ? 'all' : 'cdn',
      headerName: name,
    };
    return {
      name,
      canonical,
      family: 'cache-control',
      routePath,
      defaultValue,
      delimiter,
      roles: CACHE_CONTROL_ROLES,
      presets: CACHE_CONTROL_PRESETS,
      bank: REAL_WORLD_BANK,
      cacheControlOptions,
    };
  }

  if (name === 'set-cookie') {
    return {
      name,
      canonical,
      family: 'set-cookie',
      routePath,
      defaultValue,
      delimiter,
      roles: SET_COOKIE_ROLES,
      presets: SET_COOKIE_PRESETS,
      bank: SET_COOKIE_BANK,
      cacheControlOptions: null,
    };
  }

  if (name === 'content-security-policy' || name === 'content-security-policy-report-only') {
    return {
      name,
      canonical,
      family: 'csp',
      routePath,
      defaultValue,
      delimiter,
      roles: CSP_ROLES,
      presets: CSP_PRESETS,
      bank: CSP_BANK,
      cacheControlOptions: null,
    };
  }

  if (name === 'strict-transport-security') {
    return {
      name,
      canonical,
      family: 'hsts',
      routePath,
      defaultValue,
      delimiter,
      roles: HSTS_ROLES,
      presets: HSTS_PRESETS,
      bank: HSTS_BANK,
      cacheControlOptions: null,
    };
  }

  const baseName = name.endsWith('-report-only') ? name.slice(0, -'-report-only'.length) : name;
  const companionBank = Object.hasOwn(COMPANION_BANKS, name)
    ? COMPANION_BANKS[name]
    : (Object.hasOwn(COMPANION_BANKS, baseName) ? COMPANION_BANKS[baseName] : null);
  const companionPresets = Object.hasOwn(COMPANION_PRESETS, name)
    ? COMPANION_PRESETS[name]
    : (Object.hasOwn(COMPANION_PRESETS, baseName) ? COMPANION_PRESETS[baseName] : []);

  return {
    name,
    canonical,
    family: 'other',
    routePath,
    defaultValue,
    delimiter,
    roles: GENERIC_ROLES,
    presets: companionPresets,
    bank: companionBank,
    cacheControlOptions: null,
  };
}

/**
 * Analyze any HTTP header into a uniform Plate model.
 * Unredacted by default (for live browser editing); pass `{ redact: true }`
 * at server-side seams (Worker HTML meta and OG card rendering).
 *
 * @param {string} headerName
 * @param {string} rawValue
 * @param {{ redact?: boolean, now?: number }} [options]
 */
export function analyzeHeader(headerName, rawValue, { redact = false, now } = {}) {
  const descriptor = getHeaderDescriptor(headerName);
  const value = redact
    ? redactHeaderValue(descriptor.name, rawValue).value
    : String(rawValue ?? '');

  if (descriptor.family === 'cache-control') {
    const ccOptions = descriptor.cacheControlOptions;
    const { segments, tokens } = parseCacheControlHeader(value, ccOptions);
    markCacheControlDiagnostics(tokens, ccOptions);
    const synthesis = synthesizeCacheControl(tokens, ccOptions);
    const useCase = getCacheControlUseCase(tokens, ccOptions);
    const rawFact = descriptor.name === 'cache-control' ? getCacheControlArchiveFact(tokens) : null;
    const fact = rawFact
      ? (typeof rawFact === 'string' ? { text: rawFact, source: 'httparchive' } : rawFact)
      : null;
    const timeline = buildTimelineTracks(tokens, ccOptions);
    return {
      family: 'cache-control',
      headerName: descriptor.name,
      canonical: descriptor.canonical,
      value,
      delimiter: descriptor.delimiter,
      roles: descriptor.roles,
      segments,
      tokens,
      synthesis: {
        summary: synthesis.summary,
        bestFor: useCase,
        note: synthesis.note,
        fact,
      },
      timeline,
      timelineOptions: ccOptions,
      cookieMatrix: null,
    };
  }

  if (descriptor.family === 'set-cookie') {
    const { segments, tokens } = parseSetCookieHeader(value, now !== undefined ? { now } : undefined);
    const diag = markSetCookieDiagnostics(tokens, value);
    const synthesis = synthesizeSetCookie(tokens, diag);
    const cookieMatrix = buildCookieMatrix(tokens);
    return {
      family: 'set-cookie',
      headerName: descriptor.name,
      canonical: descriptor.canonical,
      value,
      delimiter: descriptor.delimiter,
      roles: descriptor.roles,
      segments,
      tokens,
      synthesis,
      timeline: null,
      timelineOptions: null,
      cookieMatrix,
    };
  }

  if (descriptor.family === 'csp') {
    const res = analyzeCspHeader(descriptor.canonical, value);
    return {
      family: 'csp',
      headerName: descriptor.name,
      canonical: descriptor.canonical,
      value,
      delimiter: descriptor.delimiter,
      roles: descriptor.roles,
      segments: res.segments,
      tokens: res.tokens,
      synthesis: res.synthesis,
      timeline: null,
      timelineOptions: null,
      cookieMatrix: null,
    };
  }

  if (descriptor.family === 'hsts') {
    const res = analyzeHstsHeader(value);
    return {
      family: 'hsts',
      headerName: descriptor.name,
      canonical: descriptor.canonical,
      value,
      delimiter: descriptor.delimiter,
      roles: descriptor.roles,
      segments: res.segments,
      tokens: res.tokens,
      synthesis: res.synthesis,
      timeline: null,
      timelineOptions: null,
      cookieMatrix: null,
    };
  }

  const res = analyzeCompanionHeader(descriptor.canonical, value);
  return {
    family: 'other',
    headerName: descriptor.name,
    canonical: descriptor.canonical,
    value,
    delimiter: descriptor.delimiter,
    roles: descriptor.roles,
    segments: res.segments,
    tokens: res.tokens,
    synthesis: res.synthesis,
    timeline: null,
    timelineOptions: null,
    cookieMatrix: null,
  };
}

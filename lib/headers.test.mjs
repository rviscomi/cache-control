import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  canonicalHeaderName,
  classifyHeaderGroup,
  parseRawHttpHeaders,
  serializeHttpHeaders,
} from './http-parser.mjs';
import {
  looksLikeSecret,
  redactSetCookieHeader,
  redactHeaderEntries,
} from './redact.mjs';
import {
  SET_COOKIE_BANK,
  parseSetCookieHeader,
  markSetCookieDiagnostics,
  synthesizeSetCookie,
  buildCookieMatrix,
  validateSetCookieHeaders,
} from './set-cookie.mjs';
import { analyzeCompanionHeader } from './companions.mjs';
import { CSP_ROLES, analyzeCspHeader } from './csp.mjs';
import { HSTS_ROLES, analyzeHstsHeader } from './hsts.mjs';
import { analyzeResponseInterplay } from './interplay.mjs';

describe('lib/http-parser', () => {
  it('parses a bare Cache-Control value in single mode', () => {
    const res = parseRawHttpHeaders('public, max-age=3600');
    assert.equal(res.mode, 'single');
    assert.equal(res.entries.length, 1);
    assert.equal(res.entries[0].name, 'cache-control');
    assert.equal(res.entries[0].value, 'public, max-age=3600');
  });

  it('auto-detects a bare Set-Cookie value when cookie attributes are present', () => {
    const res = parseRawHttpHeaders('__Host-sid=abc; Path=/; Secure; HttpOnly');
    assert.equal(res.mode, 'single');
    assert.equal(res.entries[0].name, 'set-cookie');
    assert.equal(res.entries[0].group, 'cookies');
  });

  it('parses a full curl -I multi-header response with duplicate Set-Cookie headers', () => {
    const raw = [
      'HTTP/2 200',
      'cache-control: public, max-age=3600',
      'age: 120',
      'set-cookie: sid=a1; Path=/; Secure; HttpOnly',
      'set-cookie: prefs=dark; Path=/',
      'etag: "abc"',
    ].join('\n');
    const res = parseRawHttpHeaders(raw);
    assert.equal(res.mode, 'multi');
    assert.equal(res.statusLine, 'HTTP/2 200');
    assert.equal(res.entries.length, 5);
    assert.equal(res.normalizedHeaders['set-cookie'].length, 2);
    assert.equal(res.entries[0].canonicalName, 'Cache-Control');
    assert.equal(res.entries[4].canonicalName, 'ETag');
    assert.match(serializeHttpHeaders(res.entries, res.statusLine), /^HTTP\/2 200\nCache-Control:/);
  });

  it('classifies header groups and canonical names accurately', () => {
    assert.equal(canonicalHeaderName('etag'), 'ETag');
    assert.equal(canonicalHeaderName('x-custom-header'), 'X-Custom-Header');
    assert.equal(classifyHeaderGroup('Set-Cookie'), 'cookies');
    assert.equal(classifyHeaderGroup('CDN-Cache-Control'), 'caching');
    assert.equal(classifyHeaderGroup('Content-Security-Policy'), 'security');
    assert.equal(classifyHeaderGroup('Access-Control-Allow-Origin'), 'cors');
    assert.equal(classifyHeaderGroup('Server'), 'other');
  });

  it('supports RFC 7230/9112 obs-fold continuation lines', () => {
    const res = parseRawHttpHeaders('Cache-Control: public,\n  max-age=3600\n\tmax-age=60');
    assert.equal(res.entries.length, 1);
    assert.equal(res.entries[0].name, 'cache-control');
    assert.equal(res.entries[0].value, 'public, max-age=3600 max-age=60');
    assert.equal(res.ignoredLines.length, 0);
  });

  it('preserves underscore header names in multi-line blocks', () => {
    const res = parseRawHttpHeaders('X_Custom: foo\nCache-Control: no-store');
    assert.equal(res.mode, 'multi');
    assert.equal(res.entries.length, 2);
    assert.equal(res.entries[0].name, 'x_custom');
    assert.equal(res.entries[0].value, 'foo');
    assert.equal(res.entries[1].name, 'cache-control');
  });

  it('does not misparse bare URLs as header names', () => {
    const httpsRes = parseRawHttpHeaders('https://example.com/foo', { defaultHeader: 'content-security-policy' });
    assert.equal(httpsRes.mode, 'single');
    assert.equal(httpsRes.entries[0].name, 'content-security-policy');
    assert.equal(httpsRes.entries[0].value, 'https://example.com/foo');

    const httpRes = parseRawHttpHeaders('http://example.com/bar');
    assert.equal(httpRes.entries[0].name, 'cache-control');
    assert.equal(httpRes.entries[0].value, 'http://example.com/bar');
  });

  it('surfaces unrecognized lines in ignoredLines instead of silently dropping them', () => {
    const res = parseRawHttpHeaders('Cache-Control: public\nsome garbage line\nVary: Accept-Encoding');
    assert.equal(res.entries.length, 2);
    assert.deepEqual(res.ignoredLines, ['some garbage line']);
  });

  it('handles CRLF line endings, empty values, and Unicode', () => {
    const res = parseRawHttpHeaders('X-Empty:\r\nX-Note: café');
    assert.equal(res.mode, 'multi');
    assert.equal(res.entries.length, 2);
    assert.equal(res.entries[0].value, '');
    assert.equal(res.entries[1].value, 'café');
  });
});

describe('lib/redact', () => {
  it('detects JWTs and high-entropy tokens while sparing safe example values', () => {
    assert.equal(looksLikeSecret('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'), true);
    assert.equal(looksLikeSecret('9f86d081884c7d659a2feaa0c55ad015'), true);
    assert.equal(looksLikeSecret('dark'), false);
    assert.equal(looksLikeSecret('a1b2c3d4'), false);
  });

  it('redacts sensitive Set-Cookie values while keeping attributes intact', () => {
    const res = redactSetCookieHeader('session=9f86d081884c7d659a2feaa0c55ad015; Path=/; Secure; HttpOnly');
    assert.equal(res.redacted, true);
    assert.equal(res.value, 'session=<redacted>; Path=/; Secure; HttpOnly');
  });

  it('redacts Authorization and sensitive Cookie headers across entries', () => {
    const { entries, redactedCount } = redactHeaderEntries([
      { name: 'authorization', canonicalName: 'Authorization', value: 'Bearer secret_token_xyz_123456' },
      { name: 'cache-control', canonicalName: 'Cache-Control', value: 'private, no-store' },
    ]);
    assert.equal(redactedCount, 1);
    assert.equal(entries[0].value, 'Bearer <redacted>');
    assert.equal(entries[1].value, 'private, no-store');
  });
});

describe('lib/set-cookie', () => {
  const fixedNow = Date.UTC(2026, 11, 19, 12, 0, 0);

  it('parses a valid __Host- cookie with Expires containing commas', () => {
    const parsed = parseSetCookieHeader(
      'Set-Cookie: __Host-sid=a1b2; Path=/; Expires=Wed, 21 Oct 2027 07:28:00 GMT; Secure; HttpOnly; SameSite=Strict',
      { now: fixedNow }
    );
    assert.equal(parsed.tokens.length, 6);
    assert.equal(parsed.tokens[0].prefix, '__Host-');
    assert.equal(parsed.tokens[2].name, 'expires');
    assert.equal(parsed.tokens[2].invalid, false);
    const diag = markSetCookieDiagnostics(parsed.tokens);
    assert.equal(diag.notes.length, 0);
  });

  it('flags SameSite=None without Secure and Partitioned without Secure as errors', () => {
    const parsed = parseSetCookieHeader('id=123; SameSite=None; Partitioned');
    const diag = markSetCookieDiagnostics(parsed.tokens);
    const codes = diag.notes.map((n) => n.code);
    assert.ok(codes.includes('samesite-none-requires-secure'));
    assert.ok(codes.includes('partitioned-requires-secure'));
    assert.equal(parsed.tokens[1].invalid, true);
    assert.equal(parsed.tokens[2].invalid, true);
  });

  it('flags __Host- prefix violations when Domain is set or Path is not /', () => {
    const parsed = parseSetCookieHeader('__Host-sid=1; Domain=example.com; Path=/app; Secure');
    const diag = markSetCookieDiagnostics(parsed.tokens);
    assert.ok(diag.notes.some((n) => n.code === 'host-prefix-violation'));
    assert.equal(parsed.tokens[0].invalid, true);
    assert.equal(parsed.tokens[1].invalid, true);
  });

  it('flags Max-Age superseding Expires, >400d cap, and credential missing flags', () => {
    const parsed = parseSetCookieHeader(
      'auth_token=abc; Domain=.example.com; Max-Age=63072000; Expires=Wed, 21 Oct 2027 07:28:00 GMT',
      { now: fixedNow }
    );
    const diag = markSetCookieDiagnostics(parsed.tokens);
    const codes = diag.notes.map((n) => n.code);
    assert.ok(codes.includes('max-age-supersedes-expires'));
    assert.ok(codes.includes('lifetime-exceeds-400d'));
    assert.ok(codes.includes('domain-leading-dot'));
    assert.ok(codes.includes('credential-missing-flags'));
  });

  it('synthesizes deletion cookies and builds a 5-row Access & Delivery Matrix', () => {
    const parsed = parseSetCookieHeader('session=; Path=/; Max-Age=0; Secure; HttpOnly');
    const diag = markSetCookieDiagnostics(parsed.tokens);
    const syn = synthesizeSetCookie(parsed.tokens, diag);
    assert.match(syn.summary, /Deletes the "session" cookie immediately/);

    const matrix = buildCookieMatrix(parsed.tokens);
    assert.equal(matrix.length, 5);
    assert.equal(matrix[0].label, 'Transport');
    assert.equal(matrix[0].tone, 'good');
    assert.equal(matrix[4].value, 'Deleted immediately');
  });

  it('exports Capo-compatible HeaderValidation entries via validateSetCookieHeaders', () => {
    const validations = validateSetCookieHeaders({
      'set-cookie': ['sid=123; SameSite=None'],
    });
    assert.equal(validations.length, 1);
    assert.equal(validations[0].ruleId, 'http-set-cookie');
    assert.equal(validations[0].header, 'Set-Cookie');
    assert.ok(validations[0].warnings.length >= 1);
    assert.ok(Array.isArray(validations[0].payload.diagnostics));
  });

  it('provides a diverse SET_COOKIE_BANK of valid cookie pair examples', () => {
    assert.ok(SET_COOKIE_BANK.length >= 10);
    for (const raw of SET_COOKIE_BANK) {
      const parsed = parseSetCookieHeader(raw);
      assert.equal(parsed.tokens[0].kind, 'pair');
      assert.ok(parsed.tokens[0].name.length > 0);
    }
  });

  it('reports SameSite=None without Secure clearly in buildCookieMatrix', () => {
    const parsed = parseSetCookieHeader('foo=bar; SameSite=None');
    markSetCookieDiagnostics(parsed.tokens);
    const matrix = buildCookieMatrix(parsed.tokens);
    const crossSite = matrix.find((r) => r.label === 'Cross-site');
    assert.equal(crossSite.tone, 'error');
    assert.equal(crossSite.value, 'Rejected (SameSite=None needs Secure)');
  });

  it('keeps RFC 6265bis presence behavior for boolean flags with values and explains it clearly', () => {
    const parsed = parseSetCookieHeader('__Host-sid=1; Path=/; Secure=false; HttpOnly=false; Partitioned=false');
    const diag = markSetCookieDiagnostics(parsed.tokens);
    const codes = diag.notes.map((n) => n.code);
    assert.ok(!codes.includes('host-prefix-violation'));
    assert.equal(codes.filter((c) => c === 'boolean-flag-value').length, 3);
    for (const flag of ['secure', 'httponly', 'partitioned']) {
      const token = parsed.tokens.find((t) => t.name === flag);
      assert.equal(token.warn, true);
      assert.match(token.detail, /ignore the value/i);
      assert.match(token.detail, /present/i);
    }
  });

  it('respects quoted semicolons inside Set-Cookie values', () => {
    const parsed = parseSetCookieHeader('sid="abc;def"; Path=/; Secure');
    assert.equal(parsed.tokens.length, 3);
    assert.equal(parsed.tokens[0].kind, 'pair');
    assert.equal(parsed.tokens[0].name, 'sid');
    assert.equal(parsed.tokens[0].value, '"abc;def"');
    assert.equal(parsed.tokens[1].name, 'path');
    assert.equal(parsed.tokens[2].name, 'secure');
  });
});

describe('lib/companions & lib/interplay', () => {
  const fixedNow = Date.UTC(2026, 11, 19, 12, 0, 0);

  it('analyzes companion headers cleanly', () => {
    const age = analyzeCompanionHeader('Age', '3500');
    assert.equal(age.tokens[0].invalid, false);
    assert.match(age.tokens[0].title, /58 minutes/);

    const vary = analyzeCompanionHeader('Vary', 'Accept-Encoding, User-Agent');
    assert.equal(vary.tokens.length, 2);
    assert.equal(vary.tokens[1].warn, true);
  });

  it('warns on HSTS preload with short max-age or missing includeSubDomains', () => {
    const shortPreload = analyzeCompanionHeader('Strict-Transport-Security', 'max-age=60; preload');
    const preloadTok = shortPreload.tokens.find((t) => t.raw.toLowerCase() === 'preload');
    assert.equal(preloadTok.warn, true);
    assert.match(shortPreload.synthesis.note, /31536000/);
    assert.match(shortPreload.synthesis.note, /includeSubDomains/);

    const noSubPreload = analyzeCompanionHeader('Strict-Transport-Security', 'max-age=31536000; preload');
    const preloadTok2 = noSubPreload.tokens.find((t) => t.raw.toLowerCase() === 'preload');
    assert.equal(preloadTok2.warn, true);
    assert.match(noSubPreload.synthesis.note, /includeSubDomains/);

    const validPreload = analyzeCompanionHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    assert.equal(validPreload.tokens.every((t) => !t.warn && !t.invalid), true);
    assert.equal(validPreload.synthesis.note, null);
  });

  it('analyzes CSP, X-Frame-Options, Expires, ETag, and Cookie companion headers', () => {
    const csp = analyzeCompanionHeader('Content-Security-Policy', "default-src 'self'; script-src 'unsafe-inline'");
    assert.equal(csp.tokens.length, 2);
    assert.equal(csp.tokens[1].warn, true);
    assert.match(csp.synthesis.note, /unsafe-inline/);

    const cspRo = analyzeCompanionHeader('Content-Security-Policy-Report-Only', "default-src 'self'");
    assert.match(cspRo.synthesis.summary, /Report-only/);

    const xfo = analyzeCompanionHeader('X-Frame-Options', 'DENY');
    assert.equal(xfo.tokens[0].warn, false);
    const xfoBad = analyzeCompanionHeader('X-Frame-Options', 'ALLOW-FROM https://example.com');
    assert.equal(xfoBad.tokens[0].warn, true);

    const expZero = analyzeCompanionHeader('Expires', '0', { now: fixedNow });
    assert.equal(expZero.tokens[0].warn, true);
    const expBad = analyzeCompanionHeader('Expires', 'not-a-date', { now: fixedNow });
    assert.equal(expBad.tokens[0].invalid, true);
    const expFuture = analyzeCompanionHeader('Expires', 'Wed, 21 Oct 2027 07:28:00 GMT', { now: fixedNow });
    assert.equal(expFuture.tokens[0].invalid, false);

    const etagStrong = analyzeCompanionHeader('ETag', '"abc123"');
    assert.equal(etagStrong.tokens[0].invalid, false);
    const etagWeak = analyzeCompanionHeader('ETag', 'W/"abc123"');
    assert.equal(etagWeak.tokens[0].invalid, false);
    const etagBad = analyzeCompanionHeader('ETag', 'unquoted');
    assert.equal(etagBad.tokens[0].invalid, true);

    const cookie = analyzeCompanionHeader('Cookie', 'sid=1; badpair');
    assert.equal(cookie.tokens.length, 2);
    assert.equal(cookie.tokens[0].invalid, false);
    assert.equal(cookie.tokens[1].invalid, true);
  });

  it('detects Caching + Set-Cookie, Age, Pragma, and CORS wildcard interplay', () => {
    const { entries } = parseRawHttpHeaders([
      'HTTP/2 200',
      'Cache-Control: public, max-age=3600',
      'Age: 3500',
      'Pragma: no-cache',
      'Set-Cookie: sid=abc; Path=/; Secure; HttpOnly; SameSite=None',
      'Access-Control-Allow-Origin: *',
      'Access-Control-Allow-Credentials: true',
    ].join('\n'));

    const interplay = analyzeResponseInterplay(entries);
    const cachingRules = interplay.byGroup.caching.map((f) => f.ruleId);
    const cookieRules = interplay.byGroup.cookies.map((f) => f.ruleId);
    const corsRules = interplay.byGroup.cors.map((f) => f.ruleId);

    assert.ok(cachingRules.includes('http-interplay-cache-set-cookie'));
    assert.ok(cachingRules.includes('http-interplay-age-remaining'));
    assert.ok(cachingRules.includes('http-interplay-pragma-redundant'));
    assert.ok(cookieRules.includes('http-interplay-cache-set-cookie'));
    assert.ok(corsRules.includes('http-interplay-cors-credentials-wildcard'));
    assert.ok(interplay.headerValidations.length >= 3);
  });

  it('distinguishes bare vs field-qualified no-cache and private in Cache-Control', () => {
    const noCacheField = parseRawHttpHeaders([
      'Cache-Control: max-age=3600, no-cache="Set-Cookie"',
      'Age: 10',
    ].join('\n')).entries;
    const res1 = analyzeResponseInterplay(noCacheField);
    assert.ok(!res1.byGroup.caching.some((f) => f.ruleId === 'http-interplay-nocache-no-validator'));

    const privateField = parseRawHttpHeaders([
      'Cache-Control: private="Set-Cookie", max-age=3600',
      'Set-Cookie: sid=abc; Path=/; Secure; HttpOnly',
    ].join('\n')).entries;
    const res2 = analyzeResponseInterplay(privateField);
    assert.ok(res2.byGroup.caching.some((f) => f.ruleId === 'http-interplay-cache-set-cookie'));
  });

  it('combines multiple Cache-Control headers', () => {
    const { entries } = parseRawHttpHeaders([
      'Cache-Control: public, max-age=3600',
      'Cache-Control: private, no-store',
      'Set-Cookie: sid=abc; Path=/; Secure; HttpOnly',
    ].join('\n'));
    const interplay = analyzeResponseInterplay(entries);
    assert.ok(!interplay.byGroup.caching.some((f) => f.ruleId === 'http-interplay-cache-set-cookie'));
  });

  it('checks all Vary headers and comma-delimited tokens without hyphen false positives', () => {
    const commaStar = parseRawHttpHeaders([
      'Cache-Control: public, max-age=60',
      'Vary: Accept-Encoding, *',
    ].join('\n')).entries;
    assert.ok(analyzeResponseInterplay(commaStar).byGroup.caching.some((f) => f.ruleId === 'http-interplay-vary-wildcard'));

    const secondStar = parseRawHttpHeaders([
      'Cache-Control: public, max-age=60',
      'Vary: Accept-Encoding',
      'Vary: *',
    ].join('\n')).entries;
    assert.ok(analyzeResponseInterplay(secondStar).byGroup.caching.some((f) => f.ruleId === 'http-interplay-vary-wildcard'));

    const hyphenated = parseRawHttpHeaders([
      'Cache-Control: public, max-age=60',
      'Vary: X-User-Agent, X-Custom-Cookie-Flag',
    ].join('\n')).entries;
    const res = analyzeResponseInterplay(hyphenated);
    assert.ok(!res.byGroup.caching.some((f) => f.ruleId === 'http-interplay-vary-high-cardinality'));
  });

  it('matches Pragma no-cache as an exact token only', () => {
    const { entries } = parseRawHttpHeaders([
      'Cache-Control: public, max-age=60',
      'Pragma: no-cache-foo',
    ].join('\n'));
    const res = analyzeResponseInterplay(entries);
    assert.ok(!res.byGroup.caching.some((f) => f.ruleId === 'http-interplay-pragma-redundant'));
  });
});

describe('lib/csp', () => {
  it('explains unsafe legacy CSP accurately instead of repeating generic text', () => {
    const res = analyzeCspHeader(
      'Content-Security-Policy',
      "default-src *; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'"
    );
    assert.equal(CSP_ROLES.length, 5);
    assert.equal(res.tokens.length, 3);

    const [defaultTok, scriptTok, styleTok] = res.tokens;
    assert.equal(defaultTok.role, 'restrict');
    assert.equal(defaultTok.warn, true);
    assert.match(defaultTok.title, /any origin/i);
    assert.match(defaultTok.detail, /fallback|unspecified fetch directives/i);

    assert.equal(scriptTok.role, 'restrict');
    assert.equal(scriptTok.warn, true);
    assert.match(scriptTok.title, /inline & eval/i);
    assert.match(scriptTok.detail, /same-origin/i);
    assert.match(scriptTok.detail, /eval\(\)/i);

    assert.equal(styleTok.role, 'restrict');
    assert.equal(styleTok.warn, true);
    assert.match(styleTok.title, /inline CSS/i);
    assert.doesNotMatch(styleTok.title, /execution/i);
    assert.doesNotMatch(styleTok.detail, /unsafe-eval/i);

    assert.match(res.synthesis.summary, /inline scripts/i);
    assert.match(res.synthesis.summary, /eval\(\)/i);
    assert.match(res.synthesis.note, /default-src \*/i);
  });

  it('recognizes nonce + strict-dynamic and neutralized unsafe-inline', () => {
    const res = analyzeCspHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'nonce-r4nd0m' 'strict-dynamic' 'unsafe-inline'; base-uri 'none'; object-src 'none'"
    );
    const scriptTok = res.tokens[1];
    assert.equal(scriptTok.role, 'revalidate');
    assert.equal(scriptTok.warn, false);
    assert.match(scriptTok.title, /nonce \+ strict-dynamic/i);
    assert.match(scriptTok.detail, /ignored as a fallback/i);
    assert.match(res.synthesis.summary, /strict-dynamic/i);
    assert.match(res.synthesis.note, /frame-ancestors/i);
  });

  it('flags strict-dynamic without a nonce or hash as invalid', () => {
    const res = analyzeCspHeader('Content-Security-Policy', "script-src 'strict-dynamic' 'self'");
    assert.equal(res.tokens[0].invalid, true);
    assert.match(res.tokens[0].title, /missing nonce\/hash/i);
    assert.match(res.synthesis.note, /nonce/i);
  });

  it('flags duplicate directives, deprecated report-uri, and Report-Only mode', () => {
    const res = analyzeCspHeader(
      'Content-Security-Policy-Report-Only',
      "default-src 'self'; default-src 'none'; report-uri /csp-report; upgrade-insecure-requests"
    );
    assert.equal(res.tokens[1].warn, true);
    assert.match(res.tokens[1].title, /duplicate/i);
    assert.equal(res.tokens[2].warn, true);
    assert.match(res.tokens[2].title, /deprecated/i);
    assert.equal(res.tokens[3].role, 'freshness');
    assert.match(res.synthesis.summary, /^Report-only policy/i);
  });

  it('routes analyzeCompanionHeader CSP calls through lib/csp', () => {
    const res = analyzeCompanionHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    assert.match(res.tokens[0].title, /blocked by default/i);
    assert.match(res.tokens[1].title, /Framing: blocked/i);
    assert.match(res.synthesis.summary, /Default-deny policy/i);
  });

  it('fixes CSP edge cases for style nonces, script nonces with unsafe-eval, schemes, and Trusted Types', () => {
    const styleSelf = analyzeCspHeader('Content-Security-Policy', "style-src 'self' 'unsafe-inline'");
    assert.doesNotMatch(styleSelf.tokens[0].detail, /and allows/);

    const styleNonce = analyzeCspHeader('Content-Security-Policy', "style-src 'nonce-abc' 'unsafe-inline'");
    assert.equal(styleNonce.tokens[0].warn, false);
    assert.match(styleNonce.tokens[0].title, /nonce allowlist/i);
    assert.match(styleNonce.tokens[0].detail, /ignored by modern browsers/i);

    const scriptNonceEval = analyzeCspHeader('Content-Security-Policy', "script-src 'nonce-abc' 'unsafe-eval'");
    assert.equal(scriptNonceEval.tokens[0].warn, true);
    assert.match(scriptNonceEval.tokens[0].detail, /nonced scripts/i);
    assert.match(scriptNonceEval.tokens[0].detail, /eval\(\)/i);

    const broadSchemes = analyzeCspHeader(
      'Content-Security-Policy',
      "default-src 'self' data:; frame-ancestors https:; base-uri https:; require-trusted-types-for 'none'"
    );
    assert.equal(broadSchemes.tokens[0].warn, true);
    assert.equal(broadSchemes.tokens[1].warn, true);
    assert.equal(broadSchemes.tokens[2].warn, true);
    assert.equal(broadSchemes.tokens[3].warn, true);
    assert.match(broadSchemes.synthesis.summary, /broad fallback schemes/i);
  });
});

describe('lib/hsts', () => {
  it('validates a full 2-year preload-eligible HSTS header', () => {
    const res = analyzeHstsHeader('max-age=63072000; includeSubDomains; preload');
    assert.equal(HSTS_ROLES.length, 5);
    assert.equal(res.tokens.length, 3);
    assert.equal(res.tokens[0].warn, false);
    assert.equal(res.tokens[2].warn, false);
    assert.match(res.tokens[2].title, /preload eligible/i);
    assert.match(res.synthesis.summary, /this host and all subdomains for 2 years/i);
    assert.match(res.synthesis.summary, /qualifies for HSTS preloading/i);
    assert.equal(res.synthesis.note, null);
  });

  it('flags preload when max-age is too short or includeSubDomains is missing', () => {
    const res = analyzeHstsHeader('max-age=300; preload');
    assert.equal(res.tokens[0].warn, true);
    assert.equal(res.tokens[1].warn, true);
    assert.match(res.tokens[1].title, /requirements not met/i);
    assert.match(res.tokens[1].detail, /includeSubDomains/i);
    assert.match(res.synthesis.summary, /short rollout window/i);
  });

  it('accurately explains max-age=0 as disabling HSTS', () => {
    const res = analyzeHstsHeader('max-age=0; includeSubDomains');
    assert.equal(res.tokens[0].role, 'restrict');
    assert.match(res.tokens[0].title, /Disables HSTS/i);
    assert.equal(res.tokens[1].warn, true);
    assert.match(res.synthesis.summary, /^Disables HSTS/i);
  });

  it('flags missing max-age and duplicate directives', () => {
    const missing = analyzeHstsHeader('includeSubDomains; preload');
    assert.match(missing.synthesis.summary, /missing required max-age/i);

    const dup = analyzeHstsHeader('max-age=31536000; max-age=300');
    assert.equal(dup.tokens[1].warn, true);
    assert.match(dup.tokens[1].title, /Duplicate/i);
  });

  it('routes analyzeCompanionHeader HSTS calls through lib/hsts', () => {
    const res = analyzeCompanionHeader('Strict-Transport-Security', 'max-age=31536000');
    assert.match(res.synthesis.summary, /this host only for 1 year/i);
    assert.match(res.synthesis.note, /includeSubDomains/i);
  });

  it('does not treat malformed flag directives or max-age=0 as preload-eligible and handles huge max-age', () => {
    const badSub = analyzeHstsHeader('max-age=63072000; includeSubDomains=true; preload');
    assert.equal(badSub.tokens[1].warn, true);
    assert.equal(badSub.tokens[2].warn, true);
    assert.match(badSub.tokens[2].title, /requirements not met/i);
    assert.doesNotMatch(badSub.synthesis.summary, /all subdomains/);

    const badPreload = analyzeHstsHeader('max-age=63072000; includeSubDomains; preload=1');
    assert.equal(badPreload.tokens[2].warn, true);
    assert.match(badPreload.tokens[2].title, /Unexpected value on preload/i);
    assert.doesNotMatch(badPreload.synthesis.summary, /qualifies for HSTS preloading/i);

    const disableWithPreload = analyzeHstsHeader('max-age=0; preload');
    assert.match(disableWithPreload.tokens[1].title, /Redundant when disabling HSTS/i);

    const huge = analyzeHstsHeader('max-age=' + '9'.repeat(40));
    assert.equal(huge.tokens[0].warn, true);
    assert.match(huge.tokens[0].title, /permanently/i);
  });
});

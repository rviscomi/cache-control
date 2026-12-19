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
});

describe('lib/companions & lib/interplay', () => {
  it('analyzes companion headers cleanly', () => {
    const age = analyzeCompanionHeader('Age', '3500');
    assert.equal(age.tokens[0].invalid, false);
    assert.match(age.tokens[0].title, /58 minutes/);

    const vary = analyzeCompanionHeader('Vary', 'Accept-Encoding, User-Agent');
    assert.equal(vary.tokens.length, 2);
    assert.equal(vary.tokens[1].warn, true);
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
});

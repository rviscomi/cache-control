import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { readFileSync } from 'node:fs';
import {
  CANONICAL_HEADER_NAMES,
  canonicalHeaderName,
  classifyHeaderGroup,
  parseRawHttpHeaders,
  serializeHttpHeaders,
  validateRawHeaderInput,
} from './http-parser.mjs';
import {
  getHeaderQuickFix,
  getInterplayQuickFix,
  planBatchResponseFixes,
} from './quick-fixes.mjs';
import {
  summarizeResponseHealth,
  entryMatchesSearch,
  buildMarkdownAudit,
} from './response-report.mjs';
import {
  getTimelineHorizonSeconds,
  pctToSimulatedTime,
  secondsToTrackPct,
  describeTracksAtTime,
} from './timeline-sim.mjs';
import {
  looksLikeSecret,
  redactSetCookieHeader,
  redactCookieRequestHeader,
  redactHeaderValue,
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
import { COMPANION_BANKS, COMPANION_DIRECTIVE_ROLES, analyzeCompanionHeader } from './companions.mjs';
import { CSP_ROLES, CSP_DIRECTIVE_ROLES, CSP_BANK, analyzeCspHeader } from './csp.mjs';
import { HSTS_ROLES, HSTS_BANK, analyzeHstsHeader } from './hsts.mjs';
import { CACHE_CONTROL_DIRECTIVE_ROLES } from './cache-control.mjs';
import { analyzeResponseInterplay, shouldSuppressPlateNote } from './interplay.mjs';
import { resolveColumnPlacements } from './bracket-layout.mjs';
import { tokenizeInlineDirectives, tokenizeInterplayMessage } from './rich-text.mjs';
import {
  HEADER_ALIASES,
  PATH_TO_HEADER,
  HEADER_TO_PATH,
  HEADER_DEFAULTS,
  resolveHeaderName,
  getHeaderDescriptor,
  analyzeHeader,
} from './headers.mjs';
import {
  encodeBase64Url,
  decodeBase64Url,
  buildAppUrl,
  parseAppUrl,
} from './url-state.mjs';
import { createEntryHistoryStore } from './session-state.mjs';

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

  it('splits Set-Cookie and Cookie unconditionally on literal semicolons per RFC 6265bis', () => {
    const sc = redactSetCookieHeader('session="abc;def"; Path=/; Secure');
    assert.equal(sc.redacted, true);
    assert.equal(sc.value, 'session=<redacted>;def"; Path=/; Secure');

    const cookie = redactCookieRequestHeader('sid="abc;def"; theme=dark');
    assert.equal(cookie.redacted, true);
    assert.equal(cookie.value, 'sid=<redacted>;def"; theme=dark');
  });

  it('redacts all 19 audit vectors while preserving benign cookies and safe headers', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

    // 6 cookie vectors
    const cookieVectors = [
      ['session=AbCdEfGhIj; Path=/', 'session=<redacted>; Path=/'],
      ['session=ABCDEFGHIJ; Path=/', 'session=<redacted>; Path=/'],
      ['session=abcdefghijklmno; Path=/', 'session=<redacted>; Path=/'],
      ['sid=123456789; Path=/', 'sid=<redacted>; Path=/'],
      ['PHPSESSID=123456789; Path=/', 'PHPSESSID=<redacted>; Path=/'],
      ['JSESSIONID=123456789; Path=/', 'JSESSIONID=<redacted>; Path=/'],
    ];
    for (const [input, expected] of cookieVectors) {
      const res = redactSetCookieHeader(input);
      assert.equal(res.redacted, true, `expected redaction for cookie: ${input}`);
      assert.equal(res.value, expected);
    }

    // Additional sensitive cookie names and trivial literals
    for (const name of [
      'sessionid', 'csrftoken', 'xsrftoken', 'authtoken', 'accesstoken',
      'refreshtoken', 'idtoken', 'apikey', 'jwt', 'bearer', 'token',
      'auth', 'secret', 'csrf', 'xsrf', 'connect.sid',
      '__Host-a', '__Secure-a', '__Http-a', '__Host-Http-a',
    ]) {
      assert.equal(redactSetCookieHeader(`${name}=abcd; Path=/`).redacted, true, `expected ${name} to redact`);
      for (const trivial of ['true', 'false', 'none', 'null']) {
        assert.equal(redactSetCookieHeader(`${name}=${trivial}; Path=/`).redacted, false, `expected trivial ${name}=${trivial} spared`);
      }
    }

    // Benign non-sensitive cookies preserved
    for (const raw of ['theme=dark; Path=/', 'lang=en-US; Path=/', 'consent=accepted; Path=/']) {
      assert.equal(redactSetCookieHeader(raw).redacted, false, `expected benign cookie spared: ${raw}`);
    }

    // 10 header vectors
    const headerVectors = [
      ['X-Amz-Security-Token', 'FwoGZXIvYXdzEBYaD', '<redacted>'],
      ['X-Goog-Api-Key', 'AIzaSyFakeKey123456', '<redacted>'],
      ['X-Gitlab-Token', 'glpat-fake123456', '<redacted>'],
      ['X-Slack-Signature', 'v0=abcdef123456', '<redacted>'],
      ['X-Hub-Signature-256', 'sha256=abcdef123456', '<redacted>'],
      ['Ocp-Apim-Subscription-Key', '1234567890abcdef', '<redacted>'],
      ['WWW-Authenticate', 'Basic realm="admin"', 'Basic <redacted>'],
      ['Sec-WebSocket-Key', 'dGhlIHNhbXBsZSBub25jZQ==', '<redacted>'],
      ['X-Forwarded-Authorization', `Bearer ${jwt}`, 'Bearer <redacted>'],
      ['X-Custom-Auth', `Bearer ${jwt}`, 'Bearer <redacted>'],
    ];
    for (const [name, value, expected] of headerVectors) {
      const res = redactHeaderValue(name, value);
      assert.equal(res.redacted, true, `expected redaction for header: ${name}`);
      assert.equal(res.value, expected, `unexpected redacted value for ${name}`);
    }

    // Also redact Bearer, Basic, and JWT inside arbitrary non-sensitive headers
    const inlineBearer = redactHeaderValue('X-Debug-Note', 'sent Bearer supersecret12345');
    assert.deepEqual(inlineBearer, { value: 'sent Bearer <redacted>', redacted: true });
    const inlineBasic = redactHeaderValue('X-Debug-Note', 'cred Basic dXNlcjpwYXNz');
    assert.deepEqual(inlineBasic, { value: 'cred Basic <redacted>', redacted: true });
    const inlineJwt = redactHeaderValue('X-Debug-Note', `id=${jwt}`);
    assert.deepEqual(inlineJwt, { value: 'id=<redacted>', redacted: true });

    // 3 URL-bearing header vectors (plus Refresh and Content-Location)
    const loc = redactHeaderValue('Location', `https://app.example.com/cb?code=SECRET_CODE&token=${jwt}`);
    assert.deepEqual(loc, { value: 'https://app.example.com/cb?code=<redacted>&token=<redacted>', redacted: true });
    const ref = redactHeaderValue('Referer', 'https://app.example.com/reset?token=secret_reset_token_12345');
    assert.deepEqual(ref, { value: 'https://app.example.com/reset?token=<redacted>', redacted: true });
    const link = redactHeaderValue('Link', '<https://s3.example.com/obj?X-Amz-Signature=deadbeef1234567890>; rel=preload');
    assert.deepEqual(link, { value: '<https://s3.example.com/obj?X-Amz-Signature=<redacted>>; rel=preload', redacted: true });
    const refresh = redactHeaderValue('Refresh', '0; url=https://app.example.com/login?api_key=mykey123&next=/home');
    assert.deepEqual(refresh, { value: '0; url=https://app.example.com/login?api_key=<redacted>&next=/home', redacted: true });
    const contentLoc = redactHeaderValue('Content-Location', 'https://app.example.com/file?pwd=secret');
    assert.deepEqual(contentLoc, { value: 'https://app.example.com/file?pwd=<redacted>', redacted: true });

    // Idempotent redaction on URL headers
    assert.deepEqual(redactHeaderValue('Location', loc.value), { value: loc.value, redacted: false });

    // Safe non-secret headers must NOT be redacted
    for (const [name, value] of [
      ['Access-Control-Allow-Credentials', 'true'],
      ['Access-Control-Allow-Headers', 'Authorization, X-Api-Key'],
      ['Vary', 'Authorization'],
      ['Cache-Control', 'private, max-age=60'],
    ]) {
      assert.deepEqual(redactHeaderValue(name, value), { value, redacted: false }, `expected safe header spared: ${name}`);
    }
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
    assert.equal(matrix[0].role, 'revalidate');
    assert.equal(matrix[1].role, 'scope');
    assert.equal(matrix[2].role, 'revalidate');
    assert.equal(matrix[3].role, null);
    assert.equal(matrix[4].value, 'Deleted immediately');
    assert.equal(matrix[4].tone, 'neutral');
    assert.equal(matrix[4].role, 'restrict');
  });

  it('aligns buildCookieMatrix row roles with header directive roles', () => {
    const parsed = parseSetCookieHeader('prefs=compact; Path=/account; Max-Age=1209600; Secure; SameSite=Strict');
    markSetCookieDiagnostics(parsed.tokens);
    const matrix = buildCookieMatrix(parsed.tokens);
    assert.deepEqual(
      matrix.map((r) => [r.label, r.role, r.tone]),
      [
        ['Transport', 'revalidate', 'good'],
        ['Scope', 'scope', 'good'],
        ['JavaScript', null, 'neutral'],
        ['Cross-site', 'stale', 'good'],
        ['Persistence', 'freshness', 'neutral'],
      ],
    );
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

  it('splits Set-Cookie unconditionally on literal semicolons per RFC 6265bis', () => {
    const parsed = parseSetCookieHeader('sid="abc;def"; Path=/; Secure');
    assert.equal(parsed.tokens.length, 4);
    assert.equal(parsed.tokens[0].kind, 'pair');
    assert.equal(parsed.tokens[0].name, 'sid');
    assert.equal(parsed.tokens[0].value, '"abc');
    assert.equal(parsed.tokens[1].rawName, 'def"');
    assert.equal(parsed.tokens[2].name, 'path');
    assert.equal(parsed.tokens[3].name, 'secure');
  });

  it('validates __Http- and __Host-Http- cookie prefixes per RFC 6265bis', () => {
    const validHostHttp = parseSetCookieHeader('__Host-Http-sid=1; Path=/; Secure; HttpOnly');
    assert.equal(validHostHttp.tokens[0].prefix, '__Host-Http-');
    assert.equal(markSetCookieDiagnostics(validHostHttp.tokens).notes.length, 0);
    const synHostHttp = synthesizeSetCookie(validHostHttp.tokens, { notes: [] });
    assert.match(synHostHttp.bestFor, /single HTTPS host/i);

    const badHostHttp = parseSetCookieHeader('__Host-Http-sid=1; Domain=example.com; Path=/app');
    assert.equal(badHostHttp.tokens[0].prefix, '__Host-Http-');
    const badHostHttpDiag = markSetCookieDiagnostics(badHostHttp.tokens);
    const hostHttpErr = badHostHttpDiag.notes.find((n) => n.code === 'host-http-prefix-violation');
    assert.ok(hostHttpErr);
    assert.equal(badHostHttp.tokens[0].invalid, true);
    assert.equal(badHostHttp.tokens[1].invalid, true);
    assert.match(hostHttpErr.message, /Secure/);
    assert.match(hostHttpErr.message, /HttpOnly/);
    assert.match(hostHttpErr.message, /Path=\//);
    assert.match(hostHttpErr.message, /omit Domain/);

    const validHttp = parseSetCookieHeader('__Http-sid=1; Domain=example.com; Path=/app; Secure; HttpOnly');
    assert.equal(validHttp.tokens[0].prefix, '__Http-');
    assert.equal(markSetCookieDiagnostics(validHttp.tokens).notes.length, 0);

    const badHttp = parseSetCookieHeader('__Http-sid=1; Secure');
    assert.equal(badHttp.tokens[0].prefix, '__Http-');
    const badHttpDiag = markSetCookieDiagnostics(badHttp.tokens);
    const httpErr = badHttpDiag.notes.find((n) => n.code === 'http-prefix-violation');
    assert.ok(httpErr);
    assert.equal(badHttp.tokens[0].invalid, true);
    assert.match(httpErr.message, /HttpOnly/);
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
    assert.match(scriptTok.detail, /ignore 'unsafe-inline'/i);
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
    assert.match(huge.synthesis.summary, /extreme duration/i);
    assert.doesNotMatch(huge.synthesis.summary, /for 2 years/);

    const dupPreload = analyzeHstsHeader('max-age=63072000; includeSubDomains; preload; includeSubDomains');
    assert.doesNotMatch(dupPreload.synthesis.summary, /qualifies for HSTS preloading/i);
    assert.match(dupPreload.synthesis.note, /duplicate/i);
  });
});

describe('deep audit across all supported headers', () => {
  it('CSP: catches unquoted/double-quoted keywords, typos, strict-dynamic fallbacks, multi-policy commas, script-src-elem override, script-src none, sandbox escape, and report-uri+report-to pair', () => {
    const unquoted = analyzeCspHeader('Content-Security-Policy', 'default-src self; object-src none');
    assert.equal(unquoted.tokens[0].invalid, true);
    assert.match(unquoted.tokens[0].title, /missing single quotes/i);
    assert.equal(unquoted.tokens[1].invalid, true);

    const doubleQuoted = analyzeCspHeader('Content-Security-Policy', 'script-src "self"');
    assert.equal(doubleQuoted.tokens[0].invalid, true);
    assert.match(doubleQuoted.tokens[0].title, /use single quotes/i);

    const typo = analyzeCspHeader('Content-Security-Policy', "script-src 'self' 'unsafe-inlin'");
    assert.equal(typo.tokens[0].warn, true);
    assert.match(typo.tokens[0].detail, /Unrecognized quoted keyword/i);

    // Official Google/W3C Strict CSP3 backward-compatible pattern
    const strictCsp3 = analyzeCspHeader(
      'Content-Security-Policy',
      "script-src 'nonce-abc123' 'strict-dynamic' 'unsafe-inline' https: http:; object-src 'none'; base-uri 'none'"
    );
    assert.equal(strictCsp3.tokens[0].warn, false);
    assert.equal(strictCsp3.tokens[0].role, 'revalidate');
    assert.match(strictCsp3.synthesis.summary, /Strict nonce\/hash policy/i);

    // https: without strict-dynamic is risky
    const httpsScripts = analyzeCspHeader('Content-Security-Policy', "script-src 'self' https:");
    assert.equal(httpsScripts.tokens[0].warn, true);
    assert.match(httpsScripts.synthesis.summary, /Permissive policy/i);

    // Comma-separated multi-policy header
    const multiPolicy = analyzeCspHeader('Content-Security-Policy', "default-src 'self', default-src 'none'");
    assert.equal(multiPolicy.tokens.length, 2);
    assert.equal(multiPolicy.tokens[1].meta.isDuplicate, false);
    assert.match(multiPolicy.synthesis.note, /2 comma-separated policies/i);

    // script-src-elem override
    const elemOverride = analyzeCspHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; script-src-elem 'unsafe-inline'");
    assert.match(elemOverride.synthesis.summary, /Permissive policy allowing inline scripts/i);

    // script-src 'none'
    const noScripts = analyzeCspHeader('Content-Security-Policy', "default-src 'self'; script-src 'none'; object-src 'none'; frame-ancestors 'none'");
    assert.match(noScripts.synthesis.summary, /blocks all JavaScript execution/i);

    // sandbox escape footgun
    const badSandbox = analyzeCspHeader('Content-Security-Policy', 'sandbox allow-scripts allow-same-origin');
    assert.equal(badSandbox.tokens[0].warn, true);
    assert.match(badSandbox.tokens[0].detail, /remove its own sandbox/i);

    // report-uri paired with report-to should not warn
    const dualReport = analyzeCspHeader('Content-Security-Policy', "default-src 'self'; report-uri /csp; report-to csp-ep");
    assert.equal(dualReport.tokens[1].warn, false);
    assert.match(dualReport.tokens[1].title, /legacy fallback/i);
  });

  it('Set-Cookie: handles Max-Age overflow, rejection summaries, and relative Path cleanly', () => {
    const overflow = parseSetCookieHeader('sid=abc; Max-Age=' + '9'.repeat(40) + '; Secure; HttpOnly');
    assert.equal(overflow.tokens[1].warn, true);
    assert.doesNotMatch(overflow.tokens[1].title, /0 seconds/);
    const ovSyn = synthesizeSetCookie(overflow.tokens, markSetCookieDiagnostics(overflow.tokens));
    assert.doesNotMatch(ovSyn.summary, /0 seconds/);

    const rejected = parseSetCookieHeader('id=123; SameSite=None');
    const rejDiag = markSetCookieDiagnostics(rejected.tokens);
    const rejSyn = synthesizeSetCookie(rejected.tokens, rejDiag);
    assert.match(rejSyn.summary, /^Rejected by modern browsers/i);
    assert.doesNotMatch(rejSyn.summary, /default Lax/i);

    const relPath = parseSetCookieHeader('__Host-sid=1; Path=/; Path=relative; Secure');
    const relDiag = markSetCookieDiagnostics(relPath.tokens);
    assert.ok(!relDiag.notes.some((n) => n.code === 'host-prefix-violation'));
  });

  it('Companions: fixes Age overflow, bogus HTTP dates, ETag w/, empty Vary, CORS null/multi/slash, and explains all security/CORS/cache headers', () => {
    const bigAge = analyzeCompanionHeader('Age', '9'.repeat(40));
    assert.equal(bigAge.tokens[0].warn, true);
    assert.doesNotMatch(bigAge.tokens[0].title, /0 seconds/);

    const bogusExp = analyzeCompanionHeader('Expires', '2026');
    assert.equal(bogusExp.tokens[0].invalid, true);

    const bogusLm = analyzeCompanionHeader('Last-Modified', '12');
    assert.equal(bogusLm.tokens[0].invalid, true);

    const lowerEtag = analyzeCompanionHeader('ETag', 'w/"abc"');
    assert.equal(lowerEtag.tokens[0].invalid, true);
    assert.match(lowerEtag.tokens[0].detail, /case-sensitive/i);

    const emptyVary = analyzeCompanionHeader('Vary', '   ');
    assert.match(emptyVary.synthesis.summary, /Empty Vary/i);

    const acaoNull = analyzeCompanionHeader('Access-Control-Allow-Origin', 'null');
    assert.equal(acaoNull.tokens[0].warn, true);
    const acaoMulti = analyzeCompanionHeader('Access-Control-Allow-Origin', 'https://a.com, https://b.com');
    assert.equal(acaoMulti.tokens[0].invalid, true);
    const acaoSlash = analyzeCompanionHeader('Access-Control-Allow-Origin', 'https://example.com/');
    assert.equal(acaoSlash.tokens[0].invalid, true);

    // Newly supported companion headers
    assert.equal(analyzeCompanionHeader('X-Content-Type-Options', 'nosniff').tokens[0].invalid, false);
    assert.equal(analyzeCompanionHeader('X-Content-Type-Options', 'sniff').tokens[0].invalid, true);

    const rp = analyzeCompanionHeader('Referrer-Policy', 'no-referrer-when-downgrade, strict-origin-when-cross-origin');
    assert.equal(rp.tokens.length, 2);
    assert.match(rp.synthesis.summary, /strict-origin-when-cross-origin/);
    assert.equal(analyzeCompanionHeader('Referrer-Policy', 'unsafe-url').tokens[0].warn, true);

    const pp = analyzeCompanionHeader('Permissions-Policy', 'camera=(), geolocation=(self)');
    assert.equal(pp.tokens.length, 2);
    assert.match(pp.tokens[0].title, /camera: disabled/);

    assert.match(analyzeCompanionHeader('Cross-Origin-Opener-Policy', 'same-origin').tokens[0].title, /Isolates/i);
    assert.match(analyzeCompanionHeader('Cross-Origin-Embedder-Policy', 'require-corp').tokens[0].title, /CORP\/CORS/i);
    assert.match(analyzeCompanionHeader('Cross-Origin-Resource-Policy', 'same-origin').tokens[0].title, /Same-origin/i);

    assert.equal(analyzeCompanionHeader('Access-Control-Allow-Methods', 'GET, POST').tokens.length, 2);
    assert.match(analyzeCompanionHeader('Access-Control-Allow-Headers', '*').synthesis.note, /Authorization/);
    assert.equal(analyzeCompanionHeader('Access-Control-Expose-Headers', 'X-Request-Id').tokens.length, 1);
    assert.equal(analyzeCompanionHeader('Access-Control-Max-Age', '86400').tokens[0].warn, true);
    assert.match(analyzeCompanionHeader('Access-Control-Max-Age', '-1').tokens[0].title, /Disables preflight/i);

    const csd = analyzeCompanionHeader('Clear-Site-Data', '"cache", "cookies"');
    assert.equal(csd.tokens.length, 2);
    assert.equal(analyzeCompanionHeader('Clear-Site-Data', 'cache').tokens[0].invalid, true);
  });

  it('http-parser & interplay: auto-detects bare HSTS/CSP without Set-Cookie collision and flags HSTS duplicate, COOP+COEP, and CORS missing Vary: Origin', () => {
    assert.equal(parseRawHttpHeaders('includeSubDomains; max-age=63072000; preload').entries[0].name, 'strict-transport-security');
    assert.equal(parseRawHttpHeaders('max-age=63072000; includeSubDomains').entries[0].name, 'strict-transport-security');
    assert.equal(parseRawHttpHeaders("default-src 'self'; script-src 'self'").entries[0].name, 'content-security-policy');
    // Cookie named default-src=1 should still be Set-Cookie, not CSP
    assert.equal(parseRawHttpHeaders('default-src=1; Path=/; Secure').entries[0].name, 'set-cookie');

    const { entries } = parseRawHttpHeaders([
      'HTTP/2 200',
      'Cache-Control: public, max-age=3600',
      'Access-Control-Allow-Origin: https://app.example',
      'Strict-Transport-Security: max-age=31536000',
      'Strict-Transport-Security: max-age=63072000; includeSubDomains',
      'Cross-Origin-Opener-Policy: same-origin',
      'Cross-Origin-Embedder-Policy: require-corp',
      "Content-Security-Policy: default-src 'self'",
      "Content-Security-Policy: frame-ancestors 'none'",
    ].join('\n'));
    const interplay = analyzeResponseInterplay(entries);
    const secIds = interplay.byGroup.security.map((f) => f.ruleId);
    const corsIds = interplay.byGroup.cors.map((f) => f.ruleId);
    assert.ok(secIds.includes('http-interplay-hsts-duplicate'));
    assert.ok(secIds.includes('http-interplay-cross-origin-isolated'));
    assert.ok(secIds.includes('http-interplay-csp-multiple'));
    assert.ok(corsIds.includes('http-interplay-cors-missing-vary-origin'));
  });
});

describe('lib/rich-text', () => {
  it('color-codes Set-Cookie directives and prefixes in notes', () => {
    const { tokens } = parseSetCookieHeader('auth_token=abc123; Domain=.example.com; Max-Age=63072000; SameSite=None');
    const parts = tokenizeInlineDirectives(
      'Note: SameSite=None requires the Secure attribute or modern browsers will reject the cookie.',
      { family: 'set-cookie', tokens },
    );
    const directives = parts.filter((p) => p.type === 'directive');
    assert.deepEqual(directives, [
      { type: 'directive', text: 'SameSite=None', role: 'stale' },
      { type: 'directive', text: 'Secure', role: 'revalidate' },
    ]);

    const hostParts = tokenizeInlineDirectives(
      'Note: __Host- cookies must include Secure, set Path=/, omit Domain; otherwise browsers reject them.',
      { family: 'set-cookie', tokens: [] },
    );
    assert.deepEqual(
      hostParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: '__Host-', role: 'scope' },
        { type: 'directive', text: 'Secure', role: 'revalidate' },
        { type: 'directive', text: 'Path=/', role: 'scope' },
        { type: 'directive', text: 'Domain', role: 'scope' },
      ],
    );

    const dupParts = tokenizeInlineDirectives(
      'Note: Max-Age takes precedence over Expires in modern browsers; Expires is only a legacy fallback.',
      { family: 'set-cookie', tokens: [] },
    );
    assert.deepEqual(
      dupParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: 'Max-Age', role: 'freshness' },
        { type: 'directive', text: 'Expires', role: 'freshness' },
        { type: 'directive', text: 'Expires', role: 'freshness' },
      ],
    );

    // Must not partially highlight a cookie name containing the __Host- prefix
    const cookieNameParts = tokenizeInlineDirectives(
      'Note: "__Host-sid" looks like a session cookie but is missing HttpOnly.',
      { family: 'set-cookie', tokens: [] },
    );
    assert.deepEqual(
      cookieNameParts.filter((p) => p.type === 'directive'),
      [{ type: 'directive', text: 'HttpOnly', role: 'revalidate' }],
    );

    // Color-codes __Host-Http- and __Http- prefixes without partial matches on cookie names
    const httpPrefixParts = tokenizeInlineDirectives(
      '__Host-Http- cookies must include Secure, HttpOnly, set Path=/, omit Domain; __Http- cookies require Secure and HttpOnly; "__Host-Http-sid" and "__Http-sid" stay plain.',
      { family: 'set-cookie', tokens: [] },
    );
    assert.deepEqual(
      httpPrefixParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: '__Host-Http-', role: 'scope' },
        { type: 'directive', text: 'Secure', role: 'revalidate' },
        { type: 'directive', text: 'HttpOnly', role: 'revalidate' },
        { type: 'directive', text: 'Path=/', role: 'scope' },
        { type: 'directive', text: 'Domain', role: 'scope' },
        { type: 'directive', text: '__Http-', role: 'scope' },
        { type: 'directive', text: 'Secure', role: 'revalidate' },
        { type: 'directive', text: 'HttpOnly', role: 'revalidate' },
      ],
    );
  });

  it('color-codes HSTS directives in notes', () => {
    const parts = tokenizeInlineDirectives(
      'Note: Add max-age >= 31536000 and includeSubDomains to satisfy HSTS preload requirements.',
      { family: 'hsts', tokens: [] },
    );
    assert.deepEqual(
      parts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: 'max-age >= 31536000', role: 'freshness' },
        { type: 'directive', text: 'includeSubDomains', role: 'scope' },
        { type: 'directive', text: 'preload', role: 'revalidate' },
      ],
    );
  });

  it('color-codes CSP directives and keywords in notes', () => {
    const parts = tokenizeInlineDirectives(
      "Note: Replace 'unsafe-inline' and 'unsafe-eval' in script-src with nonces or hashes; add frame-ancestors 'none'.",
      { family: 'csp', tokens: [] },
    );
    assert.deepEqual(
      parts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: "'unsafe-inline'", role: 'restrict' },
        { type: 'directive', text: "'unsafe-eval'", role: 'restrict' },
        { type: 'directive', text: 'script-src', role: 'revalidate' },
        { type: 'directive', text: 'frame-ancestors', role: 'freshness' },
        { type: 'directive', text: "'none'", role: 'scope' },
      ],
    );
  });

  it('color-codes Cache-Control directives in companion notes', () => {
    const parts = tokenizeInlineDirectives(
      'Note: Expires is superseded whenever Cache-Control includes max-age or s-maxage.',
      { family: 'other', tokens: [] },
    );
    assert.deepEqual(
      parts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: 'max-age', role: 'freshness' },
        { type: 'directive', text: 's-maxage', role: 'freshness' },
      ],
    );
  });

  it('color-codes Trusted Types and report-sample tokens in CSP notes', () => {
    const parts = tokenizeInlineDirectives(
      "Note: Add require-trusted-types-for 'script' so trusted-types enforces DOM sinks; add 'report-sample' to script-src.",
      { family: 'csp', tokens: [] },
    );
    assert.deepEqual(
      parts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: 'require-trusted-types-for', role: 'revalidate' },
        { type: 'directive', text: "'script'", role: 'revalidate' },
        { type: 'directive', text: 'trusted-types', role: 'revalidate' },
        { type: 'directive', text: "'report-sample'", role: 'stale' },
        { type: 'directive', text: 'script-src', role: 'revalidate' },
      ],
    );
  });

  it('color-codes companion header directives in notes', () => {
    const rp = analyzeCompanionHeader('Referrer-Policy', 'unsafe-url');
    const rpParts = tokenizeInlineDirectives(rp.synthesis.note, {
      family: 'other',
      headerName: 'referrer-policy',
      tokens: rp.tokens,
    });
    assert.deepEqual(
      rpParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: 'unsafe-url', role: 'restrict' },
        { type: 'directive', text: 'strict-origin-when-cross-origin', role: 'revalidate' },
      ],
    );

    const coop = analyzeCompanionHeader('Cross-Origin-Opener-Policy', 'same-origin');
    const coopParts = tokenizeInlineDirectives(coop.synthesis.note, {
      family: 'other',
      headerName: 'cross-origin-opener-policy',
      tokens: coop.tokens,
    });
    assert.deepEqual(
      coopParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: 'same-origin', role: 'revalidate' },
        { type: 'directive', text: 'same-origin-allow-popups', role: 'scope' },
      ],
    );

    const dip = analyzeCompanionHeader('Document-Isolation-Policy', 'isolate-and-credentialless');
    const dipParts = tokenizeInlineDirectives(dip.synthesis.note, {
      family: 'other',
      headerName: 'document-isolation-policy',
      tokens: dip.tokens,
    });
    assert.deepEqual(
      dipParts.filter((p) => p.type === 'directive'),
      [{ type: 'directive', text: 'same-origin', role: 'revalidate' }],
    );

    const csd = analyzeCompanionHeader('Clear-Site-Data', '"cookies"');
    const csdParts = tokenizeInlineDirectives(csd.synthesis.note, {
      family: 'other',
      headerName: 'clear-site-data',
      tokens: csd.tokens,
    });
    assert.deepEqual(
      csdParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: '"storage"', role: 'scope' },
        { type: 'directive', text: '"cache"', role: 'freshness' },
      ],
    );

    const acao = analyzeCompanionHeader('Access-Control-Allow-Origin', 'null');
    const acaoParts = tokenizeInlineDirectives(acao.synthesis.note, {
      family: 'other',
      headerName: 'access-control-allow-origin',
      tokens: acao.tokens,
    });
    assert.deepEqual(
      acaoParts.filter((p) => p.type === 'directive'),
      [{ type: 'directive', text: 'null', role: 'restrict' }],
    );
    const varyStar = analyzeCompanionHeader('Vary', '*');
    const varyStarParts = tokenizeInlineDirectives(varyStar.synthesis.note, {
      family: 'other',
      headerName: 'vary',
      tokens: varyStar.tokens,
    });
    assert.deepEqual(
      varyStarParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: '*', role: 'restrict' },
        { type: 'directive', text: 'no-store', role: 'restrict' },
      ],
    );

    const varyHighCard = analyzeCompanionHeader('Vary', 'User-Agent, Cookie');
    const varyHighCardParts = tokenizeInlineDirectives(varyHighCard.synthesis.note, {
      family: 'other',
      headerName: 'vary',
      tokens: varyHighCard.tokens,
    });
    assert.deepEqual(
      varyHighCardParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: 'User-Agent', role: 'stale' },
        { type: 'directive', text: 'Cookie', role: 'stale' },
        { type: 'directive', text: 'Authorization', role: 'stale' },
      ],
    );

    const acah = analyzeCompanionHeader('Access-Control-Allow-Headers', '*');
    assert.ok(acah.synthesis.note && !/^Note that /i.test(acah.synthesis.note));
  });

  it('maps no-transform to restrict in Cache-Control fallback roles', () => {
    const parts = tokenizeInlineDirectives(
      'Note: no-transform prevents intermediaries from re-encoding the payload.',
      { family: 'cache-control', tokens: [] },
    );
    assert.deepEqual(
      parts.filter((p) => p.type === 'directive'),
      [{ type: 'directive', text: 'no-transform', role: 'restrict' }],
    );
  });

  it('color-codes directive names while preserving header names in interplay notes', () => {
    const parts = tokenizeInterplayMessage(
      "X-Frame-Options (DENY) conflicts with CSP frame-ancestors; align DENY with 'none' and SAMEORIGIN with 'self' for consistent legacy behavior.",
      ['X-Frame-Options', 'Content-Security-Policy'],
    );
    assert.deepEqual(
      parts.filter((p) => p.type !== 'text'),
      [
        { type: 'header', text: 'X-Frame-Options' },
        { type: 'directive', text: 'DENY', role: 'revalidate' },
        { type: 'header', text: 'CSP' },
        { type: 'directive', text: 'frame-ancestors', role: 'freshness' },
        { type: 'directive', text: 'DENY', role: 'revalidate' },
        { type: 'directive', text: "'none'", role: 'scope' },
        { type: 'directive', text: 'SAMEORIGIN', role: 'revalidate' },
        { type: 'directive', text: "'self'", role: 'scope' },
      ],
    );

    const coopCoepParts = tokenizeInterplayMessage(
      'COOP: same-origin combined with COEP enables cross-origin isolation.',
      ['Cross-Origin-Opener-Policy', 'Cross-Origin-Embedder-Policy'],
    );
    assert.deepEqual(
      coopCoepParts.filter((p) => p.type !== 'text'),
      [
        { type: 'header', text: 'COOP' },
        { type: 'directive', text: 'same-origin', role: 'revalidate' },
        { type: 'header', text: 'COEP' },
      ],
    );

    const wildcardParts = tokenizeInterplayMessage(
      'Vary: * contradicts Cache-Control; Access-Control-Allow-Credentials: true cannot combine with Access-Control-Allow-Origin: *.',
      ['Vary', 'Cache-Control', 'Access-Control-Allow-Origin', 'Access-Control-Allow-Credentials'],
    );
    assert.deepEqual(
      wildcardParts.filter((p) => p.type !== 'text'),
      [
        { type: 'header', text: 'Vary' },
        { type: 'directive', text: '*', role: 'restrict' },
        { type: 'header', text: 'Cache-Control' },
        { type: 'header', text: 'Access-Control-Allow-Credentials' },
        { type: 'directive', text: 'true', role: 'revalidate' },
        { type: 'header', text: 'Access-Control-Allow-Origin' },
        { type: 'directive', text: '*', role: 'restrict' },
      ],
    );

    const ccConflictParts = tokenizeInterplayMessage(
      'Multiple Cache-Control headers set conflicting stale-while-revalidate, stale-if-error, must-revalidate, proxy-revalidate, must-understand, immutable, and no-transform values.',
      ['Cache-Control'],
    );
    assert.deepEqual(
      ccConflictParts.filter((p) => p.type === 'directive'),
      [
        { type: 'directive', text: 'stale-while-revalidate', role: 'stale' },
        { type: 'directive', text: 'stale-if-error', role: 'stale' },
        { type: 'directive', text: 'must-revalidate', role: 'revalidate' },
        { type: 'directive', text: 'proxy-revalidate', role: 'revalidate' },
        { type: 'directive', text: 'must-understand', role: 'revalidate' },
        { type: 'directive', text: 'immutable', role: 'freshness' },
        { type: 'directive', text: 'no-transform', role: 'restrict' },
      ],
    );
  });

  it('attaches multi-token indices on buildCookieMatrix rows when multiple tokens contribute', () => {
    const chips = parseSetCookieHeader('__Host-sid=abc; Path=/; Secure; SameSite=None; Partitioned');
    markSetCookieDiagnostics(chips.tokens);
    const chipsMatrix = buildCookieMatrix(chips.tokens);
    const scopeRow = chipsMatrix.find((r) => r.label === 'Scope');
    const crossSiteRow = chipsMatrix.find((r) => r.label === 'Cross-site');
    assert.equal(scopeRow.tokenIndex, 1);
    assert.deepEqual(scopeRow.indices, [1, 0]);
    assert.equal(crossSiteRow.tokenIndex, 3);
    assert.deepEqual(crossSiteRow.indices, [3, 4]);

    const domainPath = parseSetCookieHeader('prefs=1; Domain=.example.com; Path=/app; Secure');
    markSetCookieDiagnostics(domainPath.tokens);
    const dpMatrix = buildCookieMatrix(domainPath.tokens);
    const dpScope = dpMatrix.find((r) => r.label === 'Scope');
    assert.equal(dpScope.tokenIndex, 1);
    assert.deepEqual(dpScope.indices, [1, 2]);
  });
});

describe('MWG audit alignment', () => {
  it('Set-Cookie: warns on unpartitioned SameSite=None, describes __Host- as host-locked, and advises explicit SameSite=Lax', () => {
    const unpart = parseSetCookieHeader('id=123; Path=/; Secure; SameSite=None');
    const unpartDiag = markSetCookieDiagnostics(unpart.tokens);
    assert.ok(unpartDiag.notes.some((n) => n.code === 'samesite-none-unpartitioned'));
    assert.equal(unpart.tokens[3].warn, true);
    assert.match(unpart.tokens[3].detail, /Partitioned/i);

    const chips = parseSetCookieHeader('id=123; Path=/; Secure; SameSite=None; Partitioned');
    const chipsDiag = markSetCookieDiagnostics(chips.tokens);
    assert.ok(!chipsDiag.notes.some((n) => n.code === 'samesite-none-unpartitioned'));

    const host = parseSetCookieHeader('__Host-sid=a1b2; Path=/; Secure; HttpOnly; SameSite=Lax');
    const hostSyn = synthesizeSetCookie(host.tokens, markSetCookieDiagnostics(host.tokens));
    assert.match(hostSyn.bestFor, /single HTTPS host/i);
    assert.doesNotMatch(hostSyn.bestFor, /single HTTPS origin/i);

    const omittedSameSite = parseSetCookieHeader('prefs=dark; Path=/; Secure');
    const omittedSyn = synthesizeSetCookie(omittedSameSite.tokens, markSetCookieDiagnostics(omittedSameSite.tokens));
    const omittedMatrix = buildCookieMatrix(omittedSameSite.tokens);
    assert.match(omittedSyn.summary, /set SameSite=Lax explicitly/i);
    assert.match(omittedMatrix.find((r) => r.label === 'Cross-site').value, /set SameSite=Lax explicitly/i);
  });

  it('CSP: flags script host allowlists without strict-dynamic, explains report-sample, handles Trusted Types edge cases, and checks Report-Only reporting', () => {
    const hostAllowlist = analyzeCspHeader(
      'Content-Security-Policy',
      "script-src 'self' https://cdn.example.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    );
    assert.equal(hostAllowlist.tokens[0].warn, true);
    assert.match(hostAllowlist.tokens[0].detail, /open redirects|JSONP/i);
    assert.match(hostAllowlist.synthesis.note, /strict-dynamic/i);

    const nonceWithHost = analyzeCspHeader(
      'Content-Security-Policy',
      "script-src 'nonce-abc' https://cdn.example.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    );
    assert.equal(nonceWithHost.tokens[0].warn, true);
    assert.match(nonceWithHost.tokens[0].detail, /strict-dynamic/i);

    const reportSample = analyzeCspHeader(
      'Content-Security-Policy',
      "script-src 'nonce-abc' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'"
    );
    assert.equal(reportSample.tokens[0].warn, false);
    assert.match(reportSample.tokens[0].detail, /40 characters/i);
    assert.equal(reportSample.synthesis.note, null);

    const reportSampleOnly = analyzeCspHeader('Content-Security-Policy', "script-src 'report-sample'");
    assert.equal(reportSampleOnly.tokens[0].warn, true);
    assert.match(reportSampleOnly.tokens[0].title, /blocks all/i);

    const ttWildcard = analyzeCspHeader(
      'Content-Security-Policy',
      "default-src 'self'; trusted-types *; frame-ancestors 'none'; object-src 'none'"
    );
    assert.equal(ttWildcard.tokens[1].warn, true);
    assert.equal(ttWildcard.tokens[1].role, 'restrict');
    assert.match(ttWildcard.synthesis.note, /require-trusted-types-for 'script'/i);

    const ttNone = analyzeCspHeader('Content-Security-Policy', "trusted-types 'none'");
    assert.match(ttNone.tokens[0].title, /no policies allowed/i);

    const roNoReport = analyzeCspHeader('Content-Security-Policy-Report-Only', "script-src 'nonce-abc' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    assert.match(roNoReport.synthesis.note, /Reporting-Endpoints/i);

    // Report-Only warns on sandbox & upgrade-insecure-requests as ignored, keeps frame-ancestors evaluated for reporting
    const roIgnored = analyzeCspHeader(
      'Content-Security-Policy-Report-Only',
      "script-src 'self'; object-src 'none'; frame-ancestors 'none'; sandbox; upgrade-insecure-requests; report-to csp-endpoint"
    );
    const roSandbox = roIgnored.tokens.find((t) => t.directive === 'sandbox');
    const roUpgrade = roIgnored.tokens.find((t) => t.directive === 'upgrade-insecure-requests');
    const roFrame = roIgnored.tokens.find((t) => t.directive === 'frame-ancestors');
    const roScript = roIgnored.tokens.find((t) => t.directive === 'script-src');
    assert.equal(roSandbox.warn, true);
    assert.match(roSandbox.title, /ignored in Report-Only/i);
    assert.match(roSandbox.detail, /ignore sandbox/i);
    assert.equal(roUpgrade.warn, true);
    assert.match(roUpgrade.title, /ignored in Report-Only/i);
    assert.match(roUpgrade.detail, /ignore upgrade-insecure-requests/i);
    assert.equal(roFrame.warn, false);
    assert.doesNotMatch(roFrame.title, /ignored/i);
    assert.match(roFrame.detail, /Reports violations/i);
    assert.doesNotMatch(roScript.detail, /Blocks inline scripts/i);
    assert.match(roScript.detail, /Reports violations/i);
    assert.doesNotMatch(roIgnored.synthesis.summary, /blocks inline scripts/i);
    assert.match(roIgnored.synthesis.summary, /report(?:s|ing) violations/i);
    assert.match(roIgnored.synthesis.note, /sandbox is ignored/i);
    assert.match(roIgnored.synthesis.note, /upgrade-insecure-requests is ignored/i);

    // Rich-text color-coding covers sandbox and upgrade-insecure-requests in Report-Only notes
    const roNoteParts = tokenizeInlineDirectives(roIgnored.synthesis.note, {
      family: 'csp',
      tokens: roIgnored.tokens,
    }).filter((p) => p.type === 'directive');
    assert.ok(roNoteParts.some((p) => p.text.toLowerCase() === 'sandbox' && p.role === 'freshness'));
    assert.ok(roNoteParts.some((p) => p.text === 'upgrade-insecure-requests' && p.role === 'freshness'));

    // Enforced CSP does NOT mark sandbox or upgrade-insecure-requests as ignored
    const enforced = analyzeCspHeader('Content-Security-Policy', "sandbox; upgrade-insecure-requests; frame-ancestors 'none'");
    assert.equal(enforced.tokens[0].warn, false);
    assert.equal(enforced.tokens[1].warn, false);
    assert.match(enforced.tokens[2].detail, /Prevents any site/i);
  });

  it('Companions & http-parser: supports Reporting-Endpoints, COOP/COEP Report-Only, Document-Isolation-Policy, Document-Policy, and updated Clear-Site-Data / Permissions-Policy / CORP / COOP notes', () => {
    for (const h of [
      'Reporting-Endpoints',
      'Cross-Origin-Opener-Policy-Report-Only',
      'Cross-Origin-Embedder-Policy-Report-Only',
      'Document-Isolation-Policy',
      'Document-Policy',
      'Document-Policy-Report-Only',
    ]) {
      assert.equal(classifyHeaderGroup(h), 'security', `expected security group for ${h}`);
    }

    const rep = analyzeCompanionHeader('Reporting-Endpoints', 'default="https://reports.example/default", csp="https://reports.example/csp"');
    assert.equal(rep.tokens.length, 2);
    assert.equal(rep.tokens[0].invalid, false);
    assert.match(rep.tokens[0].detail, /deprecation and crash reports/i);
    assert.equal(rep.synthesis.note, null);

    const repBad = analyzeCompanionHeader('Reporting-Endpoints', 'csp=https://reports.example/csp');
    assert.equal(repBad.tokens[0].invalid, true);

    const coopSame = analyzeCompanionHeader('Cross-Origin-Opener-Policy', 'same-origin');
    assert.match(coopSame.synthesis.note, /OAuth|payment/i);
    const coopPopups = analyzeCompanionHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    assert.match(coopPopups.tokens[0].detail, /severing window\.opener from cross-origin pages/i);
    const coopRo = analyzeCompanionHeader('Cross-Origin-Opener-Policy-Report-Only', 'same-origin');
    assert.match(coopRo.synthesis.summary, /Report-only COOP/i);
    const coepRo = analyzeCompanionHeader('Cross-Origin-Embedder-Policy-Report-Only', 'require-corp');
    assert.match(coepRo.synthesis.summary, /Report-only COEP/i);

    const corpSite = analyzeCompanionHeader('Cross-Origin-Resource-Policy', 'same-site');
    assert.match(corpSite.tokens[0].detail, /same-scheme|eTLD\+1/i);

    const dip = analyzeCompanionHeader('Document-Isolation-Policy', 'isolate-and-credentialless');
    assert.equal(dip.tokens[0].invalid, false);
    assert.match(dip.tokens[0].detail, /SharedArrayBuffer/i);
    assert.match(dip.synthesis.note, /Chrome\/Edge 137\+/i);

    const dpRo = analyzeCompanionHeader('Document-Policy-Report-Only', 'document-write=?0');
    assert.match(dpRo.synthesis.summary, /Report-only Document-Policy/i);

    const csdCookies = analyzeCompanionHeader('Clear-Site-Data', '"cookies"');
    assert.match(csdCookies.synthesis.note, /"storage"/);
    assert.match(csdCookies.synthesis.note, /"cache"/);
    const csdAll = analyzeCompanionHeader('Clear-Site-Data', '"*"');
    assert.match(csdAll.tokens[0].detail, /client hints/i);
    assert.match(csdAll.synthesis.note, /subresource/i);

    const csdCanonical = analyzeCompanionHeader('Clear-Site-Data', '"cache", "cookies", "storage", "executionContexts", "clientHints"');
    assert.equal(csdCanonical.tokens.every((t) => !t.invalid && !t.warn), true);

    const csdWrongCase = analyzeCompanionHeader('Clear-Site-Data', '"executioncontexts", "Cache", "clienthints"');
    assert.equal(csdWrongCase.tokens.every((t) => t.invalid), true);
    assert.match(csdWrongCase.tokens[0].detail, /"executionContexts"/);
    assert.match(csdWrongCase.tokens[1].detail, /"cache"/);
    assert.match(csdWrongCase.tokens[2].detail, /"clientHints"/);
    assert.match(csdWrongCase.synthesis.note, /case-sensitive/i);
    assert.match(csdWrongCase.synthesis.summary, /incorrectly cased/i);

    const csdUnquoted = analyzeCompanionHeader('Clear-Site-Data', 'executioncontexts');
    assert.equal(csdUnquoted.tokens[0].invalid, true);
    assert.match(csdUnquoted.tokens[0].detail, /"executionContexts"/);

    const ppSelf = analyzeCompanionHeader('Permissions-Policy', 'geolocation=self, camera=()');
    assert.match(ppSelf.tokens[0].title, /same origin only/i);
    assert.match(ppSelf.synthesis.note, /allow attribute/i);
  });

  it('Interplay: flags X-Frame-Options conflict with cross-origin frame-ancestors (across multiple CSPs) and missing/unknown Reporting-Endpoints', () => {
    const crossOriginFrame = parseRawHttpHeaders([
      "Content-Security-Policy: default-src 'self'",
      "Content-Security-Policy: frame-ancestors 'self' https://trusted-partner.example",
      'X-Frame-Options: SAMEORIGIN',
    ].join('\n')).entries;
    const res1 = analyzeResponseInterplay(crossOriginFrame);
    assert.ok(res1.byGroup.security.some((f) => f.ruleId === 'http-interplay-xfo-blocks-frame-ancestors' && f.severity === 'warning'));

    const mismatchFrame = parseRawHttpHeaders([
      "Content-Security-Policy: frame-ancestors 'none'",
      'X-Frame-Options: SAMEORIGIN',
    ].join('\n')).entries;
    const res2 = analyzeResponseInterplay(mismatchFrame);
    assert.ok(res2.byGroup.security.some((f) => f.ruleId === 'http-interplay-xfo-csp-mismatch' && f.severity === 'warning'));

    const alignedFrame = parseRawHttpHeaders([
      "Content-Security-Policy: frame-ancestors 'none'",
      'X-Frame-Options: DENY',
    ].join('\n')).entries;
    const res3 = analyzeResponseInterplay(alignedFrame);
    assert.ok(res3.byGroup.security.some((f) => f.ruleId === 'http-interplay-csp-supersedes-xfo' && f.severity === 'info'));

    const missingEndpoints = parseRawHttpHeaders([
      "Content-Security-Policy-Report-Only: script-src 'nonce-abc' 'strict-dynamic'; report-to main-endpoint",
      'X-Content-Type-Options: nosniff',
    ].join('\n')).entries;
    const res4 = analyzeResponseInterplay(missingEndpoints);
    assert.ok(res4.byGroup.security.some((f) => f.ruleId === 'http-interplay-report-to-missing-endpoints'));

    const unknownEndpoint = parseRawHttpHeaders([
      'Reporting-Endpoints: default="https://reports.example/default"',
      "Content-Security-Policy: default-src 'self'; report-to main-endpoint",
    ].join('\n')).entries;
    const res5 = analyzeResponseInterplay(unknownEndpoint);
    assert.ok(res5.byGroup.security.some((f) => f.ruleId === 'http-interplay-report-to-unknown-endpoint'));

    const matchingEndpoint = parseRawHttpHeaders([
      'Reporting-Endpoints: main-endpoint="https://reports.example/main"',
      "Content-Security-Policy: default-src 'self'; report-to main-endpoint",
    ].join('\n')).entries;
    const res6 = analyzeResponseInterplay(matchingEndpoint);
    assert.ok(!res6.byGroup.security.some((f) => f.ruleId.startsWith('http-interplay-report-to-')));
  });

  it('Random banks: CSP_BANK, HSTS_BANK, SET_COOKIE_BANK, and COMPANION_BANKS are deduplicated and analyze cleanly', () => {
    assert.ok(CSP_BANK.length >= 10);
    assert.equal(new Set(CSP_BANK).size, CSP_BANK.length);
    for (const raw of CSP_BANK) {
      const res = analyzeCspHeader('Content-Security-Policy', raw);
      assert.ok(res.tokens.length >= 1);
      assert.ok(res.synthesis.summary.length > 0);
    }
    assert.ok(CSP_BANK.some((v) => v.includes("'sha256-")));
    assert.ok(CSP_BANK.some((v) => v.includes('trusted-types')));
    assert.ok(CSP_BANK.some((v) => v.includes('https://cdn.example.com')));

    assert.ok(HSTS_BANK.length >= 8);
    assert.equal(new Set(HSTS_BANK).size, HSTS_BANK.length);
    for (const raw of HSTS_BANK) {
      const res = analyzeHstsHeader(raw);
      assert.ok(res.tokens.length >= 1);
      assert.ok(res.synthesis.summary.length > 0);
    }

    assert.equal(new Set(SET_COOKIE_BANK).size, SET_COOKIE_BANK.length);
    assert.ok(SET_COOKIE_BANK.some((v) => v.includes('__Host-session_id=')));
    assert.ok(SET_COOKIE_BANK.some((v) => v.includes('__Secure-sid=')));

    for (const [headerName, bank] of Object.entries(COMPANION_BANKS)) {
      assert.ok(bank.length >= 3, `expected at least 3 examples for ${headerName}`);
      assert.equal(new Set(bank).size, bank.length, `duplicate entry in ${headerName}`);
      for (const raw of bank) {
        const res = analyzeCompanionHeader(canonicalHeaderName(headerName), raw);
        assert.ok(res.tokens.length >= 1, `expected tokens for ${headerName}: ${raw}`);
        assert.ok(res.synthesis.summary.length > 0, `expected summary for ${headerName}: ${raw}`);
      }
    }
  });

  it('MWG citations: attaches verified Modern Web Guidance source metadata where applicable', () => {
    const hstsShort = analyzeHstsHeader('max-age=300');
    assert.match(hstsShort.synthesis.bestFor, /Testing HTTPS enforcement safely/i);
    assert.equal(hstsShort.synthesis.bestForSource?.label, 'Modern Web Guidance');
    assert.equal(hstsShort.synthesis.bestForSource?.url, 'https://developer.chrome.com/docs/modern-web-guidance/guides/security/security#http_strict_transport_security_hsts');
    assert.equal(hstsShort.synthesis.noteSource?.id, 'mwg-hsts');

    const hstsPreload = analyzeHstsHeader('max-age=63072000; includeSubDomains; preload');
    assert.equal(hstsPreload.synthesis.bestForSource?.id, 'mwg-hsts');
    assert.equal(hstsPreload.synthesis.noteSource, null);

    const hstsDisable = analyzeHstsHeader('max-age=0');
    assert.equal(hstsDisable.synthesis.bestForSource, undefined);

    const cspStrict = analyzeCspHeader(
      'Content-Security-Policy',
      "script-src 'nonce-abc' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'"
    );
    assert.equal(cspStrict.synthesis.bestForSource?.id, 'mwg-csp');
    assert.equal(cspStrict.synthesis.noteSource, null);

    const cspRo = analyzeCspHeader(
      'Content-Security-Policy-Report-Only',
      "script-src 'nonce-abc' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'"
    );
    assert.equal(cspRo.synthesis.bestForSource?.id, 'mwg-report-only');
    assert.equal(cspRo.synthesis.noteSource?.id, 'mwg-report-only');

    const cspAllowlist = analyzeCspHeader(
      'Content-Security-Policy',
      "script-src 'self' https://cdn.example.com"
    );
    assert.equal(cspAllowlist.synthesis.noteSource?.id, 'mwg-csp');

    const hostCookie = parseSetCookieHeader('__Host-sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax');
    const hostCookieSyn = synthesizeSetCookie(hostCookie.tokens, markSetCookieDiagnostics(hostCookie.tokens));
    assert.equal(hostCookieSyn.bestForSource?.id, 'mwg-cookies');

    const unpartCookie = parseSetCookieHeader('id=abc; Path=/; Secure; SameSite=None');
    const unpartCookieSyn = synthesizeSetCookie(unpartCookie.tokens, markSetCookieDiagnostics(unpartCookie.tokens));
    assert.equal(unpartCookieSyn.noteSource?.id, 'mwg-cookies');

    const csdCache = analyzeCompanionHeader('Clear-Site-Data', '"cookies", "storage", "cache"');
    assert.equal(csdCache.synthesis.bestForSource?.id, 'mwg-clear-site-data');
    assert.equal(csdCache.synthesis.noteSource?.id, 'mwg-privacy-clear-site-data');
    assert.equal(csdCache.synthesis.noteSource?.url, 'https://developer.chrome.com/docs/modern-web-guidance/guides/privacy/privacy#2_transparency_and_trust');

    const csdCookies = analyzeCompanionHeader('Clear-Site-Data', '"cookies"');
    assert.equal(csdCookies.synthesis.noteSource?.id, 'mwg-clear-site-data');

    const xcto = analyzeCompanionHeader('X-Content-Type-Options', 'nosniff');
    assert.equal(xcto.synthesis.bestForSource?.id, 'mwg-xcto');

    const xctoInvalid = analyzeCompanionHeader('X-Content-Type-Options', 'invalid');
    assert.equal(xctoInvalid.synthesis.bestForSource, null);

    const coopSame = analyzeCompanionHeader('Cross-Origin-Opener-Policy', 'same-origin');
    assert.equal(coopSame.synthesis.noteSource?.id, 'mwg-coop');

    const rpUnsafe = analyzeCompanionHeader('Referrer-Policy', 'unsafe-url');
    assert.equal(rpUnsafe.synthesis.noteSource?.id, 'mwg-referrer-policy');

    const pp = analyzeCompanionHeader('Permissions-Policy', 'camera=()');
    assert.equal(pp.synthesis.bestForSource?.id, 'mwg-permissions-policy');

    const dip = analyzeCompanionHeader('Document-Isolation-Policy', 'isolate-and-credentialless');
    assert.equal(dip.synthesis.noteSource?.id, 'mwg-cross-origin-isolation');

    const rep = analyzeCompanionHeader('Reporting-Endpoints', 'csp="https://reports.example/csp"');
    assert.equal(rep.synthesis.bestForSource?.id, 'mwg-report-only');
    assert.equal(rep.synthesis.noteSource?.id, 'mwg-report-only');

    const repDefault = analyzeCompanionHeader('Reporting-Endpoints', 'default="https://reports.example/default"');
    assert.equal(repDefault.synthesis.bestForSource?.id, 'mwg-report-only');
    assert.equal(repDefault.synthesis.noteSource, null);

    const dpRo = analyzeCompanionHeader('Document-Policy-Report-Only', 'document-write=?0');
    assert.equal(dpRo.synthesis.bestForSource?.id, 'mwg-report-only');

    const dpEnforced = analyzeCompanionHeader('Document-Policy', 'document-write=?0');
    assert.equal(dpEnforced.synthesis.bestForSource, null);

    const frameMismatch = parseRawHttpHeaders([
      "Content-Security-Policy: frame-ancestors 'none'",
      'X-Frame-Options: SAMEORIGIN',
    ].join('\n')).entries;
    const interplayRes = analyzeResponseInterplay(frameMismatch);
    const mismatchFinding = interplayRes.byGroup.security.find((f) => f.ruleId === 'http-interplay-xfo-csp-mismatch');
    assert.equal(mismatchFinding?.source?.id, 'mwg-clickjacking');

    const corsConflict = parseRawHttpHeaders([
      'Access-Control-Allow-Origin: *',
      'Access-Control-Allow-Credentials: true',
    ].join('\n')).entries;
    const corsRes = analyzeResponseInterplay(corsConflict);
    const corsFinding = corsRes.byGroup.cors.find((f) => f.ruleId === 'http-interplay-cors-credentials-wildcard');
    assert.equal(corsFinding?.source?.id, 'mwg-cors');

    const ageConflict = parseRawHttpHeaders([
      'Cache-Control: public, max-age=60',
      'Age: 120',
    ].join('\n')).entries;
    const ageRes = analyzeResponseInterplay(ageConflict);
    const ageFinding = ageRes.byGroup.caching.find((f) => f.ruleId === 'http-interplay-age-exceeds-ttl');
    assert.equal(ageFinding?.source, undefined);

    // Regression: truncated non-MWG notes must not carry a dangling noteSource
    const cspTruncated = analyzeCspHeader(
      'Content-Security-Policy-Report-Only',
      "sandbox; upgrade-insecure-requests; script-src 'self', script-src 'self'"
    );
    assert.equal(cspTruncated.synthesis.noteSource, null);

    const hstsTruncated = analyzeHstsHeader('max-age=300; max-age=300; includeSubDomains=true');
    assert.equal(hstsTruncated.synthesis.noteSource, null);

    // Regression: first-party Set-Cookie without explicit SameSite does not cite #13_secure_cookies on bestFor
    const cookieNoSameSite = parseSetCookieHeader('sid=abc; Path=/; Secure; HttpOnly');
    const cookieNoSameSiteSyn = synthesizeSetCookie(cookieNoSameSite.tokens, markSetCookieDiagnostics(cookieNoSameSite.tokens));
    assert.equal(cookieNoSameSiteSyn.bestForSource, null);
  });
});

describe('lib/headers unified registry and analysis pipeline', () => {
  it('resolves aliases and exposes symmetric descriptor metadata', () => {
    assert.equal(resolveHeaderName('CSP'), 'content-security-policy');
    assert.equal(resolveHeaderName(' hsts '), 'strict-transport-security');
    assert.equal(resolveHeaderName(''), 'cache-control');
    assert.equal(resolveHeaderName('toString'), 'tostring');

    const cspDesc = getHeaderDescriptor('csp');
    assert.equal(cspDesc.family, 'csp');
    assert.equal(cspDesc.canonical, 'Content-Security-Policy');
    assert.equal(cspDesc.routePath, '/csp');
    assert.equal(cspDesc.delimiter, '; ');
    assert.ok(cspDesc.presets.length > 0);
    assert.ok(cspDesc.bank.length > 0);

    const cdnDesc = getHeaderDescriptor('surrogate-control');
    assert.equal(cdnDesc.family, 'cache-control');
    assert.equal(cdnDesc.delimiter, ', ');
    assert.deepEqual(cdnDesc.cacheControlOptions, { scope: 'cdn', headerName: 'surrogate-control' });

    const roCompanion = getHeaderDescriptor('cross-origin-opener-policy-report-only');
    assert.equal(roCompanion.family, 'other');
    assert.ok(Array.isArray(roCompanion.bank) && roCompanion.bank.length > 0);

    for (const [pathKey, headerKey] of Object.entries(PATH_TO_HEADER)) {
      assert.ok(pathKey.startsWith('/'));
      assert.ok(Object.hasOwn(HEADER_DEFAULTS, headerKey));
    }
    assert.equal(HEADER_TO_PATH[HEADER_ALIASES.csp], '/csp');
    assert.equal(HEADER_TO_PATH[HEADER_ALIASES.hsts], '/hsts');
  });

  it('analyzes all header families into a uniform plate model with opt-in redaction', () => {
    const cc = analyzeHeader('cache-control', 'public, max-age=3600');
    assert.equal(cc.family, 'cache-control');
    assert.equal(cc.canonical, 'Cache-Control');
    assert.equal(cc.delimiter, ', ');
    assert.ok(Array.isArray(cc.timeline) && cc.timeline.length > 0);
    assert.equal(cc.cookieMatrix, null);

    const rawCookie = '__Host-sid=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc123; Path=/; Secure; HttpOnly; SameSite=Lax';
    const liveCookie = analyzeHeader('set-cookie', rawCookie);
    assert.equal(liveCookie.family, 'set-cookie');
    assert.equal(liveCookie.value, rawCookie);
    assert.ok(liveCookie.cookieMatrix);

    const safeCookie = analyzeHeader('set-cookie', rawCookie, { redact: true });
    assert.notEqual(safeCookie.value, rawCookie);
    assert.match(safeCookie.value, /<redacted>/);

    const csp = analyzeHeader('csp', "default-src 'self'");
    assert.equal(csp.family, 'csp');
    assert.equal(csp.canonical, 'Content-Security-Policy');
    assert.equal(csp.delimiter, '; ');

    const hsts = analyzeHeader('hsts', 'max-age=63072000; includeSubDomains; preload');
    assert.equal(hsts.family, 'hsts');
    assert.equal(hsts.canonical, 'Strict-Transport-Security');
    assert.equal(hsts.delimiter, '; ');

    const vary = analyzeHeader('vary', 'Accept-Encoding');
    assert.equal(vary.family, 'other');
    assert.equal(vary.canonical, 'Vary');
    assert.equal(vary.delimiter, ', ');
  });

  it('keeps lib/rich-text roles in lockstep with analyzer canonical role tables', () => {
    for (const [directive, expectedRole] of Object.entries(CACHE_CONTROL_DIRECTIVE_ROLES)) {
      const parts = tokenizeInlineDirectives(`Use ${directive} here.`, { family: 'cache-control', tokens: [] });
      assert.deepEqual(
        parts.filter((p) => p.type === 'directive'),
        [{ type: 'directive', text: directive, role: expectedRole }],
        `Cache-Control directive ${directive} should highlight with ${expectedRole}`
      );
    }

    for (const [directive, expectedRole] of Object.entries(CSP_DIRECTIVE_ROLES)) {
      const parts = tokenizeInlineDirectives(`Set ${directive} properly.`, { family: 'csp', tokens: [] });
      assert.deepEqual(
        parts.filter((p) => p.type === 'directive'),
        [{ type: 'directive', text: directive, role: expectedRole }],
        `CSP directive ${directive} should highlight with ${expectedRole}`
      );
    }

    for (const [headerName, roleMap] of Object.entries(COMPANION_DIRECTIVE_ROLES)) {
      for (const [token, expectedRole] of Object.entries(roleMap)) {
        const parts = tokenizeInlineDirectives(`Prefer ${token} here.`, { family: 'other', headerName, tokens: [] });
        assert.deepEqual(
          parts.filter((p) => p.type === 'directive'),
          [{ type: 'directive', text: token, role: expectedRole }],
          `Companion ${headerName} token ${token} should highlight with ${expectedRole}`
        );
      }
    }
  });
});

describe('lib/url-state and lib/session-state', () => {
  it('round-trips single-header and multi-header URLs with redaction and alias resolution', () => {
    const encoded = encodeBase64Url('HTTP/2 200\ncache-control: no-store');
    assert.equal(decodeBase64Url(encoded), 'HTTP/2 200\ncache-control: no-store');

    const { url: cookieUrl, redacted } = buildAppUrl('https://headers.rviscomi.dev', {
      mode: 'single',
      entries: [{
        name: 'set-cookie',
        canonicalName: 'Set-Cookie',
        value: '__Host-sid=eyJhbGciOiJIUzI1NiJ9.supersecret123; Path=/; Secure',
      }],
    });
    assert.equal(redacted, true);
    assert.equal(cookieUrl.pathname, '/set-cookie');
    assert.doesNotMatch(cookieUrl.toString(), /supersecret123/);

    const parsedCookie = parseAppUrl(cookieUrl);
    assert.equal(parsedCookie.kind, 'single');
    assert.equal(parsedCookie.headerName, 'set-cookie');
    assert.match(parsedCookie.value, /<redacted>/);

    const parsedAlias = parseAppUrl('https://headers.rviscomi.dev/?h=csp');
    assert.equal(parsedAlias.kind, 'single');
    assert.equal(parsedAlias.headerName, 'content-security-policy');
    assert.equal(parsedAlias.value, HEADER_DEFAULTS['content-security-policy']);

    const { url: multiUrl, redacted: multiRedacted } = buildAppUrl('https://headers.rviscomi.dev', {
      mode: 'multi',
      activeGroup: 'security',
      statusLine: 'HTTP/2 200',
      entries: [
        { name: 'authorization', canonicalName: 'Authorization', value: 'Bearer secret-token-999' },
        { name: 'strict-transport-security', canonicalName: 'Strict-Transport-Security', value: 'max-age=63072000' },
      ],
    });
    assert.equal(multiRedacted, true);
    const parsedMulti = parseAppUrl(multiUrl);
    assert.equal(parsedMulti.kind, 'multi');
    assert.equal(parsedMulti.group, 'security');
    assert.doesNotMatch(parsedMulti.raw, /secret-token-999/);
    assert.match(parsedMulti.raw, /<redacted>/);

    assert.equal(parseAppUrl('https://headers.rviscomi.dev/#b=%%%invalid%%%').kind, 'multi-invalid');
    assert.equal(parseAppUrl('https://headers.rviscomi.dev/').kind, 'default');
  });

  it('tracks per-entry undo/redo history with time-window coalescing', () => {
    let clock = 1000;
    const store = createEntryHistoryStore({ coalesceMs: 400, maxHistory: 3, now: () => clock });

    store.record('e1', 'public', { anchor: 6, focus: 6 });
    clock = 1100;
    store.record('e1', 'public, m', { anchor: 9, focus: 9 }, { coalesce: true });
    clock = 1250;
    store.record('e1', 'public, max-age=60', { anchor: 18, focus: 18 }, { coalesce: true });

    // Coalesced typing collapses into a single undo step back to 'public'
    assert.equal(store.undo('e1')?.value, 'public');
    assert.equal(store.undo('e1'), null);
    assert.equal(store.redo('e1')?.value, 'public, max-age=60');
    assert.equal(store.redo('e1'), null);

    // Separate entry has isolated history
    store.record('e2', 'no-store', { anchor: 8, focus: 8 });
    assert.equal(store.peek('e2')?.value, 'no-store');
    assert.equal(store.peek('e1')?.value, 'public, max-age=60');
  });
});

describe('lib/bracket-layout and plate note suppression', () => {
  it('resolves overlapping bracket columns without exceeding container bounds', () => {
    const cols = resolveColumnPlacements(
      [
        { width: 200, idealLeft: 100 },
        { width: 200, idealLeft: 120 },
        { width: 200, idealLeft: 500 },
      ],
      700,
      20
    );
    assert.equal(cols[0].left, 60);
    assert.equal(cols[1].left, 280);
    assert.equal(cols[2].left, 500);

    // Right-edge overflow pushes columns back left while preserving gap
    const pushed = resolveColumnPlacements(
      [
        { width: 200, idealLeft: 400 },
        { width: 200, idealLeft: 450 },
      ],
      500,
      20
    );
    assert.equal(pushed[1].left, 300);
    assert.equal(pushed[0].left, 80);

    // clampLeft: false exposes negative left when columns cannot fit
    const overflow = resolveColumnPlacements(
      [
        { width: 200, idealLeft: 0 },
        { width: 200, idealLeft: 100 },
      ],
      350,
      20,
      { clampLeft: false }
    );
    assert.ok(overflow[0].left < 0);
  });

  it('suppresses duplicate Vary shared-cache note when Cache-Control is present in the same response', () => {
    const varyEntry = { name: 'vary' };
    const ccEntry = { name: 'cache-control' };
    const note = { note: 'Vary: User-Agent fragments shared caches.' };
    assert.equal(shouldSuppressPlateNote(varyEntry, [ccEntry, varyEntry], note), true);
    assert.equal(shouldSuppressPlateNote(varyEntry, [varyEntry], note), false);
    assert.equal(shouldSuppressPlateNote(ccEntry, [ccEntry, varyEntry], note), false);
  });
});

describe('lib/http-parser extended capture formats and validation', () => {
  it('parses HTTP/2 pseudo-headers from Chrome DevTools and curl -v transcripts', () => {
    const devToolsRaw = [
      ':status: 200',
      ':authority: headers.rviscomi.dev',
      'cache-control: public, max-age=300',
      'x-content-type-options: nosniff',
    ].join('\n');
    const dt = parseRawHttpHeaders(devToolsRaw);
    assert.equal(dt.mode, 'multi');
    assert.equal(dt.statusLine, 'HTTP/2 200');
    assert.equal(dt.entries.length, 2);
    assert.equal(dt.entries[0].name, 'cache-control');

    const curlVerbose = [
      '* Connected to headers.rviscomi.dev port 443',
      '> GET / HTTP/2',
      '> host: headers.rviscomi.dev',
      '< HTTP/2 200',
      '< cache-control: public, max-age=60',
      '< etag: "v1"',
      '',
      '<!doctype html><html><body>Hello</body></html>',
    ].join('\n');
    const cv = parseRawHttpHeaders(curlVerbose);
    assert.equal(cv.mode, 'multi');
    assert.equal(cv.statusLine, 'HTTP/2 200');
    assert.equal(cv.entries.length, 2);
    assert.equal(cv.ignoredLines.length, 0);
  });

  it('parses JSON header objects, header arrays, and full HAR exports', () => {
    const obj = parseRawHttpHeaders('{"cache-control":"public, max-age=60","set-cookie":["a=1; Secure","b=2; HttpOnly"]}');
    assert.equal(obj.mode, 'multi');
    assert.equal(obj.entries.length, 3);
    assert.equal(obj.normalizedHeaders['set-cookie'].length, 2);

    const har = JSON.stringify({
      log: {
        entries: [{
          response: {
            status: 200,
            httpVersion: 'HTTP/2',
            content: { mimeType: 'text/html' },
            headers: [
              { name: ':status', value: '200' },
              { name: 'cache-control', value: 'public, max-age=3600' },
              { name: 'vary', value: 'Accept-Encoding' },
            ],
          },
        }],
      },
    });
    const parsedHar = parseRawHttpHeaders(har);
    assert.equal(parsedHar.mode, 'multi');
    assert.equal(parsedHar.statusLine, 'HTTP/2 200');
    assert.equal(parsedHar.entries.length, 2);
  });

  it('validates raw header dialog input and rejects empty or plain prose blocks', () => {
    assert.equal(validateRawHeaderInput('').ok, false);
    assert.equal(validateRawHeaderInput('hello world this is not a header').ok, false);
    assert.equal(validateRawHeaderInput('line one\nline two without colons').ok, false);
    assert.equal(validateRawHeaderInput('public, max-age=3600').ok, true);
    assert.equal(validateRawHeaderInput('no-store').ok, true);
    assert.equal(validateRawHeaderInput('Cache-Control: no-store').ok, true);
    assert.equal(validateRawHeaderInput('HTTP/2 200\ncache-control: no-store').ok, true);
  });
});

describe('lib/quick-fixes single-header and interplay repairs', () => {
  it('simplifies legacy Cache-Control bloat and repairs directive typos', () => {
    const bloated = 'no-cache, no-store, must-revalidate, post-check=0, pre-check=0';
    const fix1 = getHeaderQuickFix('cache-control', bloated, analyzeHeader('cache-control', bloated));
    assert.ok(fix1);
    assert.equal(fix1.nextValue, 'no-store');
    assert.equal(analyzeHeader('cache-control', fix1.nextValue).tokens.some((t) => t.diagnostic), false);

    const typo = 'public, maxage=3600';
    const fix2 = getHeaderQuickFix('cache-control', typo, analyzeHeader('cache-control', typo));
    assert.ok(fix2);
    assert.equal(fix2.nextValue, 'public, max-age=3600');
    assert.equal(analyzeHeader('cache-control', fix2.nextValue).tokens.some((t) => t.diagnostic === 'error'), false);

    // Clean headers get no quick fix
    const clean = 'public, max-age=3600, stale-while-revalidate=86400';
    assert.equal(getHeaderQuickFix('cache-control', clean, analyzeHeader('cache-control', clean)), null);
  });

  it('repairs Set-Cookie, HSTS, CSP, and companion header issues cleanly', () => {
    const badHost = '__Host-bad=1; Domain=example.com; Path=/app';
    const cookieFix = getHeaderQuickFix('set-cookie', badHost, analyzeHeader('set-cookie', badHost));
    assert.ok(cookieFix);
    assert.doesNotMatch(cookieFix.nextValue, /Domain=/i);
    assert.match(cookieFix.nextValue, /Path=\//);
    assert.match(cookieFix.nextValue, /Secure/);
    assert.equal(analyzeHeader('set-cookie', cookieFix.nextValue).tokens.some((t) => t.invalid), false);

    const shortPreload = 'max-age=300; preload';
    const hstsFix = getHeaderQuickFix('strict-transport-security', shortPreload, analyzeHeader('strict-transport-security', shortPreload));
    assert.ok(hstsFix);
    assert.equal(hstsFix.nextValue, 'max-age=31536000; includeSubDomains; preload');

    const badCsp = 'default-src self; object-src "none"';
    const cspFix = getHeaderQuickFix('content-security-policy', badCsp, analyzeHeader('content-security-policy', badCsp));
    assert.ok(cspFix);
    assert.equal(cspFix.nextValue, "default-src 'self'; object-src 'none'");

    const badPp = 'geolocation=self, camera=()';
    const ppFix = getHeaderQuickFix('permissions-policy', badPp, analyzeHeader('permissions-policy', badPp));
    assert.ok(ppFix);
    assert.equal(ppFix.nextValue, 'geolocation=(self), camera=()');
  });

  it('repairs cross-header interplay warnings in multi-header responses', () => {
    const { entries } = parseRawHttpHeaders([
      'Cache-Control: public, max-age=3600',
      'Pragma: no-cache',
      'Access-Control-Allow-Origin: https://app.example',
    ].join('\n'));
    const interplay = analyzeResponseInterplay(entries);
    const pragmaFinding = interplay.byGroup.caching.find((f) => f.ruleId === 'http-interplay-pragma-redundant');
    const varyFinding = interplay.byGroup.cors.find((f) => f.ruleId === 'http-interplay-cors-missing-vary-origin');

    const pragmaFix = getInterplayQuickFix(pragmaFinding, entries);
    assert.ok(pragmaFix);
    const afterPragma = pragmaFix.apply(entries);
    assert.equal(afterPragma.some((e) => e.name === 'pragma'), false);

    const varyFix = getInterplayQuickFix(varyFinding, afterPragma);
    assert.ok(varyFix);
    const afterVary = varyFix.apply(afterPragma);
    assert.equal(afterVary.some((e) => e.name === 'vary' && /Origin/i.test(e.value)), true);
  });
});

describe('lib/timeline-sim interactive scrubber and Age pin', () => {
  it('maps scrubber percentages and Age seconds accurately across single and dual tracks', () => {
    const dual = analyzeHeader('cache-control', 'public, max-age=60, s-maxage=3600, stale-while-revalidate=86400');
    assert.equal(getTimelineHorizonSeconds(dual.timeline), 90000);

    const midSim = pctToSimulatedTime(dual.timeline, 15);
    assert.ok(midSim && midSim.seconds >= 0);

    const at5m = describeTracksAtTime(dual.timeline, 300);
    assert.ok(at5m);
    assert.match(at5m.summary, /Browser: Stale \+ background refresh/);
    assert.match(at5m.summary, /CDN: Fresh hit/);

    const swr = analyzeHeader('cache-control', 'public, max-age=3600, stale-while-revalidate=86400');
    const track = swr.timeline[0];
    const freshPct = secondsToTrackPct(track, 1800);
    const stalePct = secondsToTrackPct(track, 7200);
    const revalPct = secondsToTrackPct(track, 100000);
    assert.ok(freshPct > 0 && freshPct < track.segments[0].widthPct);
    assert.ok(stalePct > track.segments[1].startPct && stalePct < track.segments[2].startPct);
    assert.ok(revalPct > track.segments[2].startPct && revalPct <= 100);
  });
});

describe('companion presets and UI regression guards', () => {
  it('exposes presets for Permissions-Policy and Referrer-Policy', () => {
    const pp = getHeaderDescriptor('permissions-policy');
    const rp = getHeaderDescriptor('referrer-policy');
    assert.ok(pp.presets.length >= 3);
    assert.ok(rp.presets.length >= 3);
  });

  it('does not reference removed getEntryHistory helper in headers-app.mjs', () => {
    const src = readFileSync(new URL('../headers-app.mjs', import.meta.url), 'utf8');
    assert.equal(/\bgetEntryHistory\b/.test(src), false);
  });

  it('keeps sw.js and index.html modulepreload synced with lib/response-report.mjs', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
    assert.match(html, /rel="modulepreload" href="\/lib\/response-report\.mjs"/);
    assert.match(sw, /'\/lib\/response-report\.mjs'/);
  });
});

describe('multi-header upgrades: interplay rules, batch fixes, and response reports', () => {
  it('exports sorted CANONICAL_HEADER_NAMES excluding auth headers', () => {
    assert.ok(CANONICAL_HEADER_NAMES.includes('Cache-Control'));
    assert.ok(CANONICAL_HEADER_NAMES.includes('Cross-Origin-Opener-Policy'));
    assert.equal(CANONICAL_HEADER_NAMES.includes('Authorization'), false);
    assert.equal(CANONICAL_HEADER_NAMES.includes('Proxy-Authorization'), false);
    const sorted = [...CANONICAL_HEADER_NAMES].sort((a, b) => a.localeCompare(b));
    assert.deepEqual(CANONICAL_HEADER_NAMES, sorted);
  });

  it('detects COEP missing COOP, no-store with Age > 0, and HSTS with insecure Set-Cookie, and color-codes directives in interplay notes', () => {
    const { entries } = parseRawHttpHeaders([
      'HTTP/2 200',
      'Cache-Control: no-store',
      'Age: 45',
      'Strict-Transport-Security: max-age=31536000; includeSubDomains',
      'Set-Cookie: sid=9f86d081884c7d65; Path=/; HttpOnly; SameSite=Lax',
      'Cross-Origin-Embedder-Policy: require-corp',
    ].join('\n'));
    const interplay = analyzeResponseInterplay(entries);
    const allFindings = Object.values(interplay.byGroup).flat();

    const noStoreAge = allFindings.find((f) => f.ruleId === 'http-interplay-nostore-with-age');
    const hstsCookie = allFindings.find((f) => f.ruleId === 'http-interplay-hsts-insecure-cookie');
    const coepNoCoop = allFindings.find((f) => f.ruleId === 'http-interplay-coep-missing-coop');

    assert.ok(noStoreAge);
    assert.equal(noStoreAge.severity, 'warning');
    assert.ok(hstsCookie);
    assert.equal(hstsCookie.severity, 'warning');
    assert.ok(coepNoCoop);
    assert.equal(coepNoCoop.severity, 'warning');

    // Verify every directive referenced in the new interplay notes is color-coded per AGENTS.md
    const noStoreDirectives = tokenizeInterplayMessage(noStoreAge.message, noStoreAge.headers)
      .filter((p) => p.type === 'directive');
    assert.ok(noStoreDirectives.some((d) => d.text === 'no-store' && d.role === 'restrict'));

    const hstsCookieDirectives = tokenizeInterplayMessage(hstsCookie.message, hstsCookie.headers)
      .filter((p) => p.type === 'directive');
    assert.ok(hstsCookieDirectives.some((d) => d.text === 'Secure' && d.role === 'revalidate'));

    const coepDirectives = tokenizeInterplayMessage(coepNoCoop.message, coepNoCoop.headers)
      .filter((p) => p.type === 'directive');
    assert.ok(coepDirectives.some((d) => d.text === 'require-corp' && d.role === 'revalidate'));
    assert.ok(coepDirectives.some((d) => d.text === 'same-origin' && d.role === 'revalidate'));

    // Also test credentialless directive coloring
    const credParsed = parseRawHttpHeaders('Cross-Origin-Embedder-Policy: credentialless\nCache-Control: no-store');
    const credFinding = analyzeResponseInterplay(credParsed.entries).byGroup.security
      .find((f) => f.ruleId === 'http-interplay-coep-missing-coop');
    assert.ok(credFinding);
    const credDirs = tokenizeInterplayMessage(credFinding.message, credFinding.headers)
      .filter((p) => p.type === 'directive');
    assert.ok(credDirs.some((d) => d.text === 'credentialless' && d.role === 'revalidate'));
  });

  it('applies interplay quick fixes and plans deterministic batch fixes across a response', () => {
    const { entries } = parseRawHttpHeaders([
      'HTTP/2 200',
      'cache-control: no-store, max-age=600, must-revalidate',
      'pragma: no-cache',
      'strict-transport-security: max-age=31536000; includeSubDomains',
      'set-cookie: sid=9f86d081884c7d65; Path=/; HttpOnly; SameSite=Lax',
      'content-security-policy: default-src self; frame-ancestors \'self\'',
      'x-frame-options: DENY',
      'cross-origin-embedder-policy: require-corp',
      'referrer-policy: unsafe-url',
    ].join('\n'));

    const beforeHealth = summarizeResponseHealth(entries);
    assert.ok(beforeHealth.errorCount > 0);
    assert.ok(beforeHealth.warningCount > 0);

    const plan = planBatchResponseFixes(entries, { analyzeHeader, analyzeResponseInterplay });
    assert.ok(plan);
    assert.ok(plan.fixCount >= 5);

    const afterHealth = summarizeResponseHealth(plan.nextEntries);
    assert.equal(afterHealth.errorCount, 0);
    assert.equal(afterHealth.warningCount, 0);
    assert.equal(afterHealth.clean, true);
    assert.equal(plan.nextEntries.some((e) => e.name === 'pragma'), false);
    assert.equal(plan.nextEntries.some((e) => e.name === 'cross-origin-opener-policy' && e.value === 'same-origin'), true);
    assert.equal(plan.nextEntries.some((e) => e.name === 'set-cookie' && /\bSecure\b/i.test(e.value)), true);

    // Re-running batch planner on clean response returns null
    assert.equal(planBatchResponseFixes(plan.nextEntries, { analyzeHeader, analyzeResponseInterplay }), null);
  });

  it('summarizes response health, matches search queries, and builds redacted Markdown audit reports', () => {
    const { entries, statusLine } = parseRawHttpHeaders([
      'HTTP/2 200',
      'cache-control: public, max-age=3600, stale-while-revalidate=86400',
      'set-cookie: sid=9f86d081884c7d659a2feaa0c55ad015; Path=/; Secure; HttpOnly; SameSite=Lax',
      'access-control-allow-origin: *',
      'access-control-allow-credentials: true',
    ].join('\n'));

    const health = summarizeResponseHealth(entries);
    assert.equal(health.clean, false);
    assert.ok(health.errorCount >= 1);
    assert.ok(health.issueCount >= 2);
    assert.match(health.postureText, /error/);

    assert.equal(entryMatchesSearch(entries[0], 'stale-while-revalidate'), true);
    assert.equal(entryMatchesSearch(entries[0], 'background'), true);
    assert.equal(entryMatchesSearch(entries[0], 'credentials'), false);
    assert.equal(entryMatchesSearch(entries[1], 'httponly'), true);

    const { markdown, redacted } = buildMarkdownAudit(entries, {
      statusLine,
      shareUrl: 'https://headers.rviscomi.dev/#b=example',
      redact: true,
    });
    assert.equal(redacted, true);
    assert.match(markdown, /^## HTTP Response Audit \(HTTP\/2 200\)/);
    assert.doesNotMatch(markdown, /9f86d081884c7d659a2feaa0c55ad015/);
    assert.match(markdown, /<redacted>/);
    assert.match(markdown, /### Cross-Header Interplay/);
    assert.match(markdown, /\[Inspect live in HTTP Headers Explainer\]\(https:\/\/headers\.rviscomi\.dev\/#b=example\)/);
  });
});

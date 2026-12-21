import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_HEADER,
  ARCHIVE_STATS,
  REAL_WORLD_BANK,
  DICE_PIPS,
  DIRECTIVE_NAME_RE,
  MAX_DELTA_SECONDS,
  nextDieFace,
  canonicalHeaderKey,
  createRandomHeaderPicker,
  parseDeltaSeconds,
  explainDirective,
  parseHeader,
  synthesize,
  getUseCase,
  markDiagnostics,
  getInlineDirectiveRole,
  getArchiveFact,
  formatDuration,
  formatShortDuration,
  formatSecondsNote,
  findClosestDirective,
  buildTimelineTracks,
} from './cache-control.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('parseDeltaSeconds (RFC 9111 §1.2.2 delta-seconds = 1*DIGIT)', () => {
  it('parses valid non-negative ASCII digit strings', () => {
    assert.equal(parseDeltaSeconds('0'), 0);
    assert.equal(parseDeltaSeconds('60'), 60);
    assert.equal(parseDeltaSeconds('14400'), 14400);
    assert.equal(parseDeltaSeconds('31536000'), 31536000);
  });

  it('returns null when no value is supplied', () => {
    assert.equal(parseDeltaSeconds(null), null);
    assert.equal(parseDeltaSeconds(undefined), null);
    assert.equal(parseDeltaSeconds(''), null);
  });

  it('rejects non-digit characters including underscore delimiters, commas, signs, decimals, and letters', () => {
    for (const bad of ['14_400', '14,400', '-1', '+60', '3.14', '60s', 'abc', '1e3', ' 60']) {
      assert.ok(Number.isNaN(parseDeltaSeconds(bad)), `Expected "${bad}" to be invalid (NaN)`);
    }
  });

  it('clamps extreme delta-seconds values to MAX_DELTA_SECONDS instead of overflowing', () => {
    assert.equal(parseDeltaSeconds('9'.repeat(350)), MAX_DELTA_SECONDS);
    assert.equal(parseDeltaSeconds('99999999999999'), MAX_DELTA_SECONDS);
    assert.equal(formatDuration(parseDeltaSeconds('9'.repeat(350))), '10,000 years');
  });
});

describe('explainDirective', () => {
  it('flags invalid numeric directives as errors', () => {
    for (const [name, value, expectedTitle] of [
      ['max-age', '14_400', 'Invalid max-age'],
      ['max-age', '-10', 'Invalid max-age'],
      ['max-age', null, 'Invalid max-age'],
      ['s-maxage', '3_600', 'Invalid s-maxage'],
      ['stale-while-revalidate', 'abc', 'Invalid SWR window'],
      ['stale-if-error', '', 'Invalid error window'],
    ]) {
      const info = explainDirective(name, value);
      assert.equal(info.diagnostic, 'error');
      assert.equal(info.title, expectedTitle);
    }
  });

  it('handles valid max-age values including 0', () => {
    const zero = explainDirective('max-age', '0');
    assert.equal(zero.diagnostic, undefined);
    assert.equal(zero.role, 'revalidate');
    assert.equal(zero.title, 'Immediately stale');

    const fourHours = explainDirective('max-age', '14400');
    assert.equal(fourHours.diagnostic, undefined);
    assert.equal(fourHours.role, 'freshness');
    assert.equal(fourHours.title, 'Fresh for 4 hours');
  });

  it('flags legacy IE, request-only, typos, and unknown directives', () => {
    assert.equal(explainDirective('post-check', '0').title, 'Legacy IE directive');
    assert.equal(explainDirective('only-if-cached', null).title, 'Request-only directive');

    const typo = explainDirective('maxage', '3600');
    assert.equal(typo.diagnostic, 'error');
    assert.match(typo.body, /Did you mean max-age\?/);

    const custom = explainDirective('x-custom', '1');
    assert.equal(custom.diagnostic, 'error');
    assert.equal(custom.title, 'Custom or unknown directive');
  });

  it('explains field-qualified private/no-cache and flags unexpected values on valueless directives', () => {
    const privField = explainDirective('private', 'Set-Cookie');
    assert.equal(privField.diagnostic, undefined);
    assert.equal(privField.title, 'Field private to browser');
    assert.match(privField.body, /Set-Cookie/);

    const ncField = explainDirective('no-cache', 'Authorization');
    assert.equal(ncField.diagnostic, undefined);
    assert.equal(ncField.title, 'Revalidate named field');
    assert.match(ncField.body, /Authorization/);

    for (const directive of ['public', 'immutable', 'must-revalidate', 'proxy-revalidate', 'must-understand', 'no-store', 'no-transform']) {
      const info = explainDirective(directive, '1');
      assert.equal(info.diagnostic, 'error', `Expected ${directive}=1 to be flagged as error`);
      assert.equal(info.title, `Invalid ${directive}`);
    }

    for (const directive of ['private', 'no-cache']) {
      const emptyArg = explainDirective(directive, '');
      assert.equal(emptyArg.diagnostic, 'error', `Expected ${directive}="" to be flagged as error`);
      assert.equal(emptyArg.title, `Invalid ${directive}`);
    }

    assert.equal(explainDirective('stale-while-revalidate', '0').title, 'No stale grace');
    assert.equal(explainDirective('stale-if-error', '0').title, 'No error fallback');
  });
});

describe('parseHeader', () => {
  it('strips optional Cache-Control: prefix and preserves exact slices', () => {
    const raw = 'Cache-Control: public, max-age=3600, stale-while-revalidate=86400';
    const { segments, tokens } = parseHeader(raw);
    assert.equal(segments.map((s) => s.text).join(''), raw);
    assert.equal(segments[0].type, 'prefix');
    assert.equal(tokens.length, 3);
    assert.deepEqual(tokens.map((t) => t.name), ['public', 'max-age', 'stale-while-revalidate']);
  });

  it('unquotes quoted directive values', () => {
    const { tokens } = parseHeader('max-age="3600"');
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].value, '3600');
    assert.equal(tokens[0].secs, 3600);
    assert.equal(tokens[0].diagnostic, undefined);
  });

  it('marks max-age=14_400 as invalid', () => {
    const { tokens } = parseHeader('max-age=14_400');
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].name, 'max-age');
    assert.equal(tokens[0].diagnostic, 'error');
    assert.ok(Number.isNaN(tokens[0].secs));
  });

  it('handles escaped quotes inside quoted-string directive values', () => {
    const { tokens } = parseHeader('private="Set-Cookie, \\"X-Test\\"", max-age=60');
    assert.equal(tokens.length, 2);
    assert.equal(tokens[0].name, 'private');
    assert.equal(tokens[1].name, 'max-age');
    assert.equal(tokens[1].secs, 60);
  });
});

describe('synthesize', () => {
  it('prompts for input when empty', () => {
    const { summary, note } = synthesize([]);
    assert.match(summary, /Type or paste any Cache-Control header/);
    assert.equal(note, '');
  });

  it('reports invalid values rather than custom/auxiliary rules when all directives are malformed', () => {
    for (const header of ['max-age=14_400', 's-maxage=abc', 'max-age=-1, stale-while-revalidate=foo']) {
      const { tokens } = parseHeader(header);
      const { summary, note } = synthesize(tokens);
      assert.equal(
        summary,
        'No valid caching directives; browsers and CDNs ignore invalid values and fall back to default caching.',
      );
      assert.equal(note, '');
    }
  });

  it('reports no standard directives when all tokens are unknown, typos, legacy IE, or request-only', () => {
    for (const header of ['maxage=3600', 'foo=bar', 'only-if-cached', 'post-check=0, pre-check=0']) {
      const { tokens } = parseHeader(header);
      const { summary } = synthesize(tokens);
      assert.equal(
        summary,
        'No standard response caching directives; browsers and CDNs ignore these and fall back to default caching.',
      );
    }
  });

  it('describes valid auxiliary directives without freshness lifetime accurately', () => {
    const { tokens } = parseHeader('no-transform');
    const { summary } = synthesize(tokens);
    assert.equal(summary, 'Applies auxiliary caching rules without an explicit freshness lifetime.');
  });

  it('falls back to remaining valid directives when mixed with an invalid directive', () => {
    const { tokens } = parseHeader('public, max-age=14_400');
    const { summary } = synthesize(tokens);
    assert.equal(summary, 'Allowed in both browser and shared CDN caches using heuristic freshness.');
  });

  it('synthesizes common caching patterns and conflict notes', () => {
    const imm = synthesize(parseHeader('public, max-age=31536000, immutable').tokens);
    assert.equal(
      imm.summary,
      'Cached by browsers and CDNs for 1 year, never revalidated on reload while fresh, then revalidated with the origin once expired.',
    );

    const conflict = synthesize(parseHeader('public, private, max-age=60').tokens);
    assert.match(conflict.summary, /^Cached only in the user\u2019s browser for 1 minute/);
    assert.match(conflict.note, /Conflict: public and private/);

    const noStore = synthesize(parseHeader('no-store, max-age=3600, must-revalidate').tokens);
    assert.match(noStore.summary, /^Never stored by any browser, CDN, or proxy/);
    assert.match(noStore.note, /overriding max-age and making must-revalidate redundant/);
  });

  it('flags max-age=0 and must-revalidate as redundant with no-cache', () => {
    const privateZero = synthesize(parseHeader('private, max-age=0, no-cache').tokens);
    assert.equal(
      privateZero.summary,
      'Stored only in the user\u2019s browser, but revalidated with the origin server on every request before reuse.',
    );
    assert.equal(
      privateZero.note,
      'Note: no-cache already forces revalidation on every request, making max-age=0 redundant.',
    );

    const combined = synthesize(parseHeader('no-cache, max-age=0, must-revalidate').tokens);
    assert.equal(
      combined.note,
      'Note: no-cache already forces revalidation on every request, making max-age=0 and must-revalidate redundant.',
    );
  });

  it('uses valid duplicate directives even when preceded by an invalid occurrence', () => {
    const { tokens } = parseHeader('max-age=abc, max-age=3600');
    markDiagnostics(tokens);
    const res = synthesize(tokens);
    assert.equal(res.summary, 'Cached by browsers and CDNs for 1 hour, then revalidated with the origin on the next request.');
    assert.equal(res.note, '');
  });

  it('handles s-maxage=0, mixed zero/positive TTLs, and no-transform consistently', () => {
    assert.equal(
      synthesize(parseHeader('s-maxage=0').tokens).summary,
      'Stored by shared CDNs, but immediately stale and revalidated before reuse.',
    );
    assert.equal(
      synthesize(parseHeader('max-age=0, s-maxage=3600').tokens).summary,
      'Revalidated by browsers on every request and cached by CDNs for 1 hour, then revalidated with the origin (strictly by CDNs).',
    );
    assert.equal(
      synthesize(parseHeader('no-cache, no-transform').tokens).summary,
      'Stored by browsers and CDNs, but revalidated with the origin server on every request before reuse. Intermediaries cannot modify the payload.',
    );
    assert.equal(
      synthesize(parseHeader('public, max-age=3600, no-transform').tokens).summary,
      'Cached by browsers and CDNs for 1 hour, then revalidated with the origin on the next request. Intermediaries cannot modify the payload.',
    );
  });
});

describe('helpers', () => {
  it('formats durations and seconds notes cleanly', () => {
    assert.equal(formatDuration(0), '0 seconds');
    assert.equal(formatDuration(3600), '1 hour');
    assert.equal(formatDuration(14400), '4 hours');
    assert.equal(formatShortDuration(0), '0s');
    assert.equal(formatShortDuration(3600), '1h');
    assert.equal(formatSecondsNote(0), '0 seconds');
    assert.equal(formatSecondsNote(1), '1 second');
    assert.equal(formatSecondsNote(3600), '3,600 seconds');
    assert.equal(formatSecondsNote(31536000), '31,536,000 seconds');
  });

  it('formats 3+ item directive lists with Oxford comma via Intl.ListFormat', () => {
    const res = synthesize(parseHeader('no-store, public, max-age=3600, immutable').tokens);
    assert.equal(
      res.note,
      'Note: no-store prevents all storage, overriding public, max-age, and immutable.',
    );
  });

  it('finds close directive typos', () => {
    assert.equal(findClosestDirective('maxage'), 'max-age');
    assert.equal(findClosestDirective('nostore'), 'no-store');
    assert.equal(findClosestDirective('completely-unrelated'), null);
  });
});

describe('markDiagnostics', () => {
  it('marks max-age=0, s-maxage=0, must-revalidate, and proxy-revalidate as superseded when no-cache is present', () => {
    const { tokens } = parseHeader('private, max-age=0, no-cache');
    markDiagnostics(tokens);
    assert.equal(tokens[0].diagnostic, undefined);
    assert.equal(tokens[1].diagnostic, 'superseded');
    assert.equal(tokens[2].diagnostic, undefined);

    const shared = parseHeader('no-cache, max-age=0, s-maxage=0, must-revalidate, proxy-revalidate').tokens;
    markDiagnostics(shared);
    assert.equal(shared[0].diagnostic, undefined);
    assert.deepEqual(
      shared.slice(1).map((t) => t.diagnostic),
      ['superseded', 'superseded', 'superseded', 'superseded'],
    );
  });

  it('marks max-age>0 and s-maxage>0 as superseded when no-cache is present', () => {
    const { tokens } = parseHeader('no-cache, max-age=3600, s-maxage=600');
    markDiagnostics(tokens);
    assert.equal(tokens[0].diagnostic, undefined);
    assert.equal(tokens[1].diagnostic, 'superseded');
    assert.equal(tokens[2].diagnostic, 'superseded');
    const { note } = synthesize(tokens);
    assert.equal(note, 'Note: no-cache forces revalidation on every request even while max-age and s-maxage are set.');
  });

  it('emits notes for private + proxy-revalidate and duplicate directives', () => {
    const priv = parseHeader('private, proxy-revalidate').tokens;
    markDiagnostics(priv);
    assert.equal(priv[1].diagnostic, 'superseded');
    assert.equal(
      synthesize(priv).note,
      'Note: private forbids shared caches from storing, so proxy-revalidate has no effect.',
    );

    const dup = parseHeader('max-age=60, max-age=3600').tokens;
    markDiagnostics(dup);
    assert.equal(dup[1].diagnostic, 'superseded');
    assert.equal(
      synthesize(dup).note,
      'Note: max-age appears more than once with conflicting values; caches handle duplicates inconsistently.',
    );

    const sameDup = parseHeader('public, public').tokens;
    markDiagnostics(sameDup);
    assert.equal(sameDup[1].diagnostic, 'superseded');
    assert.equal(
      synthesize(sameDup).note,
      'Note: public appears more than once; duplicates are redundant.',
    );

    const distinctFields = parseHeader('private="Set-Cookie", private="Authorization", max-age=3600').tokens;
    markDiagnostics(distinctFields);
    assert.ok(distinctFields.every((t) => t.diagnostic === undefined));
    assert.equal(synthesize(distinctFields).note, '');
  });

  it('handles RFC 9111 plausible combinations without false positives', () => {
    // must-understand + no-store (RFC 9111 §5.2.2.3 recommended pairing)
    const mu = parseHeader('must-understand, no-store, max-age=3600').tokens;
    markDiagnostics(mu);
    assert.ok(mu.every((t) => t.diagnostic === undefined));
    const muSyn = synthesize(mu);
    assert.equal(muSyn.note, '');
    assert.match(muSyn.summary, /^For caches that understand this status code:/);
    assert.match(muSyn.summary, /Other caches do not store it\.$/);
    assert.equal(buildTimelineTracks(mu).length, 1);
    assert.match(getUseCase(mu), /uncommon cacheable status codes/);

    // Field-qualified private="Set-Cookie" allows shared caches and does not conflict with public or s-maxage
    const privField = parseHeader('public, private="Set-Cookie", max-age=3600, s-maxage=86400').tokens;
    markDiagnostics(privField);
    assert.ok(privField.every((t) => t.diagnostic === undefined));
    const privFieldSyn = synthesize(privField);
    assert.equal(privFieldSyn.note, '');
    assert.match(privFieldSyn.summary, /Cached by browsers for 1 hour and by CDNs for 1 day/);
    assert.match(privFieldSyn.summary, /Set-Cookie header field is kept private to the browser/);
    assert.equal(buildTimelineTracks(privField).length, 2);
    assert.equal(buildTimelineTracks(privField)[1].segments[0].kind, 'fresh');

    // Field-qualified no-cache="Set-Cookie" does not supersede max-age
    const ncField = parseHeader('no-cache="Set-Cookie", max-age=3600').tokens;
    markDiagnostics(ncField);
    assert.ok(ncField.every((t) => t.diagnostic === undefined));
    const ncFieldSyn = synthesize(ncField);
    assert.equal(ncFieldSyn.note, '');
    assert.match(ncFieldSyn.summary, /Cached by browsers and CDNs for 1 hour/);
    assert.match(ncFieldSyn.summary, /Set-Cookie header field must be revalidated or omitted/);
    assert.equal(buildTimelineTracks(ncField).length, 1);

    // no-cache + stale-if-error is plausible (revalidate, fall back to stale on 5xx)
    const ncSie = parseHeader('no-cache, stale-if-error=86400').tokens;
    markDiagnostics(ncSie);
    assert.ok(ncSie.every((t) => t.diagnostic === undefined));
    assert.equal(synthesize(ncSie).note, '');
    assert.match(synthesize(ncSie).summary, /with a fallback of up to 1 day if the origin errors/);

    // no-cache still supersedes immutable and stale-while-revalidate
    const ncImm = parseHeader('no-cache, immutable, stale-while-revalidate=60').tokens;
    markDiagnostics(ncImm);
    assert.equal(ncImm[1].diagnostic, 'superseded');
    assert.equal(ncImm[2].diagnostic, 'superseded');
    assert.match(synthesize(ncImm).note, /immutable and stale-while-revalidate are set/);

    // no-store classifies private and max-age=0 as redundant rather than overridden
    const nsRedundant = parseHeader('no-store, private, max-age=0, no-cache').tokens;
    markDiagnostics(nsRedundant);
    assert.equal(
      synthesize(nsRedundant).note,
      'Note: no-store prevents all storage, making private, max-age=0, and no-cache redundant.',
    );

    // Equal max-age and s-maxage keep both browsers and CDNs
    const equalTtl = parseHeader('max-age=3600, s-maxage=3600').tokens;
    assert.match(synthesize(equalTtl).summary, /^Cached by browsers and CDNs for 1 hour/);
    const equalTracks = buildTimelineTracks(equalTtl);
    assert.equal(equalTracks.length, 2);
    assert.equal(equalTracks[0].scope, 'Browser');
    assert.equal(equalTracks[1].scope, 'CDN / shared cache');
    assert.equal(equalTracks[0].segments[1].label, 'Revalidate');
    assert.equal(equalTracks[1].segments[1].label, 'Must revalidate');

    // max-age=0 with stale-while-revalidate or must-revalidate does not contradict itself
    assert.equal(
      synthesize(parseHeader('max-age=0, stale-while-revalidate=60').tokens).summary,
      'Stored by caches, immediately stale, then served stale for up to 1 minute while revalidating.',
    );
    assert.equal(
      synthesize(parseHeader('max-age=0, must-revalidate').tokens).summary,
      'Stored by caches, immediately stale, and strictly revalidated with the origin before reuse.',
    );

    // proxy-revalidate splits Browser and CDN tracks so browsers are not labeled Must revalidate
    const proxyReval = parseHeader('max-age=60, proxy-revalidate').tokens;
    assert.match(synthesize(proxyReval).summary, /strictly by CDNs/);
    const proxyTracks = buildTimelineTracks(proxyReval);
    assert.equal(proxyTracks.length, 2);
    assert.equal(proxyTracks[0].segments[1].label, 'Revalidate');
    assert.equal(proxyTracks[1].segments[1].label, 'Must revalidate');

    // must-revalidate + stale-while-revalidate mentions both
    const mrSwr = parseHeader('public, max-age=3600, must-revalidate, stale-while-revalidate=60').tokens;
    assert.match(synthesize(mrSwr).summary, /strict caches may refuse stale due to must-revalidate/);
  });

  it('maintains bidirectional invariant: note exists iff at least one directive has a warning underline', () => {
    const cases = [
      '',
      'public, max-age=3600, stale-while-revalidate=86400',
      'public, max-age=31536000, immutable',
      'private, no-cache',
      'no-store',
      'no-transform',
      'max-age=14_400',
      'no-store, max-age=14_400',
      'private, s-maxage=abc',
      'public, private, max-age=60',
      'no-store, max-age=3600',
      'no-store, no-cache, must-revalidate',
      'no-store, private, s-maxage=60',
      'no-store, private, max-age=0, s-maxage=0',
      'must-understand, no-store',
      'must-understand, no-store, max-age=3600',
      'private="Set-Cookie", s-maxage=3600',
      'public, private="Set-Cookie", max-age=3600',
      'private="Set-Cookie", private="Authorization"',
      'private="Set-Cookie", private="Set-Cookie"',
      'private="Set-Cookie", private',
      'no-cache="Set-Cookie", max-age=3600',
      'private, s-maxage=3600',
      'private, proxy-revalidate',
      'private, s-maxage=3600, proxy-revalidate',
      'no-cache, max-age=3600',
      'no-cache, s-maxage=3600',
      'no-cache, max-age=0',
      'no-cache, immutable',
      'no-cache, stale-while-revalidate=60',
      'no-cache, stale-while-revalidate=0',
      'no-cache, stale-if-error=86400',
      'private, max-age=0, no-cache',
      'no-cache, max-age=0, must-revalidate',
      'no-cache, proxy-revalidate',
      'max-age=60, max-age=3600',
      'public, public, max-age=60, max-age=3600',
      'max-age=60, max-age=14_400',
      'max-age=abc, max-age=3600',
      'no-cache, max-age=abc, max-age=3600',
      'no-store=1, max-age=3600',
      'must-understand',
      'must-understand, max-age=3600',
      'public, immutable',
      'max-age=0, immutable',
      'stale-while-revalidate=60',
      'stale-if-error=86400',
      'must-revalidate',
      'proxy-revalidate',
      'must-revalidate, stale-while-revalidate=60',
      'private, s-maxage=3600, immutable',
      'private, s-maxage=3600, must-revalidate',
      'no-cache="Set-Cookie", no-cache',
      'public, max-age=0, s-maxage=3600, immutable',
      's-maxage=31536000, immutable',
      's-maxage=3600, proxy-revalidate',
      'max-age=060, max-age=60',
      'max-age=99999999999999999999',
      'max-age = 60',
      'max-age= 60',
      'no-store, max-age = 60',
      'public, stale-while-revalidate=60',
      'public, stale-if-error=86400',
    ];

    for (const header of cases) {
      const { tokens } = parseHeader(header);
      markDiagnostics(tokens);
      const { note } = synthesize(tokens);
      const hasNote = note.length > 0;
      const hasWarningUnderline = tokens.some((t) => t.diagnostic === 'superseded' || t.diagnostic === 'warning');
      assert.equal(
        hasNote,
        hasWarningUnderline,
        `Mismatch for "${header}": hasNote=${hasNote} ("${note}") vs hasWarningUnderline=${hasWarningUnderline}`,
      );
    }
  });

  it('warns when directives are missing a recommended companion directive', () => {
    const mu = parseHeader('must-understand, max-age=3600').tokens;
    markDiagnostics(mu);
    assert.equal(mu[0].diagnostic, 'warning');
    assert.equal(mu[1].diagnostic, undefined);
    assert.match(synthesize(mu).note, /must-understand should be paired with no-store/);

    const pubImm = parseHeader('public, immutable').tokens;
    markDiagnostics(pubImm);
    assert.equal(pubImm[0].diagnostic, undefined);
    assert.equal(pubImm[1].diagnostic, 'warning');
    assert.match(synthesize(pubImm).note, /immutable only applies while a response is fresh; pair it with a positive max-age or s-maxage/);

    const zeroImm = parseHeader('max-age=0, immutable').tokens;
    markDiagnostics(zeroImm);
    assert.equal(zeroImm[0].diagnostic, undefined);
    assert.equal(zeroImm[1].diagnostic, 'warning');
    assert.match(synthesize(zeroImm).note, /has no effect with max-age=0/);

    const swrAlone = parseHeader('stale-while-revalidate=60, stale-if-error=86400').tokens;
    markDiagnostics(swrAlone);
    assert.equal(swrAlone[0].diagnostic, 'warning');
    assert.equal(swrAlone[1].diagnostic, 'warning');
    assert.match(synthesize(swrAlone).note, /stale-while-revalidate and stale-if-error only take effect once a response becomes stale/);

    const mrAlone = parseHeader('must-revalidate').tokens;
    markDiagnostics(mrAlone);
    assert.equal(mrAlone[0].diagnostic, 'warning');
    assert.match(synthesize(mrAlone).note, /must-revalidate only takes effect once a response becomes stale/);

    const prAlone = parseHeader('proxy-revalidate').tokens;
    markDiagnostics(prAlone);
    assert.equal(prAlone[0].diagnostic, 'warning');
    assert.match(synthesize(prAlone).note, /proxy-revalidate only takes effect once a response becomes stale/);
  });
});

describe('inline directive note coloring', () => {
  it('matches max-age=0 as one token and assigns revalidate role matching the header', () => {
    const text = 'Note: no-cache already forces revalidation on every request, making max-age=0 redundant.';
    const matches = Array.from(text.matchAll(DIRECTIVE_NAME_RE)).map((m) => ({
      full: m[0],
      role: getInlineDirectiveRole(m[1], m[2]),
    }));
    assert.deepEqual(matches, [
      { full: 'no-cache', role: 'revalidate' },
      { full: 'max-age=0', role: 'revalidate' },
    ]);
  });

  it('uses the current header token role when a bare directive name is referenced', () => {
    const { tokens } = parseHeader('no-store, max-age=0');
    assert.equal(getInlineDirectiveRole('max-age', undefined, tokens), 'revalidate');
    assert.equal(getInlineDirectiveRole('max-age', '3600'), 'freshness');

    const mixed = parseHeader('no-cache, max-age=abc, max-age=3600').tokens;
    assert.equal(getInlineDirectiveRole('max-age', undefined, mixed), 'freshness');
  });
});

describe('getArchiveFact', () => {
  it('suppresses facts for malformed directives while keeping legacy IE and valid directive facts', () => {
    assert.equal(getArchiveFact(parseHeader('stale-while-revalidate=abc').tokens), null);
    assert.equal(getArchiveFact(parseHeader('s-maxage=abc').tokens), null);
    assert.match(getArchiveFact(parseHeader('post-check=0').tokens), /IE5/);
    assert.match(getArchiveFact(parseHeader('stale-while-revalidate=60').tokens), new RegExp(`${ARCHIVE_STATS.directives['stale-while-revalidate'].replace('.', '\\.')}%`));
  });
});

describe('buildTimelineTracks', () => {
  it('computes contiguous proportional startPct and widthPct spans summing to 100%', () => {
    const { tokens } = parseHeader('public, max-age=3600, stale-while-revalidate=86400');
    const tracks = buildTimelineTracks(tokens);
    assert.equal(tracks.length, 1);
    assert.equal(tracks[0].scope, 'Browser & CDN');

    const segs = tracks[0].segments;
    assert.deepEqual(segs.map((s) => s.kind), ['fresh', 'stale', 'revalidate']);
    assert.equal(segs[0].startPct, 0);

    // Each segment starts where the previous one ends and total spans 100%
    for (let i = 1; i < segs.length; i++) {
      assert.ok(
        Math.abs(segs[i].startPct - (segs[i - 1].startPct + segs[i - 1].widthPct)) < 1e-9,
        `Segment ${i} should start where segment ${i - 1} ends`,
      );
    }
    const last = segs[segs.length - 1];
    assert.ok(Math.abs(last.startPct + last.widthPct - 100) < 1e-9);

    // 1 day stale grace must be visibly wider than 1 hour fresh, and both wider than revalidate
    assert.ok(segs[1].widthPct > segs[0].widthPct);
    assert.ok(segs[0].widthPct > segs[2].widthPct);
  });

  it('builds parallel Browser and CDN tracks including full-width bypass track for private', () => {
    const { tokens } = parseHeader('private, max-age=900');
    const tracks = buildTimelineTracks(tokens);
    assert.equal(tracks.length, 2);
    assert.equal(tracks[0].scope, 'Browser');
    assert.equal(tracks[1].scope, 'CDN / shared cache');
    assert.equal(tracks[1].segments.length, 1);
    assert.equal(tracks[1].segments[0].kind, 'bypass');
    assert.equal(tracks[1].segments[0].startPct, 0);
    assert.equal(tracks[1].segments[0].widthPct, 100);
  });

  it('returns empty array when no-store, no-cache, or no positive durations exist', () => {
    for (const header of ['no-store', 'public, no-cache', 'max-age=0']) {
      const { tokens } = parseHeader(header);
      assert.deepEqual(buildTimelineTracks(tokens), []);
    }
  });

  it('attaches multi-token indices arrays on contributing timeline segments', () => {
    const imm = parseHeader('public, max-age=31536000, immutable').tokens;
    const immTracks = buildTimelineTracks(imm);
    assert.equal(immTracks[0].segments[0].index, 1);
    assert.deepEqual(immTracks[0].segments[0].indices, [1, 2]);

    const overlap = parseHeader('max-age=60, stale-while-revalidate=3600, stale-if-error=300').tokens;
    const overlapTracks = buildTimelineTracks(overlap);
    assert.equal(overlapTracks[0].segments[1].index, 1);
    assert.deepEqual(overlapTracks[0].segments[1].indices, [1, 2]);

    const unified = parseHeader('max-age=3600, s-maxage=3600, must-revalidate').tokens;
    const unifiedTracks = buildTimelineTracks(unified);
    assert.equal(unifiedTracks.length, 1);
    assert.equal(unifiedTracks[0].segments[0].index, 0);
    assert.deepEqual(unifiedTracks[0].segments[0].indices, [0, 1]);
  });

  it('normalizes dual-track Browser and CDN weights against a shared scale so equal durations match width', () => {
    const { tokens } = parseHeader('public, max-age=60, s-maxage=86400, stale-while-revalidate=3600');
    const tracks = buildTimelineTracks(tokens);
    assert.equal(tracks.length, 2);
    const [browser, cdn] = tracks;

    // Equal +1h stale-while-revalidate window renders with equal widthPct on both tracks
    assert.ok(
      Math.abs(browser.segments[1].widthPct - cdn.segments[1].widthPct) < 1e-9,
      'Equal SWR durations should have matching widthPct across Browser and CDN tracks',
    );
    // Both tracks remain contiguous and sum to 100%
    for (const track of tracks) {
      const last = track.segments[track.segments.length - 1];
      assert.ok(Math.abs(last.startPct + last.widthPct - 100) < 1e-9);
    }
    // Browser enters Revalidate earlier than CDN, so its Revalidate segment spans the remainder
    assert.ok(browser.segments[2].widthPct > cdn.segments[2].widthPct);
  });
});

describe('getUseCase', () => {
  it('recommends content-hashed static assets for immutable headers', () => {
    const text = getUseCase(parseHeader('public, max-age=31536000, immutable').tokens);
    assert.match(text, /content-hashed static assets/i);
  });

  it('recommends CDN-cached HTML/media for stale-while-revalidate headers', () => {
    const text = getUseCase(parseHeader('public, max-age=3600, stale-while-revalidate=86400').tokens);
    assert.match(text, /CDN-cached HTML, feeds, or unhashed media/i);
  });

  it('distinguishes edge-longer s-maxage from standard max-age', () => {
    const text = getUseCase(parseHeader('public, max-age=60, s-maxage=3600, stale-while-revalidate=86400').tokens);
    assert.match(text, /fresh at the edge longer than in browsers/i);
  });

  it('recommends sensitive data and warns about bfcache for no-store', () => {
    for (const header of ['no-store', 'no-cache, no-store, must-revalidate']) {
      const text = getUseCase(parseHeader(header).tokens);
      assert.match(text, /sensitive data/i);
      assert.match(text, /bfcache/i);
      assert.match(text, /no-cache or max-age=0/i);
    }
  });

  it('distinguishes public no-cache from private no-cache', () => {
    assert.match(
      getUseCase(parseHeader('no-cache').tokens),
      /HTML documents and unhashed assets/i,
    );
    assert.match(
      getUseCase(parseHeader('private, no-cache').tokens),
      /personalized HTML or authenticated API responses/i,
    );
  });

  it('differentiates short, medium, and long max-age tiers', () => {
    assert.match(getUseCase(parseHeader('max-age=300').tokens), /frequently updated HTML pages/i);
    assert.match(getUseCase(parseHeader('max-age=86400').tokens), /unhashed images, media/i);
    assert.match(getUseCase(parseHeader('public, max-age=31536000').tokens), /versioned or rarely changing static assets/i);
  });

  it('omits use-case guidance for empty, invalid, or auxiliary-only headers', () => {
    for (const header of ['', 'max-age=14_400', 'foo=bar', 'public', 'no-transform']) {
      assert.equal(getUseCase(parseHeader(header).tokens), '');
    }
  });
});

describe('static index.html pre-rendered default state', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const { tokens } = parseHeader(DEFAULT_HEADER);
  markDiagnostics(tokens);

  it('pre-renders all default directive annotations in sync with app.js', () => {
    for (const tok of tokens) {
      assert.ok(
        html.includes(`data-role="${tok.role}" data-index="${tok.index}"`),
        `Expected static annotation for ${tok.raw}`,
      );
      assert.ok(
        html.includes(`<span class="annotation-token">${tok.raw}</span>`),
        `Expected static annotation token ${tok.raw}`,
      );
      assert.ok(
        html.includes(`<h3 class="annotation-title">${tok.title}</h3>`),
        `Expected static annotation title "${tok.title}"`,
      );
      assert.ok(
        html.includes(`<p class="annotation-body">${tok.body}</p>`),
        `Expected static annotation body "${tok.body}"`,
      );
    }
  });

  it('pre-renders synthesis text, use-case, and HTTP Archive fact in sync with app.js', () => {
    const { summary } = synthesize(tokens);
    const useCase = getUseCase(tokens);
    const fact = getArchiveFact(tokens);

    assert.ok(html.includes(`<p class="synthesis-text" id="synthesis-text">${summary}</p>`));
    assert.ok(html.includes(`<p class="synthesis-use" id="synthesis-use">${useCase}</p>`));
    assert.ok(html.includes('id="synthesis-fact">Fact:'));
    assert.ok(!html.includes('id="synthesis-fact" hidden'));
    assert.ok(html.includes(fact.replace('stale-while-revalidate', '<code class="inline-code" data-role="stale">stale-while-revalidate</code>')));
    assert.ok(html.includes('aria-describedby="synthesis-text synthesis-use"'));
  });

  it('pre-renders the relative lifecycle timeline in sync with buildTimelineTracks', () => {
    const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    const tracks = buildTimelineTracks(tokens);
    assert.ok(tracks.length > 0);
    assert.ok(html.includes('<figure class="timeline" id="timeline">'));
    assert.ok(!html.includes('<figure class="timeline" id="timeline" hidden>'));
    // Keep index.html free of inline style="" attributes so strict style-src 'self' holds
    assert.ok(!/\sstyle="/.test(html), 'index.html should not contain inline style attributes');
    for (const track of tracks) {
      for (const seg of track.segments) {
        assert.ok(html.includes(`<span class="timeline-seg-label">${seg.label}</span>`));
        assert.ok(html.includes(`<span class="visually-hidden">at </span>${seg.tick}</span>`));
        assert.ok(html.includes(`data-default-seg="${seg.kind}"`));
        assert.ok(css.includes(`flex: ${seg.weight.toFixed(2)} 1 0%`));
        assert.ok(css.includes(`--seg-start: ${seg.startPct.toFixed(2)}%`));
        assert.ok(css.includes(`--seg-width: ${seg.widthPct.toFixed(2)}%`));
      }
    }
  });

  it('pre-renders static preset buttons with the default preset pressed', () => {
    assert.ok(html.includes(`data-value="${DEFAULT_HEADER}" aria-pressed="true">CDN + SWR</button>`));
    const buttons = html.match(/class="preset-btn" data-value="/g) || [];
    assert.equal(buttons.length, 5);
  });
});

describe('REAL_WORLD_BANK', () => {
  it('stores normalized, deduplicated Cache-Control headers', () => {
    const seenExact = new Set();
    const seenOrderInsensitive = new Set();

    for (const header of REAL_WORLD_BANK) {
      const directives = header.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
      const normalized = directives.join(', ');
      assert.equal(header, normalized, `Expected "${header}" to be normalized as "${normalized}"`);

      assert.ok(!seenExact.has(normalized), `Duplicate entry in REAL_WORLD_BANK: "${header}"`);
      seenExact.add(normalized);

      const canonicalKey = [...directives].sort().join(', ');
      assert.ok(!seenOrderInsensitive.has(canonicalKey), `Order-insensitive duplicate in REAL_WORLD_BANK: "${header}"`);
      seenOrderInsensitive.add(canonicalKey);
    }

    assert.equal(REAL_WORLD_BANK.length, 100);
  });

  it('exhausts every value in REAL_WORLD_BANK without repeats before starting a new cycle', () => {
    let seed = 42;
    const deterministicRandom = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const nextRandom = createRandomHeaderPicker(REAL_WORLD_BANK, deterministicRandom);

    let current = DEFAULT_HEADER;
    const firstCycle = new Set();
    for (let i = 0; i < REAL_WORLD_BANK.length; i++) {
      const picked = nextRandom(current);
      assert.ok(!firstCycle.has(picked), `Unexpected repeat "${picked}" on pick ${i + 1}`);
      firstCycle.add(picked);
      current = picked;
    }
    assert.equal(firstCycle.size, REAL_WORLD_BANK.length);

    // Starting the next cycle excludes the currently displayed last item until all 99 others are shown
    const boundaryItem = current;
    const secondCycle = new Set();
    for (let i = 0; i < REAL_WORLD_BANK.length - 1; i++) {
      const picked = nextRandom(current);
      assert.notEqual(picked, boundaryItem, `Boundary item "${boundaryItem}" repeated before all 99 others were shown`);
      assert.ok(!secondCycle.has(picked), `Unexpected repeat "${picked}" in second cycle`);
      secondCycle.add(picked);
      current = picked;
    }
    assert.equal(secondCycle.size, REAL_WORLD_BANK.length - 1);
  });

  it('excludes the currently displayed bank value (including reordered equivalents) until all others are shown', () => {
    const miniBank = [
      'public, max-age=31536000, immutable',
      'no-store',
      'max-age=86400',
      'private, max-age=0',
    ];
    const nextRandom = createRandomHeaderPicker(miniBank, () => 0.5);

    // Start on an order-insensitive equivalent of miniBank[0]
    let current = 'IMMUTABLE, max-age=31536000, PUBLIC';
    const seen = new Set();
    for (let i = 0; i < miniBank.length - 1; i++) {
      const picked = nextRandom(current);
      assert.notEqual(canonicalHeaderKey(picked), canonicalHeaderKey(miniBank[0]));
      assert.ok(!seen.has(picked));
      seen.add(picked);
      current = picked;
    }
    assert.equal(seen.size, miniBank.length - 1);
  });

  it('skips a value shown mid-cycle via preset or manual edit until the rest of the bag is exhausted', () => {
    const miniBank = ['no-store', 'no-cache', 'max-age=60', 'max-age=3600'];
    const nextRandom = createRandomHeaderPicker(miniBank, () => 0);

    const first = nextRandom('');
    // Pretend user manually switched to one of the remaining items in miniBank
    const remaining = miniBank.filter((item) => item !== first);
    const manuallyShown = remaining[0];

    const rest = [];
    let current = manuallyShown;
    for (let i = 0; i < remaining.length - 1; i++) {
      const picked = nextRandom(current);
      assert.notEqual(picked, manuallyShown);
      assert.notEqual(picked, first);
      rest.push(picked);
      current = picked;
    }
    assert.equal(new Set(rest).size, remaining.length - 1);
  });
});

describe('random button dice re-roll', () => {
  it('defines valid pip coordinates for faces 1 through 6', () => {
    for (let face = 1; face <= 6; face++) {
      const pips = DICE_PIPS[face];
      assert.ok(Array.isArray(pips), `Expected pip coordinates array for face ${face}`);
      assert.equal(pips.length, face, `Expected ${face} pips for face ${face}`);
      for (const [cx, cy] of pips) {
        assert.ok(cx > 3 && cx < 13, `Expected cx=${cx} inside die border for face ${face}`);
        assert.ok(cy > 3 && cy < 13, `Expected cy=${cy} inside die border for face ${face}`);
      }
    }
  });

  it('never repeats the current die face across all valid random outputs', () => {
    for (let current = 1; current <= 6; current++) {
      const seen = new Set();
      for (const r of [0, 0.19, 0.2, 0.4, 0.6, 0.8, 0.999999]) {
        const next = nextDieFace(current, () => r);
        assert.ok(next >= 1 && next <= 6, `Expected face in 1..6, got ${next}`);
        assert.notEqual(next, current, `Expected nextDieFace(${current}) not to repeat ${current}`);
        seen.add(next);
      }
      assert.equal(seen.size, 5, `Expected all 5 other faces reachable from ${current}`);
    }
  });

  it('matches initial face 5 pips in index.html', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.ok(html.includes('class="btn-icon dice-icon"'));
    assert.ok(html.includes('data-face="5"'));
    for (const [cx, cy] of DICE_PIPS[5]) {
      assert.ok(html.includes(`<circle cx="${cx}" cy="${cy}" r="0.9"/>`));
    }
  });
});

describe('adversarial audit regressions (all 17 findings)', () => {
  it('#1 excludes s-maxage from hasPositiveTtl when private is set', () => {
    for (const header of [
      'private, s-maxage=3600',
      'private, s-maxage=3600, immutable',
      'private, s-maxage=3600, must-revalidate',
    ]) {
      const { tokens } = parseHeader(header);
      markDiagnostics(tokens);
      const { summary, note } = synthesize(tokens);
      assert.equal(
        summary,
        'Restricted to the user\u2019s browser cache; shared CDNs and proxies must not store it.',
        `Unexpected summary for "${header}"`,
      );
      assert.match(note, /private forbids shared caches from storing/);
    }
  });

  it('#2 marks field-qualified private/no-cache superseded when bare form is also present', () => {
    for (const header of ['private="Set-Cookie", private', 'no-cache="Set-Cookie", no-cache']) {
      const { tokens } = parseHeader(header);
      markDiagnostics(tokens);
      assert.equal(tokens[0].diagnostic, 'superseded', `Expected field-qualified token superseded in "${header}"`);
      assert.equal(tokens[1].diagnostic, undefined, `Expected bare token kept active in "${header}"`);
    }
  });

  it('#3 flags unclosed quotes and whitespace-only quoted field lists and unescapes quoted-pair', () => {
    for (const bad of ['no-cache="Set-Cookie', 'private="Set-Cookie', 'private="   "', 'no-cache="   "', 'private="abc\\"']) {
      const { tokens } = parseHeader(bad);
      assert.equal(tokens[0].diagnostic, 'error', `Expected error for "${bad}"`);
    }

    const escaped = parseHeader('private="Set-Cookie, \\"X-Test\\"", max-age=60').tokens;
    assert.equal(escaped[0].value, 'Set-Cookie, "X-Test"');
    const escapedPair = parseHeader('private="a\\b"').tokens;
    assert.equal(escapedPair[0].value, 'ab');
  });

  it('#4 scopes immutable to Browser/unified tracks and warns with max-age=0 or s-maxage only', () => {
    const zeroMax = parseHeader('public, max-age=0, s-maxage=3600, immutable').tokens;
    markDiagnostics(zeroMax);
    assert.equal(zeroMax[3].diagnostic, 'warning');
    assert.match(synthesize(zeroMax).note, /browser reload optimization.*max-age=0/i);
    assert.doesNotMatch(synthesize(zeroMax).summary, /never revalidated on reload/i);
    const zeroMaxTracks = buildTimelineTracks(zeroMax);
    assert.doesNotMatch(zeroMaxTracks[1].segments[0].label, /immutable/i);

    const sMaxOnly = parseHeader('s-maxage=31536000, immutable').tokens;
    markDiagnostics(sMaxOnly);
    assert.equal(sMaxOnly[1].diagnostic, 'warning');
    assert.match(synthesize(sMaxOnly).note, /browser reload optimization.*s-maxage/i);
    assert.doesNotMatch(synthesize(sMaxOnly).summary, /never revalidated on reload/i);
    const sMaxTracks = buildTimelineTracks(sMaxOnly);
    assert.equal(sMaxTracks[0].scope, 'CDN / shared cache');
    assert.doesNotMatch(sMaxTracks[0].segments[0].label, /immutable/i);
  });

  it('#5 fixes standalone swr/sie grammar and avoids @0 tick when no explicit TTL exists', () => {
    const swrOnly = parseHeader('stale-while-revalidate=60').tokens;
    markDiagnostics(swrOnly);
    assert.equal(
      synthesize(swrOnly).summary,
      'Applies auxiliary caching rules without an explicit freshness lifetime; once stale, serves stale for up to 1 minute while revalidating.',
    );
    assert.equal(buildTimelineTracks(swrOnly)[0].segments[0].tick, 'after expiry');

    const sieOnly = parseHeader('stale-if-error=86400').tokens;
    markDiagnostics(sieOnly);
    assert.equal(
      synthesize(sieOnly).summary,
      'Applies auxiliary caching rules without an explicit freshness lifetime; once stale, serves stale with a fallback of up to 1 day if the origin errors.',
    );
    assert.equal(buildTimelineTracks(sieOnly)[0].segments[0].tick, 'after expiry');
  });

  it('#6 mentions CDN strict revalidation in synthesize() when s-maxage is set', () => {
    const equal = synthesize(parseHeader('public, max-age=31536000, s-maxage=31536000').tokens);
    assert.match(equal.summary, /strictly by CDNs/);

    const diff = synthesize(parseHeader('s-maxage=60, max-age=3600').tokens);
    assert.match(diff.summary, /strictly by CDNs/);
  });

  it('#7 drops redundant "(strictly by CDNs)" and warns on s-maxage + proxy-revalidate', () => {
    const { tokens } = parseHeader('s-maxage=3600, proxy-revalidate');
    markDiagnostics(tokens);
    const res = synthesize(tokens);
    assert.equal(
      res.summary,
      'Cached by shared CDNs for 1 hour, then strictly revalidated with the origin before reuse.',
    );
    assert.equal(tokens[1].diagnostic, 'superseded');
    assert.match(res.note, /s-maxage already implies proxy-revalidate/);
  });

  it('#8 treats numerically identical delta-seconds duplicates (060 vs 60) as redundant, not conflicting', () => {
    const { tokens } = parseHeader('max-age=060, max-age=60');
    markDiagnostics(tokens);
    assert.equal(tokens[1].diagnostic, 'superseded');
    assert.equal(synthesize(tokens).note, 'Note: max-age appears more than once; duplicates are redundant.');
  });

  it('#9 clarifies overlapping swr and sie timeline labels', () => {
    const sieShorter = buildTimelineTracks(parseHeader('max-age=60, stale-while-revalidate=3600, stale-if-error=30').tokens);
    assert.equal(sieShorter[0].segments[1].label, 'Stale · +1h (error · +30s)');

    const sieLonger = buildTimelineTracks(parseHeader('max-age=60, stale-while-revalidate=30, stale-if-error=3600').tokens);
    assert.equal(sieLonger[0].segments[2].label, 'On error · +59m 30s (1h from stale)');
  });

  it('#10 applies strict-cache caveat consistently to must-revalidate and proxy-revalidate with swr/sie', () => {
    const mrSie = synthesize(parseHeader('public, max-age=60, stale-if-error=300, must-revalidate').tokens);
    assert.match(mrSie.summary, /strict caches may refuse stale due to must-revalidate/);

    const prSwr = synthesize(parseHeader('proxy-revalidate, max-age=60, stale-while-revalidate=30').tokens);
    assert.match(prSwr.summary, /strict caches may refuse stale due to proxy-revalidate/);
  });

  it('#11 uses grammatical "with a fallback of up to <duration>" phrasing', () => {
    const res = synthesize(parseHeader('max-age=300, stale-if-error=10800, stale-while-revalidate=10800, public').tokens);
    assert.match(res.summary, /with a fallback of up to 3 hours if the origin errors/);
  });

  it('#12 warns when overflowing delta-seconds is clamped to MAX_DELTA_SECONDS', () => {
    const { tokens } = parseHeader('max-age=99999999999999999999');
    markDiagnostics(tokens);
    assert.equal(tokens[0].secs, MAX_DELTA_SECONDS);
    assert.equal(tokens[0].diagnostic, 'warning');
    assert.match(synthesize(tokens).note, /clamped to 10,000 years/);
  });

  it('#13 warns when whitespace appears around "=" in directives', () => {
    for (const header of ['max-age = 60', 'max-age= 60', 'max-age =60']) {
      const { tokens } = parseHeader(header);
      markDiagnostics(tokens);
      assert.equal(tokens[0].diagnostic, 'warning', `Expected warning for "${header}"`);
      assert.match(synthesize(tokens).note, /whitespace around "=" in max-age/);
    }
  });

  it('#14 adds getUseCase() branches for s-maxage < max-age and s-maxage=0', () => {
    assert.match(
      getUseCase(parseHeader('s-maxage=60, max-age=3600').tokens),
      /shorter CDN edge TTL/i,
    );
    assert.match(
      getUseCase(parseHeader('s-maxage=0, max-age=3600').tokens),
      /shared CDNs always revalidate/i,
    );
  });

  it('#15 appends short-TTL caveat to getUseCase() for immutable with short max-age', () => {
    const text = getUseCase(parseHeader('public, max-age=60, immutable').tokens);
    assert.match(text, /content-hashed static assets/i);
    assert.match(text, /short 1 minute max-age/i);
  });

  it('#16 uses "while fresh" and "once expired" phrasing for immutable', () => {
    const res = synthesize(parseHeader('public, max-age=31536000, immutable').tokens);
    assert.match(res.summary, /never revalidated on reload while fresh/);
    assert.match(res.summary, /once expired/);
  });

  it('#17 formats multi-unit durations with "and" instead of ambiguous commas', () => {
    assert.equal(formatDuration(946708560), '30 years and 7 days');
    const res = synthesize(parseHeader('public, max-age=946708560').tokens);
    assert.equal(
      res.summary,
      'Cached by browsers and CDNs for 30 years and 7 days, then revalidated with the origin on the next request.',
    );
  });
});

describe('P1 audit fixes (#4, #5, #6, #7, #8)', () => {
  it('#4 scopes targeted CDN headers (CDN-Cache-Control / Surrogate-Control) to shared caches only', () => {
    const cdnOpts = { scope: 'cdn', headerName: 'cdn-cache-control' };
    const maxAgeParsed = parseHeader('max-age=3600', cdnOpts);
    markDiagnostics(maxAgeParsed.tokens, cdnOpts);
    const maxAgeSyn = synthesize(maxAgeParsed.tokens, cdnOpts);
    assert.doesNotMatch(maxAgeSyn.summary, /browser/i);
    assert.match(maxAgeSyn.summary, /shared CDNs for 1 hour/i);
    assert.doesNotMatch(maxAgeParsed.tokens[0].title, /browser/i);
    assert.match(maxAgeParsed.tokens[0].title, /CDN fresh/i);
    assert.match(maxAgeParsed.tokens[0].body, /Browsers ignore this header/i);

    const maxAgeTracks = buildTimelineTracks(maxAgeParsed.tokens, cdnOpts);
    assert.equal(maxAgeTracks.length, 1);
    assert.equal(maxAgeTracks[0].scope, 'CDN / shared cache');
    assert.match(getUseCase(maxAgeParsed.tokens, cdnOpts), /CDN edge/i);
    assert.doesNotMatch(getUseCase(maxAgeParsed.tokens, cdnOpts), /bfcache/i);

    const noStoreParsed = parseHeader('no-store', cdnOpts);
    markDiagnostics(noStoreParsed.tokens, cdnOpts);
    const noStoreSyn = synthesize(noStoreParsed.tokens, cdnOpts);
    assert.doesNotMatch(noStoreSyn.summary, /browser/i);
    assert.match(noStoreSyn.summary, /Never stored by CDNs or targeted shared caches/i);
    assert.doesNotMatch(getUseCase(noStoreParsed.tokens, cdnOpts), /bfcache/i);
    assert.deepEqual(buildTimelineTracks(noStoreParsed.tokens, cdnOpts), []);

    const noCacheParsed = parseHeader('no-cache', cdnOpts);
    markDiagnostics(noCacheParsed.tokens, cdnOpts);
    assert.doesNotMatch(synthesize(noCacheParsed.tokens, cdnOpts).summary, /browser/i);
    assert.match(synthesize(noCacheParsed.tokens, cdnOpts).summary, /Stored by CDNs and shared caches/i);

    const privParsed = parseHeader('private, max-age=3600', cdnOpts);
    markDiagnostics(privParsed.tokens, cdnOpts);
    assert.equal(privParsed.tokens[1].diagnostic, 'superseded');
    assert.match(synthesize(privParsed.tokens, cdnOpts).summary, /Not stored by CDNs/i);
    assert.deepEqual(buildTimelineTracks(privParsed.tokens, cdnOpts), []);

    const diffTtl = parseHeader('max-age=60, s-maxage=3600', cdnOpts);
    markDiagnostics(diffTtl.tokens, cdnOpts);
    assert.equal(diffTtl.tokens[0].diagnostic, 'superseded');
    assert.match(synthesize(diffTtl.tokens, cdnOpts).summary, /Cached by shared CDNs for 1 hour/i);
    assert.match(synthesize(diffTtl.tokens, cdnOpts).note, /s-maxage overrides max-age/i);

    const immParsed = parseHeader('max-age=3600, immutable', cdnOpts);
    markDiagnostics(immParsed.tokens, cdnOpts);
    assert.equal(immParsed.tokens[1].diagnostic, 'warning');
    assert.match(synthesize(immParsed.tokens, cdnOpts).note, /browser reload optimization/i);

    // Default scope='all' stays backwards compatible
    const defaultParsed = parseHeader('max-age=3600');
    assert.match(synthesize(defaultParsed.tokens).summary, /browsers and CDNs/i);
  });

  it('#4 recognizes Surrogate-Control: content="ESI/1.0" as a valid scope directive', () => {
    const scOpts = { scope: 'cdn', headerName: 'surrogate-control' };
    const { tokens } = parseHeader('Surrogate-Control: content="ESI/1.0", max-age=300', scOpts);
    markDiagnostics(tokens, scOpts);
    assert.equal(tokens.length, 2);
    assert.equal(tokens[0].name, 'content');
    assert.equal(tokens[0].value, 'ESI/1.0');
    assert.equal(tokens[0].role, 'scope');
    assert.equal(tokens[0].diagnostic, undefined);
    assert.match(tokens[0].body, /ESI\/1\.0/);
    assert.match(synthesize(tokens, scOpts).summary, /Requires surrogate capability ESI\/1\.0/);

    const contentOnly = parseHeader('content="ESI/1.0"', scOpts).tokens;
    assert.equal(contentOnly[0].diagnostic, undefined);
    assert.match(synthesize(contentOnly, scOpts).summary, /surrogate capability requirements \(ESI\/1\.0\)/);
    assert.match(getUseCase(contentOnly, scOpts), /ESI/i);

    // Empty or missing content value is invalid
    const emptyContent = parseHeader('content=""', scOpts).tokens;
    assert.equal(emptyContent[0].diagnostic, 'error');

    // In regular Cache-Control, content is still an unknown directive error
    const ccContent = parseHeader('content="ESI/1.0"').tokens;
    assert.equal(ccContent[0].diagnostic, 'error');
  });

  it('#4 maintains bidirectional diagnostic/note invariant in CDN scope', () => {
    const cdnOpts = { scope: 'cdn', headerName: 'cdn-cache-control' };
    const cases = [
      'max-age=3600',
      'no-store',
      'no-store, max-age=3600',
      'private',
      'private, max-age=3600',
      'private, no-cache',
      'no-cache',
      'no-cache, max-age=3600',
      'max-age=60, s-maxage=3600',
      'max-age=3600, s-maxage=3600',
      'max-age=3600, immutable',
      's-maxage=3600, proxy-revalidate',
      'must-understand',
      'stale-while-revalidate=60',
    ];
    for (const header of cases) {
      const { tokens } = parseHeader(header, cdnOpts);
      markDiagnostics(tokens, cdnOpts);
      const { note } = synthesize(tokens, cdnOpts);
      const hasNote = note.length > 0;
      const hasWarningUnderline = tokens.some((t) => t.diagnostic === 'superseded' || t.diagnostic === 'warning');
      assert.equal(hasNote, hasWarningUnderline, `CDN invariant mismatch for "${header}": note="${note}"`);
    }
  });

  it('#5 qualifies HTTP Archive fact prose as mobile root-page responses with Cache-Control', () => {
    const samples = [
      'public, max-age=31536000, immutable',
      'no-cache, no-store, must-revalidate',
      'no-cache, must-revalidate',
      'no-cache',
      'no-store',
      'post-check=0',
      'max-age=31557600',
      'max-age=315360000',
      'stale-while-revalidate=60',
      'stale-if-error=86400',
      'max-age=31536000',
      'immutable',
      's-maxage=3600',
      'max-age=2592000',
      'max-age=86400',
      'max-age=604800',
      'max-age=3600',
      'max-age=0',
    ];
    for (const header of samples) {
      const fact = getArchiveFact(parseHeader(header).tokens);
      assert.ok(fact, `Expected fact for "${header}"`);
      assert.match(fact, /of mobile root-page responses with Cache-Control/, `Unexpected fact prose for "${header}": ${fact}`);
      assert.doesNotMatch(fact, /responses across the web/i);
    }
  });

  it('#6 splits multi-block curl -iL redirects and 1xx responses, defaulting to the final block', async () => {
    const { parseRawHttpHeaders } = await import('./http-parser.mjs');

    const redirectRaw = [
      'HTTP/2 301',
      'location: https://example.com/',
      'cache-control: max-age=31536000',
      '',
      'HTTP/2 200',
      'cache-control: no-store',
      'content-type: text/html',
    ].join('\n');
    const redirectRes = parseRawHttpHeaders(redirectRaw);
    assert.equal(redirectRes.statusLine, 'HTTP/2 200');
    assert.equal(redirectRes.skippedBlocks, 1);
    assert.equal(redirectRes.blocks.length, 2);
    assert.deepEqual(
      redirectRes.entries.map((e) => `${e.name}: ${e.value}`),
      ['cache-control: no-store', 'content-type: text/html'],
    );
    assert.equal(redirectRes.blocks[0].statusLine, 'HTTP/2 301');

    // 103 Early Hints without blank line before 200 OK
    const earlyHintsRaw = [
      'HTTP/2 103',
      'link: </app.js>; rel=preload; as=script',
      'HTTP/2 200',
      'cache-control: public, max-age=3600',
    ].join('\n');
    const earlyHintsRes = parseRawHttpHeaders(earlyHintsRaw);
    assert.equal(earlyHintsRes.statusLine, 'HTTP/2 200');
    assert.equal(earlyHintsRes.skippedBlocks, 1);
    assert.deepEqual(
      earlyHintsRes.entries.map((e) => `${e.name}: ${e.value}`),
      ['cache-control: public, max-age=3600'],
    );

    // 100 Continue with no headers followed by 200 OK
    const continueRaw = [
      'HTTP/1.1 100 Continue',
      '',
      'HTTP/1.1 200 OK',
      'Content-Type: text/plain',
    ].join('\n');
    const continueRes = parseRawHttpHeaders(continueRaw);
    assert.equal(continueRes.statusLine, 'HTTP/1.1 200 OK');
    assert.equal(continueRes.skippedBlocks, 1);
    assert.equal(continueRes.entries.length, 1);
    assert.equal(continueRes.entries[0].name, 'content-type');
  });

  it('#7 fixes all 5 Age and Expires interplay bugs', async () => {
    const { parseRawHttpHeaders } = await import('./http-parser.mjs');
    const { analyzeResponseInterplay } = await import('./interplay.mjs');

    // (a) Skip Age interplay when no-store or bare no-cache
    const noStoreAge = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: no-store, max-age=3600',
      'Age: 500',
    ].join('\n')).entries);
    assert.ok(!noStoreAge.byGroup.caching.some((f) => f.ruleId.startsWith('http-interplay-age-')));

    const noCacheAge = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: no-cache, max-age=3600',
      'Age: 500',
    ].join('\n')).entries);
    assert.ok(!noCacheAge.byGroup.caching.some((f) => f.ruleId.startsWith('http-interplay-age-')));

    // (b) Ignore s-maxage when private is set
    const privSMaxAge = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: private, max-age=3600, s-maxage=60',
      'Age: 100',
    ].join('\n')).entries);
    const privAgeNote = privSMaxAge.byGroup.caching.find((f) => f.ruleId.startsWith('http-interplay-age-'));
    assert.ok(privAgeNote);
    assert.equal(privAgeNote.ruleId, 'http-interplay-age-remaining');
    assert.match(privAgeNote.message, /1 hour/);

    // (c) Distinguish s-maxage vs max-age for Expires
    const sMaxExpires = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: s-maxage=3600',
      'Expires: Wed, 21 Oct 2027 07:28:00 GMT',
    ].join('\n')).entries);
    const sMaxExpNote = sMaxExpires.byGroup.caching.find((f) => f.ruleId === 'http-interplay-maxage-overrides-expires');
    assert.ok(sMaxExpNote);
    assert.match(sMaxExpNote.message, /s-maxage overrides Expires for shared caches\/CDNs/i);
    assert.match(sMaxExpNote.message, /browsers ignore s-maxage and still evaluate Expires/i);

    const bothExpires = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: max-age=60, s-maxage=3600',
      'Expires: Wed, 21 Oct 2027 07:28:00 GMT',
    ].join('\n')).entries);
    const bothExpNote = bothExpires.byGroup.caching.find((f) => f.ruleId === 'http-interplay-maxage-overrides-expires');
    assert.ok(bothExpNote);
    assert.match(bothExpNote.message, /s-maxage overrides Expires.*max-age overrides Expires/i);

    // (d) Report both CDN and browser freshness when max-age and s-maxage differ
    const diffAge = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: s-maxage=60, max-age=3600',
      'Age: 100',
    ].join('\n')).entries);
    const diffAgeNote = diffAge.byGroup.caching.find((f) => f.ruleId === 'http-interplay-age-exceeds-ttl');
    assert.ok(diffAgeNote);
    assert.equal(diffAgeNote.severity, 'warning');
    assert.match(diffAgeNote.message, /CDN is stale/i);
    assert.match(diffAgeNote.message, /browser has 58 minutes and 20 seconds remaining/i);

    // (e) Clamp huge Age values to safe integer without float precision loss
    const hugeAge = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: max-age=3600',
      'Age: 999999999999999999999999',
    ].join('\n')).entries);
    const hugeAgeNote = hugeAge.byGroup.caching.find((f) => f.ruleId === 'http-interplay-age-exceeds-ttl');
    assert.ok(hugeAgeNote);
    assert.match(hugeAgeNote.message, /extreme value, clamped/i);
    assert.doesNotMatch(hugeAgeNote.message, /31709791983764584/);
  });

  it('#8 uses first-wins for duplicate Cache-Control numeric directives and warns on cross-header conflicts', async () => {
    const { parseRawHttpHeaders } = await import('./http-parser.mjs');
    const { analyzeResponseInterplay } = await import('./interplay.mjs');

    const conflictRes = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: public, max-age=3600',
      'Cache-Control: max-age=60',
      'Age: 100',
    ].join('\n')).entries);
    // First-wins: max-age=3600 leaves 58m 20s remaining (not stale against 60s)
    const ageNote = conflictRes.byGroup.caching.find((f) => f.ruleId.startsWith('http-interplay-age-'));
    assert.ok(ageNote);
    assert.equal(ageNote.ruleId, 'http-interplay-age-remaining');
    assert.match(ageNote.message, /58 minutes and 20 seconds/);

    // Emits conflicting duplicate warning across multiple Cache-Control headers
    const dupWarn = conflictRes.byGroup.caching.find((f) => f.ruleId === 'http-interplay-cc-conflicting-duplicate');
    assert.ok(dupWarn);
    assert.equal(dupWarn.severity, 'warning');
    assert.match(dupWarn.message, /max-age/);

    // Numerically identical values across headers do not trigger a conflict warning
    const identicalRes = analyzeResponseInterplay(parseRawHttpHeaders([
      'Cache-Control: max-age=060',
      'Cache-Control: max-age=60',
    ].join('\n')).entries);
    assert.ok(!identicalRes.byGroup.caching.some((f) => f.ruleId === 'http-interplay-cc-conflicting-duplicate'));
  });

  it('guards prototype-chain keys in canonicalHeaderName and classifyHeaderGroup', async () => {
    const { canonicalHeaderName, classifyHeaderGroup } = await import('./http-parser.mjs');
    for (const [key, expectedCanonical] of [
      ['__proto__', '__proto__'],
      ['constructor', 'Constructor'],
      ['toString', 'Tostring'],
      ['hasOwnProperty', 'Hasownproperty'],
    ]) {
      assert.equal(canonicalHeaderName(key), expectedCanonical);
      assert.equal(classifyHeaderGroup(key), 'other');
    }
  });
});




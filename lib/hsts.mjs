/**
 * RFC 6797 Strict-Transport-Security (HSTS) parser, directive validator,
 * preload eligibility checker, and plain-English synthesizer.
 *
 * @module lib/hsts
 */

import { formatDuration } from './duration.mjs';
import { CITATIONS } from './citations.mjs';

export const ONE_YEAR_SECONDS = 31536000;
export const TWO_YEARS_SECONDS = 63072000;

export const HSTS_ROLES = Object.freeze([
  { role: 'freshness', label: 'Duration', examples: ['max-age=63072000', 'max-age=31536000'] },
  { role: 'scope', label: 'Subdomains', examples: ['includeSubDomains'] },
  { role: 'revalidate', label: 'Preload', examples: ['preload'] },
  { role: 'restrict', label: 'Disabled / Weak', examples: ['max-age=0', 'max-age=300'] },
  { role: 'unknown', label: 'Invalid / Unknown', examples: ['duplicate', 'unknown'] },
]);

export const HSTS_DIRECTIVE_ROLES = Object.freeze({
  'max-age': 'freshness',
  includesubdomains: 'scope',
  preload: 'revalidate',
});

export const HSTS_BANK = Object.freeze([
  'max-age=63072000; includeSubDomains; preload',
  'max-age=31536000; includeSubDomains; preload',
  'max-age=31536000; includeSubDomains',
  'max-age=31536000',
  'max-age=31536000; preload',
  'max-age=86400; includeSubDomains',
  'max-age=300; preload',
  'max-age=300',
  'max-age=0',
]);

function parseDirective(raw, index, seen) {
  const trimmed = raw.trim();
  const eq = trimmed.indexOf('=');
  const nameRaw = eq === -1 ? trimmed : trimmed.slice(0, eq).trim();
  const name = nameRaw.toLowerCase();
  const hasEq = eq !== -1;
  const valRaw = hasEq ? trimmed.slice(eq + 1).trim() : null;
  const isDuplicate = seen.has(name);
  seen.add(name);

  if (isDuplicate) {
    return {
      index,
      raw: trimmed,
      directive: name,
      value: valRaw,
      role: 'unknown',
      title: `Duplicate ${nameRaw} (ignored)`,
      detail: 'RFC 6797 forbids duplicate HSTS directives; browsers may ignore duplicates or reject the header.',
      warn: true,
      invalid: false,
      meta: { isDuplicate: true, maxAge: null },
    };
  }

  if (name === 'max-age') {
    const cleanVal = hasEq ? valRaw.replace(/^"([^"]*)"$/, '$1') : '';
    const valid = hasEq && /^\d+$/.test(cleanVal);
    if (!valid) {
      return {
        index,
        raw: trimmed,
        directive: 'max-age',
        value: valRaw,
        role: 'unknown',
        title: 'Invalid HSTS max-age',
        detail: 'max-age requires a non-negative integer number of seconds (e.g., max-age=31536000).',
        warn: false,
        invalid: true,
        meta: { isDuplicate: false, maxAge: null },
      };
    }

    const parsedNum = Number(cleanVal);
    if (!Number.isSafeInteger(parsedNum)) {
      return {
        index,
        raw: trimmed,
        directive: 'max-age',
        value: cleanVal,
        role: 'freshness',
        title: 'HTTPS permanently (very large max-age)',
        detail: 'Exceeds JavaScript safe integer range; browsers clamp extreme values to a long-lived HTTPS duration.',
        warn: true,
        invalid: false,
        meta: { isDuplicate: false, maxAge: TWO_YEARS_SECONDS, isOverflow: true },
      };
    }

    const sec = parsedNum;
    if (sec === 0) {
      return {
        index,
        raw: trimmed,
        directive: 'max-age',
        value: cleanVal,
        role: 'restrict',
        title: 'Disables HSTS immediately',
        detail: 'Tells browsers to forget this host from their HSTS list (does not undo preload-list entries).',
        warn: true,
        invalid: false,
        meta: { isDuplicate: false, maxAge: 0 },
      };
    }

    const duration = formatDuration(sec);
    const isShort = sec < ONE_YEAR_SECONDS;
    const isVeryShort = sec <= 3600;
    const isTwoYears = sec >= TWO_YEARS_SECONDS;

    let title = `HTTPS for ${duration}`;
    let detail = 'Browsers automatically upgrade HTTP requests for this host to HTTPS and refuse invalid certificates.';
    let role = 'freshness';

    if (isVeryShort) {
      role = 'restrict';
      title = `Short test: ${duration}`;
      detail = 'Safe for initial HSTS rollout testing so mistakes expire quickly. Increase to at least 1 year (31536000) for production.';
    } else if (isShort) {
      role = 'restrict';
      title = `Short HSTS: ${duration}`;
      detail = 'Enforces HTTPS, but shorter than the 1-year minimum (31536000) required for HSTS preloading.';
    } else if (isTwoYears) {
      detail = 'Meets the recommended 2-year duration for production and HSTS preload lists.';
    } else {
      detail = 'Meets the 1-year minimum for HSTS preloading; 2 years (63072000) is commonly recommended.';
    }

    return {
      index,
      raw: trimmed,
      directive: 'max-age',
      value: cleanVal,
      role,
      title,
      detail,
      warn: isShort,
      invalid: false,
      meta: { isDuplicate: false, maxAge: sec },
    };
  }

  if (name === 'includesubdomains') {
    if (hasEq) {
      return {
        index,
        raw: trimmed,
        directive: 'includesubdomains',
        value: valRaw,
        role: 'unknown',
        title: 'Unexpected value on includeSubDomains',
        detail: 'includeSubDomains is a flag directive and must not take a value.',
        warn: true,
        invalid: false,
        meta: { isDuplicate: false, maxAge: null },
      };
    }
    return {
      index,
      raw: trimmed,
      directive: 'includesubdomains',
      value: null,
      role: 'scope',
      title: 'Covers all subdomains',
      detail: 'Applies HTTPS enforcement to every subdomain under this host. Verify every subdomain supports HTTPS first; a misconfigured long max-age can lock users out until it expires.',
      warn: false,
      invalid: false,
      meta: { isDuplicate: false, maxAge: null },
    };
  }

  if (name === 'preload') {
    if (hasEq) {
      return {
        index,
        raw: trimmed,
        directive: 'preload',
        value: valRaw,
        role: 'unknown',
        title: 'Unexpected value on preload',
        detail: 'preload is a flag directive and must not take a value.',
        warn: true,
        invalid: false,
        meta: { isDuplicate: false, maxAge: null },
      };
    }
    return {
      index,
      raw: trimmed,
      directive: 'preload',
      value: null,
      role: 'revalidate',
      title: 'Preload intent signal',
      detail: 'Non-standard flag signaling eligibility for browser built-in HSTS preload lists (hstspreload.org).',
      warn: false,
      invalid: false,
      meta: { isDuplicate: false, maxAge: null },
    };
  }

  return {
    index,
    raw: trimmed,
    directive: name,
    value: valRaw,
    role: 'unknown',
    title: `Unknown directive (${nameRaw})`,
    detail: 'Not a standard RFC 6797 HSTS directive; browsers ignore unrecognized directives.',
    warn: true,
    invalid: false,
    meta: { isDuplicate: false, maxAge: null },
  };
}

/**
 * Parse a Strict-Transport-Security header value into syntax segments and tokens.
 *
 * @param {string} rawInput
 * @returns {{ raw: string, segments: Array<any>, tokens: Array<any> }}
 */
export function parseHstsHeader(rawInput) {
  let raw = String(rawInput || '');
  raw = raw.replace(/^\s*strict-transport-security\s*:\s*/i, '');

  const segments = [];
  const tokens = [];
  const seen = new Set();

  if (!raw.trim()) {
    return { raw, segments, tokens };
  }

  let cursor = 0;
  while (cursor <= raw.length) {
    const semi = raw.indexOf(';', cursor);
    const end = semi === -1 ? raw.length : semi;
    const slice = raw.slice(cursor, end);

    const leadLen = (slice.match(/^\s*/) || [''])[0].length;
    const trailLen = (slice.match(/\s*$/) || [''])[0].length;
    const trimmed = slice.trim();

    if (leadLen > 0) segments.push({ type: 'sep', text: slice.slice(0, leadLen) });
    if (trimmed.length > 0) {
      const token = parseDirective(trimmed, tokens.length, seen);
      tokens.push(token);
      segments.push({ type: 'token', text: trimmed, token });
    }
    if (trailLen > 0 && trimmed.length > 0) {
      segments.push({ type: 'sep', text: slice.slice(slice.length - trailLen) });
    }
    if (semi === -1) break;
    segments.push({ type: 'sep', text: ';' });
    cursor = semi + 1;
  }

  // Cross-directive diagnostics (preload prerequisites, max-age=0 interactions)
  const maxAgeTok = tokens.find((t) => t.directive === 'max-age' && !t.meta.isDuplicate);
  const subTok = tokens.find((t) => t.directive === 'includesubdomains' && !t.meta.isDuplicate && t.value === null);
  const preloadTok = tokens.find((t) => t.directive === 'preload' && !t.meta.isDuplicate && t.value === null);
  const maxAge = maxAgeTok && typeof maxAgeTok.meta.maxAge === 'number' ? maxAgeTok.meta.maxAge : null;

  if (preloadTok && !preloadTok.invalid) {
    if (maxAge === 0) {
      preloadTok.warn = true;
      preloadTok.role = 'restrict';
      preloadTok.title = 'Redundant when disabling HSTS';
      preloadTok.detail = 'Remove preload when disabling HSTS; max-age=0 does not remove a domain from built-in browser preload lists.';
    } else {
      const missing = [];
      if (maxAge === null || maxAge < ONE_YEAR_SECONDS) missing.push('max-age >= 31536000 (1 year)');
      if (!subTok) missing.push('includeSubDomains');
      if (missing.length > 0) {
        preloadTok.warn = true;
        preloadTok.role = 'restrict';
        preloadTok.title = 'Preload requirements not met';
        preloadTok.detail = `HSTS preload requires ${missing.join(' and ')}. Browsers will not preload this header as written.`;
      } else {
        preloadTok.title = 'HSTS preload eligible';
        preloadTok.detail = 'Meets header requirements for submission to browser built-in HSTS preload lists (hstspreload.org). Preloading is difficult to undo, so verify HTTPS across all subdomains first.';
      }
    }
  }

  if (maxAge === 0 && subTok) {
    subTok.warn = true;
    subTok.detail = 'Redundant with max-age=0; browsers clear the entire host entry when max-age is 0.';
  }

  return { raw, segments, tokens };
}

/**
 * Synthesize a concrete plain-English summary and actionable recommendation for HSTS.
 *
 * @param {Array<any>} tokens
 * @returns {{ summary: string, bestFor: string | null, note: string | null, fact: null }}
 */
export function synthesizeHsts(tokens) {
  if (!tokens || tokens.length === 0) {
    return {
      summary: 'Empty Strict-Transport-Security header (no HTTPS enforcement applied).',
      bestFor: null,
      note: 'Add max-age=31536000 (or 63072000) to enforce HTTPS.',
      fact: null,
    };
  }

  const maxAgeTok = tokens.find((t) => t.directive === 'max-age' && !t.meta.isDuplicate);
  const subTok = tokens.find((t) => t.directive === 'includesubdomains' && !t.meta.isDuplicate && t.value === null);
  const preloadTok = tokens.find((t) => t.directive === 'preload' && !t.meta.isDuplicate && t.value === null);
  const maxAge = maxAgeTok && typeof maxAgeTok.meta.maxAge === 'number' ? maxAgeTok.meta.maxAge : null;

  if (!maxAgeTok) {
    return {
      summary: 'Invalid HSTS header: missing required max-age directive.',
      bestFor: null,
      note: 'Browsers ignore Strict-Transport-Security headers without max-age. Add max-age=31536000 (or higher).',
      fact: null,
    };
  }

  if (maxAgeTok.invalid) {
    return {
      summary: 'Invalid HSTS header: max-age could not be parsed.',
      bestFor: null,
      note: 'Set max-age to a non-negative integer number of seconds (e.g., max-age=31536000).',
      fact: null,
    };
  }

  if (maxAge === 0) {
    return {
      summary: 'Disables HSTS and tells browsers to stop forcing HTTPS for this host.',
      bestFor: 'Safely rolling back HSTS on a host that is not in the browser preload list.',
      note: preloadTok
        ? 'Remove preload when disabling HSTS; max-age=0 does not remove a domain from built-in browser preload lists.'
        : 'Once a host is submitted to browser preload lists, max-age=0 will not remove it immediately.',
      fact: null,
    };
  }

  const duration = maxAgeTok.meta.isOverflow
    ? 'an extreme duration (clamped by browsers)'
    : formatDuration(maxAge);
  const scopePhrase = subTok ? 'this host and all subdomains' : 'this host only';
  const hasDuplicates = tokens.some((t) => t.meta && t.meta.isDuplicate);
  const hasMalformedFlag = tokens.some((t) => (t.directive === 'includesubdomains' || t.directive === 'preload') && t.value !== null);
  const meetsPreload = Boolean(preloadTok && subTok && maxAge >= ONE_YEAR_SECONDS && !hasDuplicates && !hasMalformedFlag);

  let summary = '';
  let bestFor = null;
  let bestForSource = null;
  const noteItems = [];

  if (meetsPreload) {
    summary = `Forces HTTPS on ${scopePhrase} for ${duration} and qualifies for HSTS preloading.`;
    bestFor = 'Maximum protection against protocol downgrade and first-visit HTTP attacks.';
    bestForSource = CITATIONS.mwgHsts;
  } else if (maxAge < ONE_YEAR_SECONDS) {
    summary = `Forces HTTPS on ${scopePhrase} for ${duration} (short rollout window).`;
    bestFor = maxAge <= 3600
      ? 'Testing HTTPS enforcement safely before committing to a longer duration.'
      : 'Gradual HSTS rollout before extending to 1 year or more.';
    bestForSource = CITATIONS.mwgHsts;
    noteItems.push({
      text: 'increase max-age to at least 31536000 (1 year) or 63072000 (2 years) once HTTPS is verified',
      source: CITATIONS.mwgHsts,
    });
  } else {
    summary = `Forces HTTPS on ${scopePhrase} for ${duration}.`;
    bestFor = 'Preventing protocol downgrade and SSL-stripping attacks.';
  }

  if (hasDuplicates) {
    noteItems.unshift({
      text: 'remove duplicate directives; RFC 6797 forbids duplicates and browsers may reject the entire header',
      source: null,
    });
  }
  if (hasMalformedFlag) {
    noteItems.unshift({
      text: 'remove "=value" from flag directives (includeSubDomains and preload take no value)',
      source: null,
    });
  }
  if (preloadTok && !meetsPreload && !hasDuplicates && !hasMalformedFlag) {
    const missing = [];
    if (maxAge < ONE_YEAR_SECONDS) missing.push('max-age >= 31536000');
    if (!subTok) missing.push('includeSubDomains');
    noteItems.unshift({
      text: `add ${missing.join(' and ')} to satisfy HSTS preload requirements`,
      source: CITATIONS.mwgHsts,
    });
  } else if (!subTok && maxAge >= ONE_YEAR_SECONDS && !hasMalformedFlag) {
    noteItems.push({
      text: 'add includeSubDomains if every subdomain serves valid HTTPS',
      source: CITATIONS.mwgHsts,
    });
  } else if (subTok && !preloadTok && maxAge >= ONE_YEAR_SECONDS && !hasMalformedFlag) {
    noteItems.push({
      text: 'add preload if you plan to submit this domain to hstspreload.org',
      source: CITATIONS.mwgHsts,
    });
  }

  const visibleNotes = noteItems.slice(0, 2);
  const note = visibleNotes.length > 0
    ? `${visibleNotes.map((n) => n.text).join('; ').replace(/^./, (c) => c.toUpperCase())}.`
    : null;
  const noteSource = visibleNotes.find((n) => n.source)?.source || null;

  return {
    summary,
    bestFor,
    bestForSource,
    note,
    noteSource,
    fact: null,
  };
}

/**
 * Full HSTS plate analysis used by both headers-app.mjs and lib/companions.mjs.
 *
 * @param {string} rawValue
 * @returns {{ segments: Array<any>, tokens: Array<any>, synthesis: { summary: string, bestFor: string | null, note: string | null, fact: null } }}
 */
export function analyzeHstsHeader(rawValue) {
  const { segments, tokens } = parseHstsHeader(rawValue);
  const synthesis = synthesizeHsts(tokens);
  return { segments, tokens, synthesis };
}

/**
 * Pure one-click quick-fix engine for single HTTP headers and cross-header interplay.
 * Produces deterministic, spec-accurate repairs only when an actionable diagnostic
 * exists, preserving user intent and supporting full undo/redo in the UI.
 *
 * @module lib/quick-fixes
 */

import { findClosestDirective } from './cache-control.mjs';
import { MAX_COOKIE_LIFETIME_SECONDS } from './set-cookie.mjs';
import { ONE_YEAR_SECONDS } from './hsts.mjs';
import { canonicalHeaderName, classifyHeaderGroup } from './http-parser.mjs';

const CSP_UNQUOTED_KEYWORDS = new Set([
  'self',
  'none',
  'unsafe-inline',
  'unsafe-eval',
  'wasm-unsafe-eval',
  'unsafe-hashes',
  'strict-dynamic',
  'report-sample',
]);

const CSP_UNQUOTED_NONCE_HASH_RE = /^(?:nonce|sha(?:256|384|512))-\S+$/i;

const CLEAR_SITE_DATA_CANONICAL = Object.freeze({
  cache: '"cache"',
  cookies: '"cookies"',
  storage: '"storage"',
  executioncontexts: '"executionContexts"',
  clienthints: '"clientHints"',
  '*': '"*"',
});

function hasAnyDiagnostic(tokens) {
  return Array.isArray(tokens) && tokens.some(
    (t) => t.invalid || t.warn || t.diagnostic === 'error' || t.diagnostic === 'warning' || t.diagnostic === 'superseded',
  );
}

function fixCacheControl(rawValue, tokens) {
  const legacyOrRequest = new Set(['post-check', 'pre-check', 'max-stale', 'min-fresh', 'only-if-cached']);

  // 1. Typo repair (only when a close known directive exists)
  let fixedTypo = false;
  const typoRepaired = [];
  for (const t of tokens) {
    if (t.diagnostic === 'error' && !legacyOrRequest.has(t.name)) {
      const suggestion = findClosestDirective(t.name);
      if (suggestion) {
        const suffix = t.value !== null ? `=${t.value}` : '';
        typoRepaired.push(`${suggestion}${suffix}`);
        fixedTypo = true;
        continue;
      }
    }
    if (legacyOrRequest.has(t.name)) {
      continue;
    }
    typoRepaired.push(t.raw);
  }
  if (fixedTypo && typoRepaired.length > 0) {
    const nextValue = typoRepaired.join(', ');
    if (nextValue !== rawValue.trim()) {
      return {
        label: 'Fix typo',
        nextValue,
        announcement: `Fixed directive typo to ${nextValue}.`,
      };
    }
  }

  // 2. Strip superseded, duplicate, legacy IE, and request-only directives
  const hasNoStore = tokens.some((t) => t.name === 'no-store' && t.diagnostic !== 'error');
  const hasMustUnderstand = tokens.some((t) => t.name === 'must-understand' && t.diagnostic !== 'error');
  const hasBareNoCache = tokens.some((t) => t.name === 'no-cache' && !t.value && t.diagnostic !== 'error');
  const hasBarePrivate = tokens.some((t) => t.name === 'private' && !t.value && t.diagnostic !== 'error');
  const hasPublic = tokens.some((t) => t.name === 'public' && t.diagnostic !== 'error');

  const kept = [];
  const seenNames = new Set();
  for (const t of tokens) {
    if (legacyOrRequest.has(t.name)) continue;
    if (t.diagnostic === 'superseded') continue;
    if (t.name === 'public' && hasBarePrivate) continue;
    if (t.name === 'proxy-revalidate' && hasBarePrivate) continue;

    // Deduplicate identical/conflicting duplicates (keeping first valid occurrence)
    const isFieldQualifiable = (t.name === 'private' || t.name === 'no-cache') && Boolean(t.value);
    const dedupeKey = isFieldQualifiable ? `${t.name}:${t.value.toLowerCase()}` : t.name;
    if (t.diagnostic !== 'error') {
      if (seenNames.has(dedupeKey)) continue;
      seenNames.add(dedupeKey);
    }

    if (hasNoStore && !hasMustUnderstand) {
      if (t.name === 'no-store' || t.name === 'no-transform') {
        kept.push(t.raw);
      }
      continue;
    }

    kept.push(t.raw);
  }

  if (kept.length > 0) {
    const nextValue = kept.join(', ');
    if (nextValue !== rawValue.trim()) {
      let label = 'Clean up';
      if (hasNoStore && !hasMustUnderstand && kept.length === 1 && kept[0].toLowerCase() === 'no-store') {
        label = 'Simplify to no-store';
      } else if (hasBareNoCache && kept.length <= 2) {
        label = `Simplify to ${nextValue}`;
      } else if (hasPublic && hasBarePrivate) {
        label = 'Remove public';
      }
      return {
        label,
        nextValue,
        announcement: `Cleaned up Cache-Control to ${nextValue}.`,
      };
    }
  }

  return null;
}

function fixSetCookie(rawValue, tokens) {
  const pair = tokens.find((t) => t.kind === 'pair');
  if (!pair || !pair.name) return null;

  const attrs = tokens.filter((t) => t.kind === 'attr');
  const findLast = (name) => attrs.findLast((t) => t.name === name);
  const findLastValid = (name) => attrs.findLast((t) => t.name === name && !t.invalid);

  const hasSecure = attrs.some((t) => t.name === 'secure');
  const hasHttpOnly = attrs.some((t) => t.name === 'httponly');
  const hasPartitioned = attrs.some((t) => t.name === 'partitioned');
  const domainAttr = findLast('domain');
  const pathAttr = findLastValid('path');
  const maxAgeAttr = findLastValid('max-age');
  const expiresAttr = findLastValid('expires');
  const sameSiteAttr = findLast('samesite');
  const sameSiteVal = sameSiteAttr && sameSiteAttr.value ? sameSiteAttr.value.toLowerCase() : null;

  const parts = [pair.raw];
  let changed = false;
  let label = 'Fix cookie';

  const isHostPrefix = pair.prefix === '__Host-' || pair.prefix === '__Host-Http-';
  const needsSecure = Boolean(
    isHostPrefix ||
    pair.prefix === '__Secure-' ||
    pair.prefix === '__Http-' ||
    sameSiteVal === 'none' ||
    hasPartitioned ||
    pair.warn,
  );
  const needsHttpOnly = Boolean(
    pair.prefix === '__Host-Http-' ||
    pair.prefix === '__Http-' ||
    pair.warn,
  );
  const needsPartitioned = sameSiteVal === 'none' && !hasPartitioned;

  let addedPathRoot = false;
  for (const attr of attrs) {
    if (isHostPrefix && attr.name === 'domain') {
      changed = true;
      continue;
    }
    if (isHostPrefix && attr.name === 'path' && attr.value !== '/') {
      parts.push('Path=/');
      addedPathRoot = true;
      changed = true;
      continue;
    }
    if (attr.name === 'domain' && attr.value && attr.value.startsWith('.')) {
      parts.push(`Domain=${attr.value.replace(/^\.+/, '')}`);
      changed = true;
      if (label === 'Fix cookie') label = 'Strip leading dot';
      continue;
    }
    if (attr.name === 'max-age' && !attr.invalid && typeof attr.seconds === 'number' && attr.seconds > MAX_COOKIE_LIFETIME_SECONDS) {
      parts.push(`Max-Age=${MAX_COOKIE_LIFETIME_SECONDS}`);
      changed = true;
      if (label === 'Fix cookie') label = 'Cap Max-Age to 400d';
      continue;
    }
    if (attr.name === 'expires' && maxAgeAttr) {
      changed = true;
      if (label === 'Fix cookie') label = 'Remove redundant Expires';
      continue;
    }
    parts.push(attr.raw);
  }

  if (isHostPrefix && (!pathAttr || pathAttr.value !== '/') && !addedPathRoot) {
    parts.push('Path=/');
    changed = true;
  }
  if (needsSecure && !hasSecure) {
    parts.push('Secure');
    changed = true;
  }
  if (needsHttpOnly && !hasHttpOnly) {
    parts.push('HttpOnly');
    changed = true;
  }
  if (needsPartitioned) {
    parts.push('Partitioned');
    changed = true;
  }
  if (pair.warn && !sameSiteAttr) {
    parts.push('SameSite=Lax');
    changed = true;
  }

  if (!changed) return null;

  if (isHostPrefix && pair.invalid) {
    label = `Fix ${pair.prefix} flags`;
  } else if ((pair.prefix === '__Secure-' || pair.prefix === '__Http-') && pair.invalid) {
    label = `Fix ${pair.prefix} flags`;
  } else if (sameSiteVal === 'none' && !hasSecure) {
    label = needsPartitioned ? 'Add Secure & Partitioned' : 'Add Secure';
  } else if (needsPartitioned && hasSecure) {
    label = 'Add Partitioned';
  } else if (hasPartitioned && !hasSecure) {
    label = 'Add Secure';
  } else if (pair.warn) {
    label = 'Harden cookie flags';
  }

  const nextValue = parts.join('; ');
  if (nextValue === rawValue.trim()) return null;

  return {
    label,
    nextValue,
    announcement: `Updated Set-Cookie to ${nextValue}.`,
  };
}

function fixHsts(rawValue, tokens) {
  const maxAgeTok = tokens.find((t) => t.directive === 'max-age' && !t.meta?.isDuplicate);
  const subTok = tokens.find((t) => t.directive === 'includesubdomains' && !t.meta?.isDuplicate && t.value === null);
  const preloadTok = tokens.find((t) => t.directive === 'preload' && !t.meta?.isDuplicate && t.value === null);
  const maxAge = maxAgeTok && typeof maxAgeTok.meta?.maxAge === 'number' ? maxAgeTok.meta.maxAge : null;

  // Missing or invalid max-age
  if (!maxAgeTok || maxAgeTok.invalid) {
    const rest = tokens
      .filter((t) => t.directive !== 'max-age' && !t.meta?.isDuplicate && (t.directive === 'includesubdomains' || t.directive === 'preload'))
      .map((t) => (t.directive === 'includesubdomains' ? 'includeSubDomains' : 'preload'));
    const nextValue = ['max-age=31536000', ...rest].join('; ');
    return {
      label: 'Set max-age=31536000',
      nextValue,
      announcement: `Updated HSTS header to ${nextValue}.`,
    };
  }

  // Disabling HSTS with redundant flags
  if (maxAge === 0 && (preloadTok || subTok)) {
    return {
      label: 'Simplify to max-age=0',
      nextValue: 'max-age=0',
      announcement: 'Simplified HSTS disable header to max-age=0.',
    };
  }

  // Duplicates or malformed flag values
  const hasDuplicates = tokens.some((t) => t.meta?.isDuplicate);
  const hasMalformedFlag = tokens.some((t) => (t.directive === 'includesubdomains' || t.directive === 'preload') && t.value !== null);
  if (hasDuplicates || hasMalformedFlag) {
    const out = [`max-age=${maxAge}`];
    if (tokens.some((t) => t.directive === 'includesubdomains')) out.push('includeSubDomains');
    if (tokens.some((t) => t.directive === 'preload')) out.push('preload');
    const nextValue = out.join('; ');
    if (nextValue !== rawValue.trim()) {
      return {
        label: hasMalformedFlag ? 'Remove flag values' : 'Remove duplicates',
        nextValue,
        announcement: `Cleaned up HSTS header to ${nextValue}.`,
      };
    }
  }

  // Preload requirements not met
  if (preloadTok && (maxAge < ONE_YEAR_SECONDS || !subTok)) {
    const targetAge = maxAge >= ONE_YEAR_SECONDS ? maxAge : ONE_YEAR_SECONDS;
    const nextValue = `max-age=${targetAge}; includeSubDomains; preload`;
    return {
      label: 'Meet preload spec',
      nextValue,
      announcement: `Updated HSTS header to satisfy preload requirements: ${nextValue}.`,
    };
  }

  return null;
}

function fixCsp(rawValue, tokens, headerName) {
  const isReportOnly = String(headerName || '').toLowerCase() === 'content-security-policy-report-only';

  // 1. Fix unquoted or double-quoted CSP keywords (e.g. self -> 'self', "none" -> 'none')
  const hasQuoteError = tokens.some(
    (t) => t.invalid && (t.meta?.unquotedKeywords?.length > 0 || t.meta?.doubleQuotedKeywords?.length > 0),
  );
  if (hasQuoteError) {
    const fixedDirectives = tokens
      .filter((t) => !t.meta?.isDuplicate)
      .map((t) => {
        const parts = t.raw.trim().split(/\s+/).filter(Boolean);
        const dir = parts[0];
        const sources = parts.slice(1).map((src) => {
          const lower = src.toLowerCase();
          if (CSP_UNQUOTED_KEYWORDS.has(lower) || CSP_UNQUOTED_NONCE_HASH_RE.test(src)) {
            return `'${src}'`;
          }
          if (/^"[^"]+"$/.test(src)) {
            const inner = src.slice(1, -1);
            const innerLower = inner.toLowerCase();
            if (CSP_UNQUOTED_KEYWORDS.has(innerLower) || CSP_UNQUOTED_NONCE_HASH_RE.test(inner)) {
              return `'${inner}'`;
            }
          }
          return src;
        });
        return sources.length > 0 ? `${dir} ${sources.join(' ')}` : dir;
      });
    const nextValue = fixedDirectives.join('; ');
    if (nextValue !== rawValue.trim()) {
      return {
        label: 'Fix keyword quotes',
        nextValue,
        announcement: `Quoted CSP keywords: ${nextValue}.`,
      };
    }
  }

  // 2. Remove duplicate directives
  if (tokens.some((t) => t.meta?.isDuplicate)) {
    const nextValue = tokens.filter((t) => !t.meta?.isDuplicate).map((t) => t.raw).join('; ');
    if (nextValue !== rawValue.trim()) {
      return {
        label: 'Remove duplicates',
        nextValue,
        announcement: 'Removed duplicate CSP directives.',
      };
    }
  }

  // 3. Remove directives ignored in Report-Only (sandbox, upgrade-insecure-requests)
  if (isReportOnly) {
    const ignoredInRo = tokens.filter((t) => t.directive === 'sandbox' || t.directive === 'upgrade-insecure-requests');
    if (ignoredInRo.length > 0 && tokens.length > ignoredInRo.length) {
      const nextValue = tokens
        .filter((t) => t.directive !== 'sandbox' && t.directive !== 'upgrade-insecure-requests')
        .map((t) => t.raw)
        .join('; ');
      return {
        label: 'Remove ignored directives',
        nextValue,
        announcement: 'Removed directives ignored in Report-Only headers.',
      };
    }
  }

  return null;
}

function fixCompanion(headerName, rawValue, tokens) {
  const lower = String(headerName || '').toLowerCase();

  if (lower === 'x-content-type-options') {
    if (rawValue.trim().toLowerCase() !== 'nosniff') {
      return {
        label: 'Set to nosniff',
        nextValue: 'nosniff',
        announcement: 'Updated X-Content-Type-Options to nosniff.',
      };
    }
    return null;
  }

  if (lower === 'referrer-policy') {
    if (rawValue.trim().toLowerCase() === 'unsafe-url') {
      return {
        label: 'Use strict default',
        nextValue: 'strict-origin-when-cross-origin',
        announcement: 'Updated Referrer-Policy to strict-origin-when-cross-origin.',
      };
    }
    return null;
  }

  if (lower === 'clear-site-data') {
    const hasInvalid = tokens.some((t) => t.invalid);
    if (hasInvalid) {
      const fixed = tokens.map((t) => {
        const unquoted = t.raw.replace(/^"|"$/g, '').toLowerCase();
        return CLEAR_SITE_DATA_CANONICAL[unquoted] || t.raw;
      });
      const nextValue = fixed.join(', ');
      if (nextValue !== rawValue.trim()) {
        return {
          label: 'Fix quotes & casing',
          nextValue,
          announcement: `Fixed Clear-Site-Data syntax to ${nextValue}.`,
        };
      }
    }
    return null;
  }

  if (lower === 'permissions-policy') {
    let changed = false;
    const fixed = tokens.map((t) => {
      const eq = t.raw.indexOf('=');
      if (eq === -1) return t.raw;
      const feat = t.raw.slice(0, eq).trim();
      const val = t.raw.slice(eq + 1).trim();
      if (val === 'self' || val === "'self'") {
        changed = true;
        return `${feat}=(self)`;
      }
      if (val === 'none' || val === "'none'") {
        changed = true;
        return `${feat}=()`;
      }
      return t.raw;
    });
    if (changed) {
      const nextValue = fixed.join(', ');
      return {
        label: 'Fix structured syntax',
        nextValue,
        announcement: `Fixed Permissions-Policy syntax to ${nextValue}.`,
      };
    }
    return null;
  }

  return null;
}

/**
 * Compute an optional one-click quick fix for a single analyzed HTTP header.
 *
 * @param {string} headerName
 * @param {string} rawValue
 * @param {{ family: string, tokens: Array<any>, synthesis?: { note?: string | null } }} analysis
 * @returns {{ label: string, nextValue: string, announcement: string } | null}
 */
export function getHeaderQuickFix(headerName, rawValue, analysis) {
  if (!analysis || !Array.isArray(analysis.tokens) || analysis.tokens.length === 0) {
    return null;
  }
  const hasIssue = hasAnyDiagnostic(analysis.tokens) || Boolean(analysis.synthesis?.note);
  if (!hasIssue) return null;

  if (analysis.family === 'cache-control') {
    return fixCacheControl(rawValue, analysis.tokens);
  }
  if (analysis.family === 'set-cookie') {
    return fixSetCookie(rawValue, analysis.tokens);
  }
  if (analysis.family === 'hsts') {
    return fixHsts(rawValue, analysis.tokens);
  }
  if (analysis.family === 'csp') {
    return fixCsp(rawValue, analysis.tokens, headerName);
  }
  return fixCompanion(headerName, rawValue, analysis.tokens);
}

/**
 * Compute an optional one-click quick fix for a cross-header interplay finding.
 *
 * @param {{ ruleId: string, severity: string }} finding
 * @param {Array<{ id: string, name: string, canonicalName: string, value: string, group: string }>} entries
 * @returns {{ label: string, apply: (entries: Array<any>) => Array<any>, announcement: string } | null}
 */
export function getInterplayQuickFix(finding, entries) {
  if (!finding || !Array.isArray(entries) || entries.length === 0) return null;

  switch (finding.ruleId) {
    case 'http-interplay-pragma-redundant':
      return {
        label: 'Remove Pragma',
        announcement: 'Removed redundant Pragma header.',
        apply: (list) => list.filter((e) => e.name !== 'pragma'),
      };

    case 'http-interplay-hsts-duplicate':
      return {
        label: 'Remove duplicate',
        announcement: 'Removed duplicate Strict-Transport-Security headers.',
        apply: (list) => {
          let keptFirst = false;
          return list.filter((e) => {
            if (e.name !== 'strict-transport-security') return true;
            if (!keptFirst) {
              keptFirst = true;
              return true;
            }
            return false;
          });
        },
      };

    case 'http-interplay-cache-set-cookie':
      return {
        label: 'Mark Cache-Control private',
        announcement: 'Updated Cache-Control to private to protect Set-Cookie.',
        apply: (list) => list.map((e) => {
          if (e.name !== 'cache-control') return e;
          const hasPublic = /\bpublic\b/i.test(e.value);
          const nextVal = hasPublic
            ? e.value.replace(/\bpublic\b/i, 'private')
            : (e.value.trim() ? `private, ${e.value.trim()}` : 'private');
          return { ...e, value: nextVal };
        }),
      };

    case 'http-interplay-cors-missing-vary-origin':
      return {
        label: 'Add Vary: Origin',
        announcement: 'Added Origin to Vary header.',
        apply: (list) => {
          const varyIdx = list.findIndex((e) => e.name === 'vary');
          if (varyIdx !== -1) {
            return list.map((e, i) => {
              if (i !== varyIdx) return e;
              const val = e.value.trim();
              return { ...e, value: val ? `${val}, Origin` : 'Origin' };
            });
          }
          const next = [...list];
          const insertIdx = next.findIndex((e) => e.name === 'cache-control');
          const newEntry = {
            id: `vary-${Date.now()}`,
            name: 'vary',
            canonicalName: canonicalHeaderName('vary'),
            value: 'Origin',
            group: classifyHeaderGroup('vary'),
          };
          if (insertIdx !== -1) next.splice(insertIdx + 1, 0, newEntry);
          else next.push(newEntry);
          return next;
        },
      };

    case 'http-interplay-xfo-blocks-frame-ancestors':
      return {
        label: 'Remove X-Frame-Options',
        announcement: 'Removed X-Frame-Options so cross-origin CSP frame-ancestors is not blocked.',
        apply: (list) => list.filter((e) => e.name !== 'x-frame-options'),
      };

    case 'http-interplay-xfo-csp-mismatch':
      return {
        label: 'Align X-Frame-Options',
        announcement: 'Aligned X-Frame-Options with CSP frame-ancestors.',
        apply: (list) => {
          const cspText = list
            .filter((e) => e.name === 'content-security-policy')
            .map((e) => e.value)
            .join('; ');
          const targetVal = /frame-ancestors\s+'none'/i.test(cspText) ? 'DENY' : 'SAMEORIGIN';
          return list.map((e) => (e.name === 'x-frame-options' ? { ...e, value: targetVal } : e));
        },
      };

    case 'http-interplay-hsts-insecure-cookie':
      return {
        label: 'Add Secure to cookies',
        announcement: 'Added Secure attribute to cookies without it.',
        apply: (list) => list.map((e) => {
          if (e.name !== 'set-cookie') return e;
          if (/(?:^|;)\s*secure(?:\s*;|\s*$)/i.test(e.value)) return e;
          const trimmed = e.value.trim().replace(/;+\s*$/, '');
          return { ...e, value: trimmed ? `${trimmed}; Secure` : e.value };
        }),
      };

    case 'http-interplay-coep-missing-coop':
      return {
        label: 'Add COOP: same-origin',
        announcement: 'Set Cross-Origin-Opener-Policy to same-origin for cross-origin isolation.',
        apply: (list) => {
          const existingIdx = list.findIndex((e) => e.name === 'cross-origin-opener-policy');
          if (existingIdx !== -1) {
            return list.map((e, i) => (i === existingIdx ? { ...e, value: 'same-origin' } : e));
          }
          const next = [...list];
          const coepIdx = next.findIndex((e) => e.name === 'cross-origin-embedder-policy');
          const newEntry = {
            id: `cross-origin-opener-policy-${Date.now()}`,
            name: 'cross-origin-opener-policy',
            canonicalName: canonicalHeaderName('cross-origin-opener-policy'),
            value: 'same-origin',
            group: classifyHeaderGroup('cross-origin-opener-policy'),
          };
          if (coepIdx !== -1) next.splice(coepIdx, 0, newEntry);
          else next.push(newEntry);
          return next;
        },
      };

    default:
      return null;
  }
}

/**
 * Plan a deterministic batch quick-fix across all headers and cross-header interplay
 * findings in a multi-header response.
 *
 * @param {Array<{ id: string, name: string, canonicalName: string, value: string, group: string }>} entries
 * @param {{ analyzeHeader: (name: string, value: string) => any, analyzeResponseInterplay: (entries: Array<any>) => any }} deps
 * @returns {{ fixCount: number, labels: string[], nextEntries: Array<any>, announcement: string } | null}
 */
export function planBatchResponseFixes(entries, { analyzeHeader, analyzeResponseInterplay }) {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  let current = entries.map((e) => ({ ...e }));
  const labels = [];

  // Pass 1: apply deterministic single-header fixes
  current = current.map((entry) => {
    const analysis = analyzeHeader(entry.name, entry.value);
    const fix = getHeaderQuickFix(entry.name, entry.value, analysis);
    if (!fix || fix.nextValue === entry.value.trim()) return entry;
    labels.push(`${entry.canonicalName}: ${fix.label}`);
    return { ...entry, value: fix.nextValue };
  });

  // Pass 2: apply deterministic cross-header interplay fixes
  const appliedRules = new Set();
  for (let pass = 0; pass < 4; pass++) {
    const interplay = analyzeResponseInterplay(current);
    const allFindings = Object.values(interplay.byGroup || {}).flat();
    let appliedOne = false;
    for (const f of allFindings) {
      if (!f || appliedRules.has(f.ruleId)) continue;
      if (f.severity !== 'error' && f.severity !== 'warning') continue;
      const fix = getInterplayQuickFix(f, current);
      if (!fix) continue;
      const updated = fix.apply(current);
      if (updated && updated !== current) {
        current = updated;
        appliedRules.add(f.ruleId);
        labels.push(fix.label);
        appliedOne = true;
        break;
      }
    }
    if (!appliedOne) break;
  }

  if (labels.length === 0) return null;

  return {
    fixCount: labels.length,
    labels,
    nextEntries: current,
    announcement: `Applied ${labels.length} automatic fix${labels.length === 1 ? '' : 'es'} across the response.`,
  };
}

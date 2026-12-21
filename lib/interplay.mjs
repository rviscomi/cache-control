/**
 * Cross-header interplay diagnostics across Caching, Cookies, Security, and CORS.
 * Emits Capo-compatible `HeaderValidation` objects (`ruleId`, `header`, `value`, `warnings`, `payload`)
 * so rules can be upstreamed directly into `@rviscomi/capo.js`.
 *
 * @module lib/interplay
 */

import { parseSetCookieHeader } from './set-cookie.mjs';
import { parseHeader, parseDeltaSeconds } from './cache-control.mjs';
import { formatDuration } from './duration.mjs';
import { CITATIONS } from './citations.mjs';

/**
 * Split a comma-delimited header value while respecting quoted strings
 * (used for Pragma and Reporting-Endpoints).
 * @param {string} raw
 * @returns {string[]}
 */
function splitCommaDirectives(raw) {
  const str = String(raw || '');
  const parts = [];
  let inQuotes = false;
  let start = 0;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\' && inQuotes) {
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === ',' && !inQuotes) {
      const token = str.slice(start, i).trim();
      if (token) parts.push(token);
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

const NUMERIC_CC_DIRECTIVES = new Set([
  'max-age',
  's-maxage',
  'stale-while-revalidate',
  'stale-if-error',
]);

/**
 * Extract Cache-Control interplay facts using the canonical RFC 9111 parser.
 * Distinguishes bare `no-cache`/`private` from field-qualified `no-cache="..."` / `private="..."`.
 * Uses first-wins semantics for numeric directives and tracks conflicting duplicates.
 * @param {string} raw
 */
function extractCacheControlFacts(raw) {
  let isPublic = false;
  let isPrivate = false;
  let noStore = false;
  let noCache = false;
  let maxAge = null;
  let sMaxAge = null;
  let staleWhileRevalidate = null;
  let staleIfError = null;
  const seen = new Map();
  const conflictingDuplicates = [];

  const { tokens } = parseHeader(raw);
  for (const token of tokens) {
    const name = token.name;
    const hasEq = token.value !== null;
    const unquoted = hasEq ? token.value.trim() : '';
    const parsedNum = hasEq ? parseDeltaSeconds(unquoted) : null;
    const isNumeric = parsedNum !== null && !Number.isNaN(parsedNum);
    const numericVal = isNumeric ? parsedNum : null;

    const isInvalidNumeric = NUMERIC_CC_DIRECTIVES.has(name) && !isNumeric;
    if (!isInvalidNumeric) {
      if (!seen.has(name)) {
        seen.set(name, [{ hasEq, value: unquoted, numericVal }]);
      } else {
        const prevList = seen.get(name);
        const isFieldQualifiable = name === 'private' || name === 'no-cache';
        if (isFieldQualifiable) {
          prevList.push({ hasEq, value: unquoted, numericVal });
        } else {
          const first = prevList[0];
          const sameValue = numericVal !== null && first.numericVal !== null
            ? numericVal === first.numericVal
            : unquoted.toLowerCase() === first.value.toLowerCase() && hasEq === first.hasEq;
          if (!sameValue && !conflictingDuplicates.includes(name)) {
            conflictingDuplicates.push(name);
          }
          prevList.push({ hasEq, value: unquoted, numericVal });
        }
      }
    }

    if (name === 'public' && !hasEq) isPublic = true;
    if (name === 'private' && !hasEq) isPrivate = true;
    if (name === 'no-store' && !hasEq) noStore = true;
    if (name === 'no-cache' && !hasEq) noCache = true;
    if (name === 'max-age' && isNumeric && maxAge === null) maxAge = numericVal;
    if (name === 's-maxage' && isNumeric && sMaxAge === null) sMaxAge = numericVal;
    if (name === 'stale-while-revalidate' && isNumeric && staleWhileRevalidate === null) staleWhileRevalidate = numericVal;
    if (name === 'stale-if-error' && isNumeric && staleIfError === null) staleIfError = numericVal;
  }

  return {
    isPublic,
    isPrivate,
    noStore,
    noCache,
    maxAge,
    sMaxAge,
    staleWhileRevalidate,
    staleIfError,
    conflictingDuplicates,
  };
}

/**
 * Analyze cross-header interplay across a parsed multi-header response.
 *
 * @param {Array<{ id: string, name: string, canonicalName: string, value: string, group: string }>} entries
 * @returns {{
 *   byGroup: Record<string, Array<{ ruleId: string, severity: 'error' | 'warning' | 'info', message: string, headers: string[] }>>,
 *   headerValidations: Array<{ ruleId: string, header: string, value: string, warnings: string[], payload: any }>,
 * }}
 */
export function analyzeResponseInterplay(entries) {
  const byGroup = {
    caching: [],
    cookies: [],
    security: [],
    cors: [],
    other: [],
  };
  const headerValidations = [];

  if (!entries || entries.length < 2) {
    return { byGroup, headerValidations };
  }

  const getAll = (name) => entries.filter((e) => e.name === name);
  const getFirst = (name) => entries.find((e) => e.name === name);

  const ccEntries = getAll('cache-control');
  const ccEntry = ccEntries.length > 0
    ? { ...ccEntries[0], value: ccEntries.map((e) => e.value).join(', ') }
    : null;
  const cdnCcEntry = getFirst('cdn-cache-control') || getFirst('cloudflare-cdn-cache-control') || getFirst('surrogate-control');
  const ageEntry = getFirst('age');
  const expiresEntry = getFirst('expires');
  const pragmaEntries = getAll('pragma');
  const etagEntry = getFirst('etag');
  const lastModEntry = getFirst('last-modified');
  const varyEntries = getAll('vary');
  const setCookieEntries = getAll('set-cookie');
  const cspEntries = getAll('content-security-policy');
  const cspEntry = cspEntries[0] || null;
  const cspRoEntries = getAll('content-security-policy-report-only');
  const cspRoEntry = cspRoEntries[0] || null;
  const reportingEndpointsEntries = getAll('reporting-endpoints');
  const hstsEntries = getAll('strict-transport-security');
  const xfoEntry = getFirst('x-frame-options');
  const coopEntry = getFirst('cross-origin-opener-policy');
  const coepEntry = getFirst('cross-origin-embedder-policy');
  const coopRoEntry = getFirst('cross-origin-opener-policy-report-only');
  const coepRoEntry = getFirst('cross-origin-embedder-policy-report-only');
  const acaoEntry = getFirst('access-control-allow-origin');
  const acacEntry = getFirst('access-control-allow-credentials');

  const emit = (groups, { ruleId, severity, message, header, value, headers, source = null }) => {
    for (const g of groups) {
      if (byGroup[g]) {
        byGroup[g].push(source ? { ruleId, severity, message, headers, source } : { ruleId, severity, message, headers });
      }
    }
    if (severity === 'error' || severity === 'warning') {
      headerValidations.push({
        ruleId,
        header,
        value,
        warnings: [message],
        payload: { severity, relatedHeaders: headers },
      });
    }
  };

  const cc = ccEntry ? extractCacheControlFacts(ccEntry.value) : null;

  // 0. Conflicting duplicate directives across multiple Cache-Control headers
  if (cc && ccEntries.length > 1 && cc.conflictingDuplicates.length > 0) {
    emit(['caching'], {
      ruleId: 'http-interplay-cc-conflicting-duplicate',
      severity: 'warning',
      message: `Multiple Cache-Control headers set conflicting values for ${cc.conflictingDuplicates.join(', ')}; caches handle duplicate directives inconsistently.`,
      header: 'Cache-Control',
      value: ccEntry.value,
      headers: ['Cache-Control'],
    });
  }

  // 1. Cache-Control (shared cacheable) + Set-Cookie
  if (cc && setCookieEntries.length > 0 && !cc.isPrivate && !cc.noStore) {
    const sharedTtl = cc.sMaxAge ?? cc.maxAge;
    if (cc.isPublic || (sharedTtl !== null && sharedTtl > 0)) {
      emit(['caching', 'cookies'], {
        ruleId: 'http-interplay-cache-set-cookie',
        severity: 'warning',
        message: 'Cache-Control allows shared caching alongside Set-Cookie; CDNs may bypass caching or risk leaking user cookies unless marked private.',
        header: 'Cache-Control',
        value: ccEntry.value,
        headers: ['Cache-Control', 'Set-Cookie'],
      });
    }
  }

  // 2. Cache-Control: no-cache without ETag or Last-Modified
  if (cc && cc.noCache && !cc.noStore && !etagEntry && !lastModEntry) {
    emit(['caching'], {
      ruleId: 'http-interplay-nocache-no-validator',
      severity: 'warning',
      message: 'Cache-Control: no-cache has no ETag or Last-Modified validator, so revalidation cannot return 304 Not Modified.',
      header: 'Cache-Control',
      value: ccEntry.value,
      headers: ['Cache-Control'],
    });
  }

  // 3. Cache-Control max-age / s-maxage + Age
  const effectiveSMaxAge = cc && !cc.isPrivate ? cc.sMaxAge : null;
  if (cc && !cc.noStore && !cc.noCache && ageEntry && /^\d+$/.test(ageEntry.value.trim())) {
    const rawAge = Number(ageEntry.value.trim());
    const ageOverflow = !Number.isSafeInteger(rawAge);
    const ageSec = ageOverflow ? Number.MAX_SAFE_INTEGER : rawAge;
    const ageLabel = ageOverflow ? 'extreme value, clamped' : formatDuration(ageSec);

    if (effectiveSMaxAge !== null && cc.maxAge !== null && effectiveSMaxAge !== cc.maxAge) {
      const describeScope = (label, ttlVal) => {
        if (ttlVal === 0) return `${label} must revalidate (0 seconds)`;
        const rem = ttlVal - ageSec;
        if (rem <= 0) {
          return `${label} is stale (exceeds ${formatDuration(ttlVal)})`;
        }
        return `${label} has ${formatDuration(rem)} remaining (of ${formatDuration(ttlVal)})`;
      };
      const cdnExceeded = effectiveSMaxAge > 0 && effectiveSMaxAge - ageSec <= 0;
      const browserExceeded = cc.maxAge > 0 && cc.maxAge - ageSec <= 0;
      const isExceeded = cdnExceeded || browserExceeded;
      emit(['caching'], {
        ruleId: isExceeded ? 'http-interplay-age-exceeds-ttl' : 'http-interplay-age-remaining',
        severity: isExceeded ? 'warning' : 'info',
        message: `Age (${ageLabel}): ${describeScope('CDN', effectiveSMaxAge)}; ${describeScope('browser', cc.maxAge)}.`,
        header: 'Age',
        value: ageEntry.value,
        headers: ['Cache-Control', 'Age'],
      });
    } else {
      const ttl = effectiveSMaxAge ?? cc.maxAge;
      if (ttl !== null && ttl > 0) {
        const remaining = ttl - ageSec;
        if (remaining <= 0) {
          emit(['caching'], {
            ruleId: 'http-interplay-age-exceeds-ttl',
            severity: 'warning',
            message: `Age (${ageLabel}) already exceeds the ${formatDuration(ttl)} freshness lifetime; this cached response is stale.`,
            header: 'Age',
            value: ageEntry.value,
            headers: ['Cache-Control', 'Age'],
          });
        } else {
          emit(['caching'], {
            ruleId: 'http-interplay-age-remaining',
            severity: 'info',
            message: `Age (${ageLabel}) leaves ${formatDuration(remaining)} of remaining freshness from the ${formatDuration(ttl)} lifetime.`,
            header: 'Age',
            value: ageEntry.value,
            headers: ['Cache-Control', 'Age'],
          });
        }
      }
    }
  }

  // 4. Cache-Control max-age / s-maxage + Expires
  if (cc && expiresEntry && (cc.maxAge !== null || effectiveSMaxAge !== null)) {
    let expiresMsg;
    if (cc.maxAge !== null && effectiveSMaxAge !== null) {
      expiresMsg = 'Cache-Control s-maxage overrides Expires for shared caches/CDNs, and max-age overrides Expires for browsers; Expires only acts as an HTTP/1.0 fallback.';
    } else if (cc.maxAge !== null) {
      expiresMsg = 'Cache-Control max-age overrides Expires in modern caches; Expires only acts as an HTTP/1.0 fallback.';
    } else {
      expiresMsg = 'Cache-Control s-maxage overrides Expires for shared caches/CDNs, while browsers ignore s-maxage and still evaluate Expires.';
    }
    emit(['caching'], {
      ruleId: 'http-interplay-maxage-overrides-expires',
      severity: 'info',
      message: expiresMsg,
      header: 'Expires',
      value: expiresEntry.value,
      headers: ['Cache-Control', 'Expires'],
    });
  }

  // 5. Cache-Control + CDN-Cache-Control
  if (ccEntry && cdnCcEntry) {
    emit(['caching'], {
      ruleId: 'http-interplay-cdn-cache-control',
      severity: 'info',
      message: `${cdnCcEntry.canonicalName} controls shared CDN caching independently while browsers follow Cache-Control.`,
      header: cdnCcEntry.canonicalName,
      value: cdnCcEntry.value,
      headers: ['Cache-Control', cdnCcEntry.canonicalName],
    });
  }

  // 6. Cache-Control + Pragma: no-cache
  if (ccEntry && pragmaEntries.length > 0) {
    const matchingPragma = pragmaEntries.find((entry) =>
      splitCommaDirectives(entry.value).some((tok) => tok.toLowerCase() === 'no-cache')
    );
    if (matchingPragma) {
      emit(['caching'], {
        ruleId: 'http-interplay-pragma-redundant',
        severity: 'warning',
        message: 'Pragma: no-cache is deprecated and redundant alongside Cache-Control.',
        header: 'Pragma',
        value: matchingPragma.value,
        headers: ['Cache-Control', 'Pragma'],
      });
    }
  }

  // 7. Vary: * or high-cardinality Vary alongside cacheable Cache-Control
  if (cc && varyEntries.length > 0 && !cc.noStore) {
    const varyTokens = varyEntries.flatMap((entry) =>
      entry.value.split(',').map((t) => t.trim()).filter(Boolean)
    );
    const varyDisplay = varyEntries.map((e) => e.value).join(', ');
    if (varyTokens.some((t) => t === '*')) {
      emit(['caching'], {
        ruleId: 'http-interplay-vary-wildcard',
        severity: 'warning',
        message: 'Vary: * prevents caches from reusing this response even though Cache-Control allows storage.',
        header: 'Vary',
        value: varyDisplay,
        headers: ['Cache-Control', 'Vary'],
      });
    } else if (varyTokens.some((t) => {
      const lower = t.toLowerCase();
      return lower === 'user-agent' || lower === 'cookie';
    })) {
      emit(['caching'], {
        ruleId: 'http-interplay-vary-high-cardinality',
        severity: 'warning',
        message: `Vary: ${varyDisplay} severely fragments shared cache hit rates.`,
        header: 'Vary',
        value: varyDisplay,
        headers: ['Cache-Control', 'Vary'],
      });
    }
  }

  // 8. Multiple Set-Cookie headers with the same cookie name
  if (setCookieEntries.length > 1) {
    const names = new Map();
    for (const sc of setCookieEntries) {
      const parsed = parseSetCookieHeader(sc.value);
      const pair = parsed.tokens.find((t) => t.kind === 'pair');
      if (pair && pair.name) {
        names.set(pair.name, (names.get(pair.name) || 0) + 1);
      }
    }
    const dupNames = [...names.entries()].filter(([, count]) => count > 1).map(([name]) => name);
    if (dupNames.length > 0) {
      emit(['cookies'], {
        ruleId: 'http-interplay-duplicate-set-cookie',
        severity: 'warning',
        message: `Multiple Set-Cookie headers set "${dupNames.join('", "')}"; later values overwrite earlier ones if Domain and Path match.`,
        header: 'Set-Cookie',
        value: setCookieEntries[0].value,
        headers: ['Set-Cookie'],
      });
    }
  }

  // 9. CORS Access-Control-Allow-Credentials: true + Access-Control-Allow-Origin: *
  if (acaoEntry && acacEntry && acaoEntry.value.trim() === '*' && acacEntry.value.trim() === 'true') {
    const groups = setCookieEntries.length > 0 ? ['cors', 'cookies'] : ['cors'];
    emit(groups, {
      ruleId: 'http-interplay-cors-credentials-wildcard',
      severity: 'error',
      message: 'Access-Control-Allow-Credentials: true cannot be combined with Access-Control-Allow-Origin: *; browsers will block the response.',
      header: 'Access-Control-Allow-Origin',
      value: acaoEntry.value,
      headers: ['Access-Control-Allow-Origin', 'Access-Control-Allow-Credentials'],
      source: CITATIONS.mwgCors,
    });
  }

  // 10. X-Frame-Options + CSP frame-ancestors (checks all CSP headers)
  if (xfoEntry && cspEntries.length > 0) {
    const faSourcesList = [];
    for (const entry of cspEntries) {
      for (const policy of entry.value.split(',')) {
        for (const directive of policy.split(';')) {
          const parts = directive.trim().split(/\s+/).filter(Boolean);
          if (parts[0] && parts[0].toLowerCase() === 'frame-ancestors') {
            faSourcesList.push(parts.slice(1));
            break;
          }
        }
      }
    }
    if (faSourcesList.length > 0) {
      const xfoVal = xfoEntry.value.trim().toUpperCase();
      const normalizedLists = faSourcesList.map((list) => list.map((s) => s.toLowerCase()));
      const isNone = normalizedLists.some((list) => list.length === 0 || (list.length === 1 && list[0] === "'none'"));
      const isSelfOnly = !isNone && normalizedLists.some((list) => list.length === 1 && list[0] === "'self'");
      const allowsCrossOrigin = !isNone && !isSelfOnly && normalizedLists.every((list) =>
        list.some((ls) => ls !== "'none'" && ls !== "'self'")
      );

      if (allowsCrossOrigin && (xfoVal === 'DENY' || xfoVal === 'SAMEORIGIN')) {
        emit(['security'], {
          ruleId: 'http-interplay-xfo-blocks-frame-ancestors',
          severity: 'warning',
          message: `Omit X-Frame-Options when CSP frame-ancestors allows cross-origin embedding; X-Frame-Options: ${xfoVal} blocks legitimate embeds in clients that evaluate X-Frame-Options without frame-ancestors.`,
          header: 'X-Frame-Options',
          value: xfoEntry.value,
          headers: ['Content-Security-Policy', 'X-Frame-Options'],
          source: CITATIONS.mwgClickjacking,
        });
      } else if ((isNone && xfoVal === 'SAMEORIGIN') || (isSelfOnly && xfoVal === 'DENY')) {
        emit(['security'], {
          ruleId: 'http-interplay-xfo-csp-mismatch',
          severity: 'warning',
          message: `X-Frame-Options (${xfoVal}) conflicts with CSP frame-ancestors; align DENY with 'none' and SAMEORIGIN with 'self' for consistent legacy behavior.`,
          header: 'X-Frame-Options',
          value: xfoEntry.value,
          headers: ['Content-Security-Policy', 'X-Frame-Options'],
          source: CITATIONS.mwgClickjacking,
        });
      } else {
        emit(['security'], {
          ruleId: 'http-interplay-csp-supersedes-xfo',
          severity: 'info',
          message: 'CSP frame-ancestors supersedes X-Frame-Options in modern browsers.',
          header: 'X-Frame-Options',
          value: xfoEntry.value,
          headers: ['Content-Security-Policy', 'X-Frame-Options'],
        });
      }
    }
  }

  // 11. CSP + CSP-Report-Only in parallel
  if (cspEntry && cspRoEntry) {
    emit(['security'], {
      ruleId: 'http-interplay-csp-dual',
      severity: 'info',
      message: 'Both an enforced Content-Security-Policy and a Report-Only policy are active in parallel.',
      header: 'Content-Security-Policy-Report-Only',
      value: cspRoEntry.value,
      headers: ['Content-Security-Policy', 'Content-Security-Policy-Report-Only'],
    });
  }

  // 12. Multiple Content-Security-Policy headers (intersection applies)
  if (cspEntries.length > 1) {
    emit(['security'], {
      ruleId: 'http-interplay-csp-multiple',
      severity: 'info',
      message: `${cspEntries.length} Content-Security-Policy headers are present; browsers enforce the strictest intersection of all policies.`,
      header: 'Content-Security-Policy',
      value: cspEntries[0].value,
      headers: ['Content-Security-Policy'],
    });
  }

  // 13. Duplicate Strict-Transport-Security headers (RFC 6797 §8.1: only first is processed)
  if (hstsEntries.length > 1) {
    emit(['security'], {
      ruleId: 'http-interplay-hsts-duplicate',
      severity: 'warning',
      message: `${hstsEntries.length} Strict-Transport-Security headers are present; browsers only process the first one and ignore subsequent ones per RFC 6797.`,
      header: 'Strict-Transport-Security',
      value: hstsEntries[0].value,
      headers: ['Strict-Transport-Security'],
    });
  }

  // 14. COOP + COEP cross-origin isolation
  if (coopEntry && coepEntry) {
    const coopVal = coopEntry.value.trim().toLowerCase().split(';')[0].trim();
    const coepVal = coepEntry.value.trim().toLowerCase().split(';')[0].trim();
    if (coopVal === 'same-origin' && (coepVal === 'require-corp' || coepVal === 'credentialless')) {
      emit(['security'], {
        ruleId: 'http-interplay-cross-origin-isolated',
        severity: 'info',
        message: 'COOP: same-origin combined with COEP enables cross-origin isolation (unlocks SharedArrayBuffer and high-resolution timers).',
        header: 'Cross-Origin-Opener-Policy',
        value: coopEntry.value,
        headers: ['Cross-Origin-Opener-Policy', 'Cross-Origin-Embedder-Policy'],
        source: CITATIONS.mwgCrossOriginIsolation,
      });
    } else if ((coepVal === 'require-corp' || coepVal === 'credentialless') && coopVal !== 'same-origin') {
      emit(['security'], {
        ruleId: 'http-interplay-coep-missing-coop',
        severity: 'warning',
        message: `Cross-Origin-Embedder-Policy (${coepVal}) alone does not enable cross-origin isolation; pair it with Cross-Origin-Opener-Policy: same-origin to unlock SharedArrayBuffer.`,
        header: 'Cross-Origin-Embedder-Policy',
        value: coepEntry.value,
        headers: ['Cross-Origin-Embedder-Policy', 'Cross-Origin-Opener-Policy'],
        source: CITATIONS.mwgCrossOriginIsolation,
      });
    }
  } else if (coepEntry) {
    const coepVal = coepEntry.value.trim().toLowerCase().split(';')[0].trim();
    if (coepVal === 'require-corp' || coepVal === 'credentialless') {
      emit(['security'], {
        ruleId: 'http-interplay-coep-missing-coop',
        severity: 'warning',
        message: `Cross-Origin-Embedder-Policy (${coepVal}) alone does not enable cross-origin isolation; pair it with Cross-Origin-Opener-Policy: same-origin to unlock SharedArrayBuffer.`,
        header: 'Cross-Origin-Embedder-Policy',
        value: coepEntry.value,
        headers: ['Cross-Origin-Embedder-Policy', 'Cross-Origin-Opener-Policy'],
        source: CITATIONS.mwgCrossOriginIsolation,
      });
    }
  }

  // 14b. Cache-Control: no-store served with Age > 0
  if (cc && cc.noStore && ageEntry && /^\d+$/.test(ageEntry.value.trim())) {
    const rawAge = Number(ageEntry.value.trim());
    if (rawAge > 0) {
      const ageLabel = Number.isSafeInteger(rawAge) ? formatDuration(rawAge) : 'extreme value, clamped';
      emit(['caching'], {
        ruleId: 'http-interplay-nostore-with-age',
        severity: 'warning',
        message: `Cache-Control includes no-store yet Age (${ageLabel}) shows this response was served from a shared cache; verify upstream cache bypass rules.`,
        header: 'Cache-Control',
        value: ccEntry.value,
        headers: ['Cache-Control', 'Age'],
      });
    }
  }

  // 14c. Strict-Transport-Security enforced alongside a Set-Cookie missing Secure
  if (hstsEntries.length > 0 && setCookieEntries.length > 0) {
    const hasActiveHsts = hstsEntries.some((h) => {
      const m = h.value.match(/(?:^|;)\s*max-age\s*=\s*"?(\d+)"?/i);
      return Boolean(m && Number(m[1]) > 0);
    });
    const hasInsecureCookie = setCookieEntries.some((sc) => {
      const parsed = parseSetCookieHeader(sc.value);
      const pair = parsed.tokens.find((t) => t.kind === 'pair');
      if (!pair || pair.invalid) return false;
      return !parsed.tokens.some((t) => t.kind === 'attr' && t.name === 'secure');
    });
    if (hasActiveHsts && hasInsecureCookie) {
      emit(['cookies', 'security'], {
        ruleId: 'http-interplay-hsts-insecure-cookie',
        severity: 'warning',
        message: 'Strict-Transport-Security enforces HTTPS, yet Set-Cookie omits Secure; add Secure so cookies are never sent over plain HTTP.',
        header: 'Set-Cookie',
        value: setCookieEntries[0].value,
        headers: ['Strict-Transport-Security', 'Set-Cookie'],
        source: CITATIONS.mwgCookies,
      });
    }
  }

  // 15. Specific Access-Control-Allow-Origin + cacheable Cache-Control without Vary: Origin
  if (acaoEntry && cc && !cc.noStore && !cc.isPrivate) {
    const acaoVal = acaoEntry.value.trim();
    const isSpecificOrigin = Boolean(acaoVal) && acaoVal !== '*' && acaoVal !== 'null';
    const hasVaryOrigin = varyEntries.some((entry) =>
      entry.value.split(',').some((t) => {
        const lt = t.trim().toLowerCase();
        return lt === 'origin' || lt === '*';
      })
    );
    const sharedTtl = cc.sMaxAge ?? cc.maxAge;
    if (isSpecificOrigin && !hasVaryOrigin && (cc.isPublic || (sharedTtl !== null && sharedTtl > 0))) {
      emit(['cors', 'caching'], {
        ruleId: 'http-interplay-cors-missing-vary-origin',
        severity: 'warning',
        message: 'Cacheable response sets a specific Access-Control-Allow-Origin without Vary: Origin; CDNs may serve the wrong CORS origin to other callers.',
        header: 'Access-Control-Allow-Origin',
        value: acaoEntry.value,
        headers: ['Access-Control-Allow-Origin', 'Cache-Control', 'Vary'],
      });
    }
  }

  // 16. report-to references without matching Reporting-Endpoints header
  const referencedEndpoints = new Set();
  const reportingHeadersUsed = [];
  for (const entry of [...cspEntries, ...cspRoEntries]) {
    for (const policy of entry.value.split(',')) {
      for (const directive of policy.split(';')) {
        const parts = directive.trim().split(/\s+/).filter(Boolean);
        if (parts[0] && parts[0].toLowerCase() === 'report-to' && parts[1]) {
          referencedEndpoints.add(parts[1]);
          if (!reportingHeadersUsed.includes(entry.canonicalName)) {
            reportingHeadersUsed.push(entry.canonicalName);
          }
        }
      }
    }
  }
  for (const entry of [coopEntry, coepEntry, coopRoEntry, coepRoEntry].filter(Boolean)) {
    const match = entry.value.match(/;\s*report-to\s*=\s*"?([^";\s]+)"?/i);
    if (match && match[1]) {
      referencedEndpoints.add(match[1]);
      if (!reportingHeadersUsed.includes(entry.canonicalName)) {
        reportingHeadersUsed.push(entry.canonicalName);
      }
    }
  }
  if (referencedEndpoints.size > 0) {
    if (reportingEndpointsEntries.length === 0) {
      const firstHeader = reportingHeadersUsed[0];
      emit(['security'], {
        ruleId: 'http-interplay-report-to-missing-endpoints',
        severity: 'warning',
        message: `${firstHeader} references report-to (${[...referencedEndpoints].join(', ')}) without a Reporting-Endpoints header; browsers need Reporting-Endpoints to deliver violation reports.`,
        header: firstHeader,
        value: [...referencedEndpoints].join(', '),
        headers: [...reportingHeadersUsed, 'Reporting-Endpoints'],
        source: CITATIONS.mwgReportOnly,
      });
    } else {
      const definedEndpoints = new Set();
      for (const epEntry of reportingEndpointsEntries) {
        for (const part of splitCommaDirectives(epEntry.value)) {
          const eq = part.indexOf('=');
          if (eq !== -1) {
            definedEndpoints.add(part.slice(0, eq).trim());
          }
        }
      }
      const missing = [...referencedEndpoints].filter((name) => !definedEndpoints.has(name));
      if (missing.length > 0) {
        const firstHeader = reportingHeadersUsed[0];
        emit(['security'], {
          ruleId: 'http-interplay-report-to-unknown-endpoint',
          severity: 'warning',
          message: `report-to references "${missing.join('", "')}" which is not defined in Reporting-Endpoints.`,
          header: firstHeader,
          value: missing.join(', '),
          headers: [...reportingHeadersUsed, 'Reporting-Endpoints'],
          source: CITATIONS.mwgReportOnly,
        });
      }
    }
  }

  return { byGroup, headerValidations };
}

const CACHE_CONTROL_LIKE_NAMES = new Set([
  'cache-control',
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'surrogate-control',
]);

/**
 * Determine whether a single-header plate note is already superseded by a
 * cross-header interplay diagnostic in the same multi-header response.
 *
 * @param {{ name: string }} entry
 * @param {Array<{ name: string }>} entries
 * @param {{ note?: string | null } | null | undefined} synthesis
 * @returns {boolean}
 */
export function shouldSuppressPlateNote(entry, entries, synthesis) {
  if (!entry || !synthesis || !synthesis.note) return false;
  if (
    entry.name === 'vary' &&
    Array.isArray(entries) &&
    entries.some((e) => CACHE_CONTROL_LIKE_NAMES.has(e.name)) &&
    /fragments shared caches|prevents shared caches/i.test(synthesis.note)
  ) {
    return true;
  }
  return false;
}

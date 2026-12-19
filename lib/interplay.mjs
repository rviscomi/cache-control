/**
 * Cross-header interplay diagnostics across Caching, Cookies, Security, and CORS.
 * Emits Capo-compatible `HeaderValidation` objects (`ruleId`, `header`, `value`, `warnings`, `payload`)
 * so rules can be upstreamed directly into `@rviscomi/capo.js`.
 *
 * @module lib/interplay
 */

import { parseSetCookieHeader, formatCookieDuration } from './set-cookie.mjs';

/**
 * Extract lightweight Cache-Control facts without depending on app.js internals.
 * @param {string} raw
 */
function quickParseCacheControl(raw) {
  const lower = String(raw || '').toLowerCase();
  const has = (name) => new RegExp(`(?:^|[,\\s])${name}(?:$|[,=\\s])`).test(lower);
  const num = (name) => {
    const m = lower.match(new RegExp(`(?:^|[,\\s])${name}\\s*=\\s*"?(\\d+)"?`));
    return m ? Number(m[1]) : null;
  };
  return {
    isPublic: has('public'),
    isPrivate: has('private'),
    noStore: has('no-store'),
    noCache: has('no-cache'),
    maxAge: num('max-age'),
    sMaxAge: num('s-maxage'),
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

  const ccEntry = getFirst('cache-control');
  const cdnCcEntry = getFirst('cdn-cache-control') || getFirst('cloudflare-cdn-cache-control') || getFirst('surrogate-control');
  const ageEntry = getFirst('age');
  const expiresEntry = getFirst('expires');
  const pragmaEntry = getFirst('pragma');
  const etagEntry = getFirst('etag');
  const lastModEntry = getFirst('last-modified');
  const varyEntry = getFirst('vary');
  const setCookieEntries = getAll('set-cookie');
  const cspEntry = getFirst('content-security-policy');
  const cspRoEntry = getFirst('content-security-policy-report-only');
  const xfoEntry = getFirst('x-frame-options');
  const acaoEntry = getFirst('access-control-allow-origin');
  const acacEntry = getFirst('access-control-allow-credentials');

  const emit = (groups, { ruleId, severity, message, header, value, headers }) => {
    for (const g of groups) {
      if (byGroup[g]) {
        byGroup[g].push({ ruleId, severity, message, headers });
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

  const cc = ccEntry ? quickParseCacheControl(ccEntry.value) : null;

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

  // 3. Cache-Control max-age + Age
  if (cc && ageEntry && /^\d+$/.test(ageEntry.value.trim())) {
    const ageSec = Number(ageEntry.value.trim());
    const ttl = cc.sMaxAge ?? cc.maxAge;
    if (ttl !== null && ttl > 0) {
      const remaining = ttl - ageSec;
      if (remaining <= 0) {
        emit(['caching'], {
          ruleId: 'http-interplay-age-exceeds-ttl',
          severity: 'warning',
          message: `Age (${formatCookieDuration(ageSec)}) already exceeds the ${formatCookieDuration(ttl)} freshness lifetime; this cached response is stale.`,
          header: 'Age',
          value: ageEntry.value,
          headers: ['Cache-Control', 'Age'],
        });
      } else {
        emit(['caching'], {
          ruleId: 'http-interplay-age-remaining',
          severity: 'info',
          message: `Age (${formatCookieDuration(ageSec)}) leaves ${formatCookieDuration(remaining)} of remaining freshness from the ${formatCookieDuration(ttl)} lifetime.`,
          header: 'Age',
          value: ageEntry.value,
          headers: ['Cache-Control', 'Age'],
        });
      }
    }
  }

  // 4. Cache-Control max-age + Expires
  if (cc && expiresEntry && (cc.maxAge !== null || cc.sMaxAge !== null)) {
    emit(['caching'], {
      ruleId: 'http-interplay-maxage-overrides-expires',
      severity: 'info',
      message: 'Cache-Control max-age overrides Expires in modern caches; Expires only acts as an HTTP/1.0 fallback.',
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
  if (ccEntry && pragmaEntry && pragmaEntry.value.toLowerCase().includes('no-cache')) {
    emit(['caching'], {
      ruleId: 'http-interplay-pragma-redundant',
      severity: 'warning',
      message: 'Pragma: no-cache is deprecated and redundant alongside Cache-Control.',
      header: 'Pragma',
      value: pragmaEntry.value,
      headers: ['Cache-Control', 'Pragma'],
    });
  }

  // 7. Vary: * or high-cardinality Vary alongside cacheable Cache-Control
  if (cc && varyEntry && !cc.noStore) {
    const varyLower = varyEntry.value.toLowerCase();
    if (varyLower.trim() === '*') {
      emit(['caching'], {
        ruleId: 'http-interplay-vary-wildcard',
        severity: 'warning',
        message: 'Vary: * prevents caches from reusing this response even though Cache-Control allows storage.',
        header: 'Vary',
        value: varyEntry.value,
        headers: ['Cache-Control', 'Vary'],
      });
    } else if (/\b(user-agent|cookie)\b/.test(varyLower)) {
      emit(['caching'], {
        ruleId: 'http-interplay-vary-high-cardinality',
        severity: 'warning',
        message: `Vary: ${varyEntry.value} severely fragments shared cache hit rates.`,
        header: 'Vary',
        value: varyEntry.value,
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
    });
  }

  // 10. X-Frame-Options + CSP frame-ancestors
  if (xfoEntry && cspEntry && /\bframe-ancestors\b/i.test(cspEntry.value)) {
    emit(['security'], {
      ruleId: 'http-interplay-csp-supersedes-xfo',
      severity: 'info',
      message: 'CSP frame-ancestors supersedes X-Frame-Options in modern browsers.',
      header: 'X-Frame-Options',
      value: xfoEntry.value,
      headers: ['Content-Security-Policy', 'X-Frame-Options'],
    });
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

  return { byGroup, headerValidations };
}

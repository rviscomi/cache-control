(() => {
  'use strict';

  const DEFAULT_HEADER = 'public, max-age=3600, stale-while-revalidate=86400';

  // <archive-stats:start>
  // Top 100 real-world Cache-Control values observed in the Dec 2026 HTTP Archive crawl
  const ARCHIVE_STATS = Object.freeze({
    date: '2026-12-01',
    label: 'Dec 2026',
    client: 'mobile',
    source: 'httparchive.sample_data.requests_10k',
    totalResponses: null,
    exact: Object.freeze({
      'immutable,max-age=31536000,public': '5.3',
      'must-revalidate,no-cache,no-store': '7.8',
      'must-revalidate,no-cache': '4.7',
      'no-cache': '3.0',
      'no-store': '0.9',
    }),
    directives: Object.freeze({
      'no-cache': '30.4',
      'no-store': '21.3',
      'post-check': '1.2',
      'stale-while-revalidate': '3.0',
      'stale-if-error': '1.3',
      immutable: '11.1',
      's-maxage': '4.4',
    }),
    maxAge: Object.freeze({
      31557600: '0.8',
      315360000: '1.7',
      31536000: '18.5',
      2592000: '5.9',
      86400: '5.3',
      604800: '3.6',
      3600: '2.9',
      0: '10.7',
    }),
  });

  const REAL_WORLD_BANK = [
    'no-cache, no-store, must-revalidate',
    'public, max-age=31536000, immutable',
    'public, max-age=31536000',
    'no-cache, must-revalidate',
    'max-age=31536000',
    'no-store, no-cache, private',
    'no-cache',
    'max-age=2592000',
    'max-age=86400',
    'max-age=604800',
    'public, max-age=86400',
    'public, max-age=2592000',
    'private, max-age=900',
    'private, max-age=0, no-cache',
    'max-age=315360000',
    'no-cache, no-store',
    'max-age=3600',
    'no-cache, no-store, max-age=0, must-revalidate',
    'max-age=31104000, immutable',
    'max-age=14400',
    'public, max-age=604800',
    'max-age=0, no-cache, no-store, private, must-revalidate, s-maxage=0',
    'public, max-age=3600',
    'public, max-age=14400',
    'no-cache, max-age=0, must-revalidate',
    'private',
    'public',
    'max-age=0, no-cache, no-store',
    'no-store',
    'no-cache, no-transform',
    'public, max-age=31557600',
    'no-store, max-age=0',
    'no-cache, no-store, no-transform, must-revalidate, private, max-age=0',
    'max-age=31536000, immutable',
    'max-age=1209600',
    'private, max-age=0, no-store, no-cache, must-revalidate, post-check=0, pre-check=0',
    'private, no-cache, no-store, must-revalidate, max-age=0',
    'max-age=300',
    'private, max-age=86400, stale-while-revalidate=604800',
    'public, max-age=1200',
    'private, no-store, must-revalidate, max-age=0',
    'public, max-age=1209600',
    'public, max-age=2678400',
    'private, max-age=300',
    'private, no-cache, no-store, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0',
    'max-age=0',
    'public, no-transform',
    'public, max-age=300',
    'public, max-age=315360000',
    'max-age=2678400',
    'public, max-age=2592000, immutable',
    'public, max-age=2592000, stale-while-revalidate=60, stale-if-error=86400',
    'public, max-age=31536000, s-maxage=31536000, immutable',
    'private, max-age=86400',
    'public, max-age=0',
    'public, max-age=600',
    'max-age=7776000',
    'post-check=0, pre-check=0',
    'public, max-age=1800, s-maxage=1800',
    'public, max-age=31919000',
    'private, no-cache, proxy-revalidate, no-store',
    'max-age=600',
    'max-age=0, private, must-revalidate',
    'public, max-age=7200',
    'private, no-store, proxy-revalidate',
    'max-age=1800',
    'no-transform, public, s-maxage=30672000, max-age=30672000, immutable',
    'private, no-cache, no-store, must-revalidate',
    'max-age=15552000',
    'public, max-age=691200',
    'private, max-age=900, stale-while-revalidate=3600',
    'max-age=172800',
    'max-age=43200',
    'max-age=630720000, public',
    'max-age=60',
    'public, max-age=3000',
    'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
    'max-age=900',
    'max-age=5184000',
    'public, max-age=1800',
    'public, immutable',
    'private, max-age=1800',
    'private, no-cache, max-age=0, must-revalidate',
    'private, max-age=3000',
    'public, max-age=604800, immutable',
    'no-store, no-cache, must-revalidate, post-check=0, pre-check=0, false',
    'max-age=31556926, private',
    'max-age=691200',
    'no-cache, no-store, must-revalidate, max-age=0, proxy-revalidate, no-transform, private',
    'private, max-age=0',
    'public, max-age=28800',
    'private, no-transform, max-age=43200',
    'max-age=7200',
    'max-age=10368000',
    'public, max-age=946708560',
    'max-age=31104000',
    'max-age=300, stale-if-error=10800, stale-while-revalidate=10800, public',
    'public, max-age=31536000, no-transform',
    'no-store, no-cache, must-revalidate, post-check=0, pre-check=0',
    'public, max-age=31536000, s-maxage=31536000',
  ];
  // <archive-stats:end>

  // Semantic role -> CSS custom property name
  const ROLE_COLORS = {
    scope: '--role-scope',
    freshness: '--role-freshness',
    stale: '--role-stale',
    revalidate: '--role-revalidate',
    restrict: '--role-restrict',
    unknown: '--role-unknown',
  };

  const numberFmt = new Intl.NumberFormat('en');
  const secondUnitFmt = new Intl.NumberFormat('en', { style: 'unit', unit: 'second', unitDisplay: 'long' });
  const listFmt = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

  // TODO(baseline/intl-duration-format): Use Intl.DurationFormat directly without feature check.
  const longDurationFmt = typeof Intl !== 'undefined' && typeof Intl.DurationFormat === 'function'
    ? new Intl.DurationFormat('en', { style: 'long' })
    : null;
  const narrowDurationFmt = typeof Intl !== 'undefined' && typeof Intl.DurationFormat === 'function'
    ? new Intl.DurationFormat('en', { style: 'narrow' })
    : null;

  const MAX_DELTA_SECONDS = 315360000000; // 10,000 years; safe for Temporal.PlainDate & Number.MAX_SAFE_INTEGER

  /**
   * Balance seconds into human-scale duration fields using Temporal.Duration
   * (with a lightweight local fallback when Temporal is unavailable).
   */
  function balanceSeconds(seconds) {
    if (seconds === 0) return { seconds: 0 };
    const safeSeconds = Math.min(seconds, MAX_DELTA_SECONDS);

    if (typeof Temporal !== 'undefined') {
      try {
        // Use a non-leap reference date so 31,536,000s balances cleanly to 1 year
        const relativeTo = Temporal.PlainDate.from('2025-01-01');
        if (safeSeconds >= 31536000) {
          const d = Temporal.Duration.from({ seconds: safeSeconds }).round({ largestUnit: 'year', relativeTo });
          // Keep at most 2 significant non-zero units for crisp UI copy
          const entries = [
            ['years', d.years],
            ['months', d.months],
            ['days', d.days],
            ['hours', d.hours],
            ['minutes', d.minutes],
            ['seconds', d.seconds],
          ].filter(([, v]) => v > 0).slice(0, 2);
          return Object.fromEntries(entries);
        }
        const d = Temporal.Duration.from({ seconds: safeSeconds }).round({ largestUnit: 'day' });
        const entries = [
          ['days', d.days],
          ['hours', d.hours],
          ['minutes', d.minutes],
          ['seconds', d.seconds],
        ].filter(([, v]) => v > 0).slice(0, 2);
        return Object.fromEntries(entries);
      } catch {
        // Fall through to manual unit balancing if Temporal rejects an extreme value
      }
    }

    // TODO(baseline/temporal): Remove manual unit-balancing fallback.
    const units = [
      ['years', 31536000],
      ['days', 86400],
      ['hours', 3600],
      ['minutes', 60],
      ['seconds', 1],
    ];
    let rem = safeSeconds;
    const out = {};
    let count = 0;
    for (const [key, secs] of units) {
      if (rem >= secs) {
        out[key] = Math.floor(rem / secs);
        rem -= out[key] * secs;
        if (++count === 2) break;
      }
    }
    return out;
  }

  /**
   * Format a non-negative integer duration in seconds into crisp human prose
   * using Temporal.Duration + Intl.DurationFormat.
   */
  function formatDuration(seconds) {
    if (seconds === 0) return secondUnitFmt.format(0);
    const balanced = balanceSeconds(seconds);
    const parts = Object.entries(balanced)
      .map(([unit, val]) => `${numberFmt.format(val)} ${val === 1 ? unit.slice(0, -1) : unit}`);
    if (parts.length > 1) {
      return listFmt.format(parts);
    }
    if (longDurationFmt) {
      return longDurationFmt.format(balanced);
    }
    return parts[0] || secondUnitFmt.format(0);
  }

  function formatShortDuration(seconds) {
    if (seconds === 0) return '0s';
    const balanced = balanceSeconds(seconds);
    if (narrowDurationFmt) {
      return narrowDurationFmt.format(balanced);
    }
    const shortMap = { years: 'y', months: 'mo', days: 'd', hours: 'h', minutes: 'm', seconds: 's' };
    return Object.entries(balanced)
      .map(([unit, val]) => `${numberFmt.format(val)}${shortMap[unit] || unit}`)
      .join(' ');
  }

  function formatSecondsNote(seconds) {
    return secondUnitFmt.format(seconds);
  }

  function parseDeltaSeconds(rawValue) {
    if (rawValue === null || rawValue === undefined || rawValue === '') return null;
    if (!/^\d+$/.test(rawValue)) return NaN;
    const parsed = Number.parseInt(rawValue, 10);
    if (!Number.isSafeInteger(parsed) || parsed > MAX_DELTA_SECONDS) {
      return MAX_DELTA_SECONDS;
    }
    return parsed;
  }

  function isClampedDeltaSeconds(rawValue) {
    if (rawValue === null || rawValue === undefined || !/^\d+$/.test(rawValue)) return false;
    const parsed = Number.parseInt(rawValue, 10);
    return !Number.isSafeInteger(parsed) || parsed > MAX_DELTA_SECONDS;
  }

  function isTrailingQuoteEscaped(str) {
    let backslashes = 0;
    for (let idx = str.length - 2; idx >= 0 && str[idx] === '\\'; idx--) {
      backslashes++;
    }
    return backslashes % 2 === 1;
  }

  const KNOWN_DIRECTIVES = [
    'public',
    'private',
    'max-age',
    's-maxage',
    'immutable',
    'stale-while-revalidate',
    'stale-if-error',
    'no-cache',
    'must-revalidate',
    'proxy-revalidate',
    'must-understand',
    'no-store',
    'no-transform',
  ];

  function levenshtein(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
    for (let j = 1; j <= b.length; j++) {
      let prev = dp[0];
      dp[0] = j;
      for (let i = 1; i <= a.length; i++) {
        const tmp = dp[i];
        dp[i] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
        prev = tmp;
      }
    }
    return dp[a.length];
  }

  function findClosestDirective(name) {
    let best = null;
    let bestDist = 3;
    for (const candidate of KNOWN_DIRECTIVES) {
      const d = levenshtein(name, candidate);
      if (d < bestDist) {
        bestDist = d;
        best = candidate;
      }
    }
    return best;
  }

  function normalizeCcOptions(options = {}) {
    const headerName = String(options && options.headerName ? options.headerName : 'cache-control').trim().toLowerCase();
    const isCdnHeader = headerName === 'cdn-cache-control'
      || headerName === 'cloudflare-cdn-cache-control'
      || headerName === 'surrogate-control';
    const scope = (options && options.scope === 'cdn') || (!(options && options.scope === 'all') && isCdnHeader)
      ? 'cdn'
      : 'all';
    return { scope, headerName };
  }

  function displayHeaderName(headerName) {
    if (headerName === 'cdn-cache-control') return 'CDN-Cache-Control';
    if (headerName === 'cloudflare-cdn-cache-control') return 'Cloudflare-CDN-Cache-Control';
    if (headerName === 'surrogate-control') return 'Surrogate-Control';
    return 'Cache-Control';
  }

  /**
   * Explain a single parsed directive token.
   */
  function explainDirective(name, rawValue, options = {}) {
    const { scope, headerName } = normalizeCcOptions(options);
    const isCdnScope = scope === 'cdn';
    const key = name.toLowerCase();
    const secs = parseDeltaSeconds(rawValue);
    const hasValidSecs = typeof secs === 'number' && !Number.isNaN(secs);

    const hasValueArg = rawValue !== null && rawValue !== undefined;
    const unexpectedValue = (directive) => ({
      role: 'unknown',
      diagnostic: 'error',
      title: `Invalid ${directive}`,
      body: `${directive} does not take a value.`,
    });

    switch (key) {
      case 'content':
        if (headerName === 'surrogate-control') {
          if (!hasValueArg || !rawValue.trim()) {
            return {
              role: 'unknown',
              diagnostic: 'error',
              title: 'Invalid content',
              body: 'content requires one or more surrogate capability tokens (for example, content="ESI/1.0").',
            };
          }
          return {
            role: 'scope',
            title: 'Surrogate capability requirement',
            body: `Declares surrogate processing capabilities (${rawValue}) required before serving the response.`,
          };
        }
        {
          const suggestion = findClosestDirective(key);
          return {
            role: 'unknown',
            diagnostic: 'error',
            title: suggestion ? 'Unknown directive' : 'Custom or unknown directive',
            body: suggestion
              ? `Did you mean ${suggestion}? Unknown directives are ignored by standard caches.`
              : 'Ignored by standard HTTP caches unless supported as a custom extension.',
          };
        }

      case 'public':
        if (hasValueArg) return unexpectedValue(key);
        if (isCdnScope) {
          return {
            role: 'scope',
            title: 'Shared CDN may store',
            body: 'CDNs and targeted shared caches can store this response; browsers ignore this header.',
          };
        }
        return {
          role: 'scope',
          title: 'Any cache may store',
          body: 'Browsers, CDNs, and proxies can store this response.',
        };

      case 'private':
        if (hasValueArg) {
          if (!rawValue.trim()) {
            return {
              role: 'unknown',
              diagnostic: 'error',
              title: 'Invalid private',
              body: 'When given a value, private requires at least one header field name (for example, private="Set-Cookie").',
            };
          }
          const isPlural = rawValue.includes(',');
          if (isCdnScope) {
            return {
              role: 'scope',
              title: isPlural ? 'Fields excluded from CDN' : 'Field excluded from CDN',
              body: `Response may be cached by CDNs, but the ${rawValue} header ${isPlural ? 'fields must not be' : 'field must not be'} stored or forwarded by the shared cache.`,
            };
          }
          return {
            role: 'scope',
            title: isPlural ? 'Fields private to browser' : 'Field private to browser',
            body: `Response may be cached by CDNs, but the ${rawValue} header ${isPlural ? 'fields are' : 'field is'} private to the browser.`,
          };
        }
        if (isCdnScope) {
          return {
            role: 'scope',
            title: 'Do not store at CDN',
            body: 'Shared CDNs and targeted caches must not store this response; browsers follow Cache-Control separately.',
          };
        }
        return {
          role: 'scope',
          title: 'Browser cache only',
          body: 'Only the user\u2019s browser may store this; CDNs and shared proxies must not.',
        };

      case 'max-age':
        if (!hasValidSecs) {
          return {
            role: 'unknown',
            diagnostic: 'error',
            title: 'Invalid max-age',
            body: 'Requires a non-negative number of seconds (for example, max-age=3600).',
          };
        }
        if (secs === 0) {
          return isCdnScope
            ? {
              role: 'revalidate',
              title: 'CDN stale immediately',
              body: 'Fresh for 0 seconds in shared caches; the CDN revalidates before reusing.',
            }
            : {
              role: 'revalidate',
              title: 'Immediately stale',
              body: 'Fresh for 0 seconds; caches revalidate before reusing.',
            };
        }
        return isCdnScope
          ? {
            role: 'freshness',
            title: `CDN fresh for ${formatDuration(secs)}`,
            body: `Reused directly from the CDN or shared cache for ${formatSecondsNote(secs)}. Browsers ignore this header.`,
          }
          : {
            role: 'freshness',
            title: `Fresh for ${formatDuration(secs)}`,
            body: `Reused directly from cache for ${formatSecondsNote(secs)}.`,
          };

      case 's-maxage':
        if (!hasValidSecs) {
          return {
            role: 'unknown',
            diagnostic: 'error',
            title: 'Invalid s-maxage',
            body: 'Requires a non-negative number of seconds for shared caches.',
          };
        }
        if (secs === 0) {
          return {
            role: 'revalidate',
            title: 'CDN stale immediately',
            body: 'Shared caches (CDNs) must revalidate on every request.',
          };
        }
        return isCdnScope
          ? {
            role: 'freshness',
            title: `CDN fresh · ${formatDuration(secs)}`,
            body: `Overrides max-age within this targeted header for shared caches for ${formatSecondsNote(secs)}.`,
          }
          : {
            role: 'freshness',
            title: `CDN fresh · ${formatDuration(secs)}`,
            body: `Overrides max-age in shared caches for ${formatSecondsNote(secs)}.`,
          };

      case 'immutable':
        if (hasValueArg) return unexpectedValue(key);
        return isCdnScope
          ? {
            role: 'freshness',
            title: 'Never changes while fresh',
            body: 'Signals the response will not change while fresh; primarily a browser reload optimization with no effect on most CDNs.',
          }
          : {
            role: 'freshness',
            title: 'Never changes while fresh',
            body: 'Browsers skip conditional revalidation even when the user reloads.',
          };

      case 'stale-while-revalidate':
        if (!hasValidSecs) {
          return {
            role: 'unknown',
            diagnostic: 'error',
            title: 'Invalid SWR window',
            body: 'Requires a non-negative number of seconds.',
          };
        }
        if (secs === 0) {
          return {
            role: 'stale',
            title: 'No stale grace',
            body: isCdnScope
              ? '0-second window; CDNs will not serve stale while revalidating.'
              : '0-second window; caches will not serve stale while revalidating.',
          };
        }
        return {
          role: 'stale',
          title: `Stale grace · ${formatDuration(secs)}`,
          body: isCdnScope
            ? 'CDN serves stale instantly while refreshing in the background.'
            : 'Serves stale instantly while refreshing in the background.',
        };

      case 'stale-if-error':
        if (!hasValidSecs) {
          return {
            role: 'unknown',
            diagnostic: 'error',
            title: 'Invalid error window',
            body: 'Requires a non-negative number of seconds.',
          };
        }
        if (secs === 0) {
          return {
            role: 'stale',
            title: 'No error fallback',
            body: isCdnScope
              ? '0-second window; CDNs will not serve stale on origin errors.'
              : '0-second window; caches will not serve stale on origin errors.',
          };
        }
        return {
          role: 'stale',
          title: `Error fallback · ${formatDuration(secs)}`,
          body: isCdnScope
            ? 'CDN serves stale copy if the origin returns a 5xx error or fails.'
            : 'Serves stale copy if the origin returns a 5xx error or fails.',
        };

      case 'no-cache':
        if (hasValueArg) {
          if (!rawValue.trim()) {
            return {
              role: 'unknown',
              diagnostic: 'error',
              title: 'Invalid no-cache',
              body: 'When given a value, no-cache requires at least one header field name (for example, no-cache="Set-Cookie").',
            };
          }
          const isPlural = rawValue.includes(',');
          return isCdnScope
            ? {
              role: 'revalidate',
              title: isPlural ? 'CDN revalidates fields' : 'CDN revalidates field',
              body: `May be stored by the CDN, but the ${rawValue} header ${isPlural ? 'fields' : 'field'} must be revalidated or omitted before reuse.`,
            }
            : {
              role: 'revalidate',
              title: isPlural ? 'Revalidate named fields' : 'Revalidate named field',
              body: `May be cached, but the ${rawValue} header ${isPlural ? 'fields' : 'field'} must be revalidated or omitted before reuse.`,
            };
        }
        return isCdnScope
          ? {
            role: 'revalidate',
            title: 'CDN revalidates every time',
            body: 'May be stored by the CDN, but it must check with the origin before reuse.',
          }
          : {
            role: 'revalidate',
            title: 'Revalidate every time',
            body: 'May be stored, but caches must check with the origin before reuse.',
          };

      case 'must-revalidate':
        if (hasValueArg) return unexpectedValue(key);
        return {
          role: 'revalidate',
          title: 'Never serve stale',
          body: isCdnScope
            ? 'Once expired, the CDN must revalidate with the origin before serving.'
            : 'Once expired, caches must revalidate with the origin before serving.',
        };

      case 'proxy-revalidate':
        if (hasValueArg) return unexpectedValue(key);
        return {
          role: 'revalidate',
          title: 'CDNs never serve stale',
          body: isCdnScope
            ? 'Shared caches must revalidate once expired; this header already targets CDNs only.'
            : 'Shared caches must revalidate once expired; browsers are unaffected.',
        };

      case 'must-understand':
        if (hasValueArg) return unexpectedValue(key);
        return {
          role: 'revalidate',
          title: 'Store only if understood',
          body: isCdnScope
            ? 'Shared caches may store only if they understand this status code\u2019s semantics.'
            : 'Caches may store only if they understand this status code\u2019s semantics.',
        };

      case 'no-store':
        if (hasValueArg) return unexpectedValue(key);
        return isCdnScope
          ? {
            role: 'restrict',
            title: 'Do not store at CDN',
            body: 'CDNs and targeted shared caches must not save this response; browsers follow Cache-Control separately.',
          }
          : {
            role: 'restrict',
            title: 'Do not store anywhere',
            body: 'Browsers, CDNs, and proxies must never save this response to cache.',
          };

      case 'no-transform':
        if (hasValueArg) return unexpectedValue(key);
        return {
          role: 'restrict',
          title: 'Do not modify payload',
          body: isCdnScope
            ? 'CDNs and intermediaries must not compress, transcode, or alter the response.'
            : 'Intermediaries must not compress, transcode, or alter the response.',
        };

      case 'post-check':
      case 'pre-check':
        return {
          role: 'unknown',
          diagnostic: 'error',
          title: 'Legacy IE directive',
          body: `Non-standard Internet Explorer 5 directive; ignored by all modern browsers and CDNs.`,
        };

      case 'max-stale':
      case 'min-fresh':
      case 'only-if-cached':
        return {
          role: 'unknown',
          diagnostic: 'error',
          title: 'Request-only directive',
          body: `${key} is sent by clients on requests and has no effect on responses.`,
        };

      default: {
        const suggestion = findClosestDirective(key);
        return {
          role: 'unknown',
          diagnostic: 'error',
          title: suggestion ? `Unknown directive` : 'Custom or unknown directive',
          body: suggestion
            ? `Did you mean ${suggestion}? Unknown directives are ignored by standard caches.`
            : 'Ignored by standard HTTP caches unless supported as a custom extension.',
        };
      }
    }
  }

  /**
   * Parse raw input into exact character slices so token spans preserve the original text 1:1.
   */
  function parseHeader(raw, options = {}) {
    const { scope, headerName } = normalizeCcOptions(options);
    const tokens = [];
    const segments = [];

    // Allow users to paste a full "Cache-Control: ..." or targeted CDN header line without breaking alignment
    let cursor = 0;
    const escapedHeader = headerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefixRe = new RegExp(`^(\\s*(?:cache-control|${escapedHeader})\\s*:\\s*)`, 'i');
    const prefixMatch = raw.match(prefixRe);
    if (prefixMatch) {
      segments.push({ type: 'prefix', text: prefixMatch[1] });
      cursor = prefixMatch[1].length;
    }

    const rest = raw.slice(cursor);
    let i = 0;
    let tokenIndex = 0;

    while (i < rest.length) {
      // Capture leading whitespace or commas
      const sepStart = i;
      while (i < rest.length && (rest[i] === ',' || /\s/.test(rest[i]))) {
        i++;
      }
      if (i > sepStart) {
        segments.push({ type: 'sep', text: rest.slice(sepStart, i) });
      }
      if (i >= rest.length) break;

      // Capture directive (respecting quoted values and escaped quotes)
      const tokStart = i;
      let inQuotes = false;
      while (i < rest.length) {
        const ch = rest[i];
        if (inQuotes && ch === '\\' && i + 1 < rest.length) {
          i += 2;
        } else if (ch === '"') {
          inQuotes = !inQuotes;
          i++;
        } else if (!inQuotes && ch === ',') {
          break;
        } else {
          i++;
        }
      }

      // Trim trailing whitespace from token back into a trailing separator
      let tokEnd = i;
      while (tokEnd > tokStart && /\s/.test(rest[tokEnd - 1])) {
        tokEnd--;
      }

      const tokenText = rest.slice(tokStart, tokEnd);
      if (tokenText.length > 0) {
        const eqIdx = tokenText.indexOf('=');
        const rawName = eqIdx === -1 ? tokenText : tokenText.slice(0, eqIdx);
        const rawAfterEq = eqIdx === -1 ? null : tokenText.slice(eqIdx + 1);
        const hasEqWhitespace = eqIdx !== -1 && (/\s$/.test(rawName) || /^\s/.test(rawAfterEq));
        const name = rawName.trim();
        let val = rawAfterEq === null ? null : rawAfterEq.trim();
        let hasUnclosedQuote = false;
        if (val && val.startsWith('"')) {
          if (val.endsWith('"') && val.length >= 2 && !isTrailingQuoteEscaped(val)) {
            val = val.slice(1, -1).replace(/\\(.)/g, '$1');
          } else {
            hasUnclosedQuote = true;
          }
        }

        const lowerName = name.toLowerCase();
        const info = hasUnclosedQuote
          ? {
            role: 'unknown',
            diagnostic: 'error',
            title: `Invalid ${lowerName}`,
            body: 'Quoted directive value is missing a closing quote (").',
          }
          : explainDirective(name, val, { scope, headerName });
        const isDeltaDirective = lowerName === 'max-age' || lowerName === 's-maxage'
          || lowerName === 'stale-while-revalidate' || lowerName === 'stale-if-error';
        const tokenObj = {
          index: tokenIndex++,
          raw: tokenText,
          name: lowerName,
          value: val,
          secs: parseDeltaSeconds(val),
          clamped: !hasUnclosedQuote && isDeltaDirective && isClampedDeltaSeconds(val),
          hasEqWhitespace,
          ...info,
        };
        tokens.push(tokenObj);
        segments.push({ type: 'token', text: tokenText, token: tokenObj });
      }

      if (tokEnd < i) {
        segments.push({ type: 'sep', text: rest.slice(tokEnd, i) });
      }
    }

    return { segments, tokens };
  }

  /**
   * Shared token analysis so synthesize(), markDiagnostics(), getUseCase(), and
   * buildTimelineTracks() stay strictly in sync on RFC 9111 semantics.
   */
  function analyzeTokens(tokens) {
    const map = new Map();
    const seenByName = new Map();
    const duplicateIndices = new Set();
    const identicalDuplicates = [];
    const conflictingDuplicates = [];
    let hasBarePrivate = false;
    let hasBareNoCache = false;
    const fieldPrivateValues = [];
    const fieldNoCacheValues = [];

    for (const t of tokens) {
      if (t.diagnostic === 'error') continue;

      if (t.name === 'private') {
        if (!t.value) {
          hasBarePrivate = true;
        } else if (!fieldPrivateValues.some((v) => v.toLowerCase() === t.value.toLowerCase())) {
          fieldPrivateValues.push(t.value);
        }
      } else if (t.name === 'no-cache') {
        if (!t.value) {
          hasBareNoCache = true;
        } else if (!fieldNoCacheValues.some((v) => v.toLowerCase() === t.value.toLowerCase())) {
          fieldNoCacheValues.push(t.value);
        }
      }

      if (!map.has(t.name)) {
        map.set(t.name, t);
        seenByName.set(t.name, [t]);
        continue;
      }

      const prevList = seenByName.get(t.name);
      const isFieldQualifiable = t.name === 'private' || t.name === 'no-cache';

      if (isFieldQualifiable) {
        const prevHasBare = prevList.some((p) => !p.value);
        if (!t.value && !prevHasBare) {
          // Bare private/no-cache is strictly broader than field-qualified forms (RFC 9111 §5.2.2.4 / §5.2.2.7)
          for (const prev of prevList) {
            duplicateIndices.add(prev.index);
          }
          map.set(t.name, t);
          const idx = identicalDuplicates.indexOf(t.name);
          if (idx !== -1) identicalDuplicates.splice(idx, 1);
          if (!conflictingDuplicates.includes(t.name)) {
            conflictingDuplicates.push(t.name);
          }
          prevList.push(t);
          continue;
        }
        if (t.value && prevHasBare) {
          duplicateIndices.add(t.index);
          const idx = identicalDuplicates.indexOf(t.name);
          if (idx !== -1) identicalDuplicates.splice(idx, 1);
          if (!conflictingDuplicates.includes(t.name)) {
            conflictingDuplicates.push(t.name);
          }
          prevList.push(t);
          continue;
        }
        if (t.value && !prevHasBare) {
          // RFC 9111 allows multiple field-qualified private/no-cache directives for different fields
          const isSameField = prevList.some((p) => p.value.toLowerCase() === t.value.toLowerCase());
          if (isSameField) {
            duplicateIndices.add(t.index);
            if (!identicalDuplicates.includes(t.name) && !conflictingDuplicates.includes(t.name)) {
              identicalDuplicates.push(t.name);
            }
          }
          prevList.push(t);
          continue;
        }
      }

      duplicateIndices.add(t.index);
      const first = isFieldQualifiable ? (prevList.find((p) => !p.value) || prevList[0]) : prevList[0];
      const bothValidSecs =
        typeof t.secs === 'number' && !Number.isNaN(t.secs) &&
        typeof first.secs === 'number' && !Number.isNaN(first.secs);
      const sameValue = bothValidSecs
        ? t.secs === first.secs
        : (t.value ?? '').toLowerCase() === (first.value ?? '').toLowerCase();
      if (sameValue) {
        if (!identicalDuplicates.includes(t.name) && !conflictingDuplicates.includes(t.name)) {
          identicalDuplicates.push(t.name);
        }
      } else {
        const idx = identicalDuplicates.indexOf(t.name);
        if (idx !== -1) identicalDuplicates.splice(idx, 1);
        if (!conflictingDuplicates.includes(t.name)) {
          conflictingDuplicates.push(t.name);
        }
      }
      prevList.push(t);
    }

    const has = (k) => map.has(k);
    const validSecs = (k) => {
      const t = map.get(k);
      return t && typeof t.secs === 'number' && !Number.isNaN(t.secs) ? t.secs : null;
    };
    const hasMustUnderstandNoStore = has('must-understand') && has('no-store');
    const effectiveNoStore = has('no-store') && !has('must-understand');

    return {
      map,
      has,
      validSecs,
      hasBarePrivate,
      hasBareNoCache,
      fieldPrivateValues,
      fieldNoCacheValues,
      hasMustUnderstandNoStore,
      effectiveNoStore,
      duplicateIndices,
      identicalDuplicates,
      conflictingDuplicates,
    };
  }

  /**
   * Build a calm, accurate one-sentence plain-English synthesis plus any conflict note.
   */
  function synthesize(tokens, options = {}) {
    const { scope, headerName } = normalizeCcOptions(options);
    const isCdnScope = scope === 'cdn';
    const headerLabel = displayHeaderName(headerName);

    if (tokens.length === 0) {
      return {
        summary: isCdnScope
          ? `Type or paste any ${headerLabel} header above to see how CDNs and shared caches handle it.`
          : 'Type or paste any Cache-Control header above to see how browsers and CDNs handle it.',
        note: '',
      };
    }

    if (tokens.every((t) => t.diagnostic === 'error')) {
      const hasMalformedKnown = tokens.some((t) => KNOWN_DIRECTIVES.includes(t.name));
      return {
        summary: isCdnScope
          ? (hasMalformedKnown
            ? 'No valid CDN caching directives; shared caches ignore invalid values and fall back to Cache-Control or default caching.'
            : 'No standard CDN caching directives; shared caches ignore these and fall back to Cache-Control or default caching.')
          : (hasMalformedKnown
            ? 'No valid caching directives; browsers and CDNs ignore invalid values and fall back to default caching.'
            : 'No standard response caching directives; browsers and CDNs ignore these and fall back to default caching.'),
        note: '',
      };
    }

    const {
      map,
      has,
      validSecs,
      hasBarePrivate,
      hasBareNoCache,
      fieldPrivateValues,
      fieldNoCacheValues,
      hasMustUnderstandNoStore,
      effectiveNoStore,
      identicalDuplicates,
      conflictingDuplicates,
    } = analyzeTokens(tokens);

    const maxAge = validSecs('max-age');
    const sMaxAge = validSecs('s-maxage');
    const swr = validSecs('stale-while-revalidate');
    const sie = validSecs('stale-if-error');
    const surrogateContentTok = headerName === 'surrogate-control' && has('content') ? map.get('content') : null;
    const surrogateContentVal = surrogateContentTok && surrogateContentTok.value ? surrogateContentTok.value : '';

    const notes = [];
    if (has('public') && hasBarePrivate) {
      notes.push('Conflict: public and private contradict each other; private takes precedence.');
    }
    if (effectiveNoStore) {
      const overridden = [];
      const redundant = [];
      if (has('public')) overridden.push('public');
      if (has('private')) redundant.push('private');
      if (maxAge !== null) {
        if (maxAge > 0) overridden.push('max-age');
        else redundant.push('max-age=0');
      }
      if (sMaxAge !== null) {
        if (sMaxAge > 0) overridden.push('s-maxage');
        else redundant.push('s-maxage=0');
      }
      if (has('immutable')) overridden.push('immutable');
      if (swr !== null) {
        if (swr > 0) overridden.push('stale-while-revalidate');
        else redundant.push('stale-while-revalidate=0');
      }
      if (sie !== null) {
        if (sie > 0) overridden.push('stale-if-error');
        else redundant.push('stale-if-error=0');
      }
      for (const d of ['no-cache', 'must-revalidate', 'proxy-revalidate']) {
        if (has(d)) redundant.push(d);
      }

      if (overridden.length > 0 && redundant.length > 0) {
        notes.push(`Note: no-store prevents all storage, overriding ${listFmt.format(overridden)} and making ${listFmt.format(redundant)} redundant.`);
      } else if (overridden.length > 0) {
        notes.push(`Note: no-store prevents all storage, overriding ${listFmt.format(overridden)}.`);
      } else if (redundant.length > 0) {
        notes.push(`Note: no-store prevents all storage, making ${listFmt.format(redundant)} redundant.`);
      }
    }
    if (hasBarePrivate && !effectiveNoStore) {
      if (isCdnScope) {
        const overridden = [];
        const redundant = [];
        if (has('public')) overridden.push('public');
        if (maxAge !== null) {
          if (maxAge > 0) overridden.push('max-age');
          else redundant.push('max-age=0');
        }
        if (sMaxAge !== null) {
          if (sMaxAge > 0) overridden.push('s-maxage');
          else redundant.push('s-maxage=0');
        }
        if (has('immutable')) overridden.push('immutable');
        if (swr !== null) {
          if (swr > 0) overridden.push('stale-while-revalidate');
          else redundant.push('stale-while-revalidate=0');
        }
        if (sie !== null) {
          if (sie > 0) overridden.push('stale-if-error');
          else redundant.push('stale-if-error=0');
        }
        for (const d of ['no-cache', 'must-revalidate', 'proxy-revalidate']) {
          if (has(d)) redundant.push(d);
        }
        const sharedOnly = [...overridden, ...redundant].filter((d) => d !== 'public');
        if (sharedOnly.length > 0) {
          const verb = sharedOnly.length === 1 ? 'has' : 'have';
          notes.push(`Note: private forbids shared caches from storing, so ${listFmt.format(sharedOnly)} ${verb} no effect.`);
        }
      } else {
        const sharedOnly = ['s-maxage', 'proxy-revalidate'].filter(has);
        if (sharedOnly.length > 0) {
          const verb = sharedOnly.length === 1 ? 'has' : 'have';
          notes.push(`Note: private forbids shared caches from storing, so ${listFmt.format(sharedOnly)} ${verb} no effect.`);
        }
      }
    }
    if (hasBareNoCache && !effectiveNoStore && !(isCdnScope && hasBarePrivate)) {
      const overriddenByNoCache = [];
      if (maxAge !== null && maxAge > 0) overriddenByNoCache.push('max-age');
      if (sMaxAge !== null && sMaxAge > 0 && !hasBarePrivate) overriddenByNoCache.push('s-maxage');
      if (has('immutable')) overriddenByNoCache.push('immutable');
      if (swr !== null && swr > 0) overriddenByNoCache.push('stale-while-revalidate');
      if (overriddenByNoCache.length > 0) {
        const verb = overriddenByNoCache.length === 1 ? 'is' : 'are';
        notes.push(`Note: no-cache forces revalidation on every request even while ${listFmt.format(overriddenByNoCache)} ${verb} set.`);
      }
      const redundantWithNoCache = [];
      if (maxAge === 0) redundantWithNoCache.push('max-age=0');
      if (sMaxAge === 0 && !hasBarePrivate) redundantWithNoCache.push('s-maxage=0');
      if (swr === 0) redundantWithNoCache.push('stale-while-revalidate=0');
      if (has('must-revalidate')) redundantWithNoCache.push('must-revalidate');
      if (has('proxy-revalidate') && !hasBarePrivate) redundantWithNoCache.push('proxy-revalidate');
      if (redundantWithNoCache.length > 0) {
        notes.push(`Note: no-cache already forces revalidation on every request, making ${listFmt.format(redundantWithNoCache)} redundant.`);
      }
    }
    if (has('must-understand') && !has('no-store')) {
      notes.push('Note: must-understand should be paired with no-store so caches that do not recognize it will not store the response.');
    }
    if (!effectiveNoStore && !hasBareNoCache && !(isCdnScope && hasBarePrivate)) {
      const effectiveSMaxAge = hasBarePrivate ? null : sMaxAge;
      const hasExplicitTtl = maxAge !== null || effectiveSMaxAge !== null;
      const hasPositiveFreshness = (maxAge !== null && maxAge > 0) || (effectiveSMaxAge !== null && effectiveSMaxAge > 0);
      const hasBrowserPositiveFreshness = !isCdnScope && maxAge !== null && maxAge > 0;

      if (isCdnScope && effectiveSMaxAge !== null && maxAge !== null && effectiveSMaxAge !== maxAge) {
        notes.push('Note: s-maxage overrides max-age for shared caches inside this targeted header.');
      }

      if (has('immutable') && isCdnScope) {
        notes.push('Note: immutable is a browser reload optimization and has no effect on most CDNs.');
      } else if (has('immutable') && !hasBrowserPositiveFreshness) {
        if (maxAge === 0) {
          notes.push('Note: immutable is a browser reload optimization and has no effect with max-age=0.');
        } else if (effectiveSMaxAge !== null && effectiveSMaxAge > 0) {
          notes.push('Note: immutable is a browser reload optimization; pair it with a positive max-age (s-maxage only targets shared caches).');
        } else if (!hasPositiveFreshness) {
          const zeroTtls = [];
          if (effectiveSMaxAge === 0) zeroTtls.push('s-maxage=0');
          if (zeroTtls.length > 0) {
            notes.push(`Note: immutable only applies while a response is fresh, so it has no effect with ${listFmt.format(zeroTtls)}.`);
          } else {
            notes.push('Note: immutable only applies while a response is fresh; pair it with a positive max-age or s-maxage.');
          }
        }
      }

      if (effectiveSMaxAge !== null && has('proxy-revalidate')) {
        notes.push('Note: s-maxage already implies proxy-revalidate for shared caches, making proxy-revalidate redundant.');
      }

      if (!hasExplicitTtl) {
        const needsTtl = [];
        if (swr !== null) needsTtl.push('stale-while-revalidate');
        if (sie !== null) needsTtl.push('stale-if-error');
        if (has('must-revalidate')) needsTtl.push('must-revalidate');
        if (has('proxy-revalidate') && !hasBarePrivate) needsTtl.push('proxy-revalidate');
        if (needsTtl.length > 0) {
          const verb = needsTtl.length === 1 ? 'only takes' : 'only take';
          notes.push(`Note: ${listFmt.format(needsTtl)} ${verb} effect once a response becomes stale; pair with max-age or s-maxage instead of relying on heuristic freshness.`);
        }
      }
    }
    const clampedNames = [];
    const eqWsNames = [];
    for (const t of tokens) {
      if (t.diagnostic === 'error') continue;
      if (t.clamped && !clampedNames.includes(t.name)) clampedNames.push(t.name);
      if (t.hasEqWhitespace && !eqWsNames.includes(t.name)) eqWsNames.push(t.name);
    }
    if (clampedNames.length > 0) {
      const verb = clampedNames.length === 1 ? 'was' : 'were';
      notes.push(`Note: ${listFmt.format(clampedNames)} exceeded the maximum displayable duration and ${verb} clamped to ${formatDuration(MAX_DELTA_SECONDS)}.`);
    }
    if (eqWsNames.length > 0) {
      const pronoun = eqWsNames.length === 1 ? 'it' : 'them';
      notes.push(`Note: whitespace around "=" in ${listFmt.format(eqWsNames)} violates RFC 9111 syntax; some caches may ignore ${pronoun}.`);
    }
    if (conflictingDuplicates.length > 0) {
      const verb = conflictingDuplicates.length === 1 ? 'appears' : 'appear';
      notes.push(`Note: ${listFmt.format(conflictingDuplicates)} ${verb} more than once with conflicting values; caches handle duplicates inconsistently.`);
    }
    if (identicalDuplicates.length > 0) {
      const verb = identicalDuplicates.length === 1 ? 'appears' : 'appear';
      notes.push(`Note: ${listFmt.format(identicalDuplicates)} ${verb} more than once; duplicates are redundant.`);
    }

    const appendSurrogateContent = (text) => {
      if (!surrogateContentVal) return text;
      return `${text} Requires surrogate capability ${surrogateContentVal}.`;
    };

    if (effectiveNoStore) {
      const extra = has('no-transform') ? ' Intermediaries cannot modify the payload.' : '';
      const base = isCdnScope
        ? `Never stored by CDNs or targeted shared caches; every request passes through to the origin.${extra}`
        : `Never stored by any browser, CDN, or proxy; every request fetches fresh from the origin.${extra}`;
      return {
        summary: appendSurrogateContent(base),
        note: notes.join(' '),
      };
    }

    const isPrivate = hasBarePrivate;
    const isNoCache = hasBareNoCache;
    const isImmutable = has('immutable');
    const isMustReval = has('must-revalidate');
    const isProxyReval = has('proxy-revalidate');

    const wrapMustUnderstand = (text) => {
      if (!hasMustUnderstandNoStore) return text;
      const lowered = text.charAt(0).toLowerCase() + text.slice(1);
      return isCdnScope
        ? `For shared caches that understand this status code: ${lowered} Other shared caches do not store it.`
        : `For caches that understand this status code: ${lowered} Other caches do not store it.`;
    };

    const appendFieldExtras = (text) => {
      let out = text;
      if (!isPrivate && fieldPrivateValues.length > 0) {
        const fields = fieldPrivateValues.join(', ');
        const isPlural = fields.includes(',');
        out += isCdnScope
          ? ` The ${fields} header ${isPlural ? 'fields are' : 'field is'} excluded from the shared cache.`
          : ` The ${fields} header ${isPlural ? 'fields are' : 'field is'} kept private to the browser.`;
      }
      if (!isNoCache && fieldNoCacheValues.length > 0) {
        const fields = fieldNoCacheValues.join(', ');
        const isPlural = fields.includes(',');
        out += ` The ${fields} header ${isPlural ? 'fields' : 'field'} must be revalidated or omitted before reuse.`;
      }
      return appendSurrogateContent(out);
    };

    if (isCdnScope && isPrivate) {
      const extra = has('no-transform') ? ' Intermediaries cannot modify the payload.' : '';
      return {
        summary: wrapMustUnderstand(appendFieldExtras(`Not stored by CDNs or targeted shared caches; Cache-Control governs browsers separately.${extra}`)),
        note: notes.join(' '),
      };
    }

    if (isNoCache) {
      const where = isCdnScope
        ? 'by CDNs and shared caches'
        : (isPrivate ? 'only in the user\u2019s browser' : 'by browsers and CDNs');
      const sieClause = sie !== null && sie > 0 ? `, with a fallback of up to ${formatDuration(sie)} if the origin errors` : '';
      const extra = has('no-transform') ? ' Intermediaries cannot modify the payload.' : '';
      const base = `Stored ${where}, but revalidated with the origin server on every request before reuse${sieClause}.${extra}`;
      return {
        summary: wrapMustUnderstand(appendFieldExtras(base)),
        note: notes.join(' '),
      };
    }

    let summary = '';
    let isAuxiliaryFallback = false;

    if (isCdnScope) {
      const cdnTtl = sMaxAge !== null ? sMaxAge : maxAge;
      if (cdnTtl !== null && cdnTtl > 0) {
        summary = `Cached by shared CDNs for ${formatDuration(cdnTtl)}`;
      } else if (cdnTtl === 0) {
        if (swr !== null && swr > 0) {
          summary = 'Stored by shared CDNs, immediately stale';
        } else if (isMustReval || isProxyReval || sMaxAge !== null) {
          summary = 'Stored by shared CDNs, immediately stale, and strictly revalidated with the origin before reuse';
        } else {
          summary = 'Stored by shared CDNs, but immediately stale and revalidated before reuse';
        }
      } else if (has('public')) {
        summary = 'Allowed in shared CDN caches using heuristic freshness';
      } else if (hasMustUnderstandNoStore) {
        const extra = has('no-transform') ? ' Intermediaries cannot modify the payload.' : '';
        return {
          summary: appendFieldExtras(`Stored only by shared caches that understand this status code (using heuristic freshness); other shared caches do not store it.${extra}`),
          note: notes.join(' '),
        };
      } else if (surrogateContentVal) {
        summary = `Declares surrogate capability requirements (${surrogateContentVal}) without an explicit CDN freshness lifetime.`;
        return {
          summary: wrapMustUnderstand(summary),
          note: notes.join(' '),
        };
      } else if (fieldPrivateValues.length > 0 || fieldNoCacheValues.length > 0) {
        summary = 'Allowed in shared CDN caches using heuristic freshness';
      } else {
        summary = 'Applies auxiliary CDN caching rules without an explicit freshness lifetime';
        isAuxiliaryFallback = true;
      }
    } else if (isPrivate) {
      if (maxAge !== null && maxAge > 0) {
        summary = `Cached only in the user\u2019s browser for ${formatDuration(maxAge)}`;
      } else if (maxAge === 0) {
        if (swr !== null && swr > 0) {
          summary = 'Stored only in the user\u2019s browser, immediately stale';
        } else if (isMustReval) {
          summary = 'Stored only in the user\u2019s browser, immediately stale, and strictly revalidated with the origin before reuse';
        } else {
          summary = 'Stored only in the user\u2019s browser and revalidated on every request';
        }
      } else {
        summary = 'Restricted to the user\u2019s browser cache; shared CDNs and proxies must not store it';
      }
    } else if (sMaxAge !== null && maxAge !== null && sMaxAge !== maxAge) {
      if (maxAge === 0) {
        summary = `Revalidated by browsers on every request and cached by CDNs for ${formatDuration(sMaxAge)}`;
      } else if (sMaxAge === 0) {
        summary = `Revalidated by CDNs on every request and cached by browsers for ${formatDuration(maxAge)}`;
      } else {
        summary = `Cached by browsers for ${formatDuration(maxAge)} and by CDNs for ${formatDuration(sMaxAge)}`;
      }
    } else if (sMaxAge !== null && maxAge !== null && sMaxAge === maxAge) {
      if (maxAge === 0) {
        if (swr !== null && swr > 0) {
          summary = 'Stored by browsers and CDNs, immediately stale';
        } else if (isMustReval) {
          summary = 'Stored by browsers and CDNs, immediately stale, and strictly revalidated with the origin before reuse';
        } else {
          summary = 'Stored by browsers and CDNs, but immediately stale and revalidated before reuse';
        }
      } else {
        summary = `Cached by browsers and CDNs for ${formatDuration(maxAge)}`;
      }
    } else if (sMaxAge !== null) {
      if (sMaxAge === 0) {
        summary = swr !== null && swr > 0
          ? 'Stored by shared CDNs, immediately stale'
          : 'Stored by shared CDNs, but immediately stale and revalidated before reuse';
      } else {
        summary = `Cached by shared CDNs for ${formatDuration(sMaxAge)}`;
      }
    } else if (maxAge !== null && maxAge > 0) {
      summary = `Cached by browsers and CDNs for ${formatDuration(maxAge)}`;
    } else if (maxAge === 0) {
      if (swr !== null && swr > 0) {
        summary = 'Stored by caches, immediately stale';
      } else if (isMustReval) {
        summary = 'Stored by caches, immediately stale, and strictly revalidated with the origin before reuse';
      } else {
        summary = 'Stored by caches, but immediately stale and revalidated before reuse';
      }
    } else if (has('public')) {
      summary = 'Allowed in both browser and shared CDN caches using heuristic freshness';
    } else if (hasMustUnderstandNoStore) {
      const extra = has('no-transform') ? ' Intermediaries cannot modify the payload.' : '';
      return {
        summary: appendFieldExtras(`Stored only by caches that understand this status code (using heuristic freshness); other caches do not store it.${extra}`),
        note: notes.join(' '),
      };
    } else if (fieldPrivateValues.length > 0 || fieldNoCacheValues.length > 0) {
      summary = 'Allowed in caches using heuristic freshness';
    } else {
      summary = 'Applies auxiliary caching rules without an explicit freshness lifetime';
      isAuxiliaryFallback = true;
    }

    const effectiveSMaxAge = isPrivate ? null : sMaxAge;
    const hasExplicitTtl = maxAge !== null || effectiveSMaxAge !== null;
    const hasPositiveTtl = (maxAge !== null && maxAge > 0) || (effectiveSMaxAge !== null && effectiveSMaxAge > 0);
    const hasBrowserPositiveTtl = !isCdnScope && maxAge !== null && maxAge > 0;
    const strictRevalName = isMustReval ? 'must-revalidate' : (isProxyReval && !isPrivate ? 'proxy-revalidate' : '');
    const strictCaveat = strictRevalName
      ? ` (though strict caches may refuse stale due to ${strictRevalName})`
      : '';
    const hasSwr = swr !== null && swr > 0;
    const hasSie = sie !== null && sie > 0;

    if (isAuxiliaryFallback) {
      if (hasSwr && hasSie) {
        summary += `; once stale, serves stale for up to ${formatDuration(swr)} while revalidating${strictCaveat}, with a fallback of up to ${formatDuration(sie)} if the origin errors.`;
      } else if (hasSwr) {
        summary += `; once stale, serves stale for up to ${formatDuration(swr)} while revalidating${strictCaveat}.`;
      } else if (hasSie) {
        summary += `; once stale, serves stale with a fallback of up to ${formatDuration(sie)} if the origin errors${strictCaveat}.`;
      } else {
        summary += '.';
      }
      return { summary: wrapMustUnderstand(appendFieldExtras(summary)), note: notes.join(' ') };
    }

    const clauses = [];
    if (isImmutable && hasBrowserPositiveTtl) {
      clauses.push('never revalidated on reload while fresh');
    }
    let emittedStrictCaveat = false;
    if (hasSwr) {
      const prefix = hasExplicitTtl ? 'then served stale' : 'once stale, served stale';
      clauses.push(`${prefix} for up to ${formatDuration(swr)} while revalidating${strictCaveat}`);
      emittedStrictCaveat = Boolean(strictCaveat);
    } else if (hasPositiveTtl) {
      const when = isImmutable && hasBrowserPositiveTtl ? 'once expired' : 'on the next request';
      const hasSharedOnlyTtl = isCdnScope || (maxAge === null && effectiveSMaxAge !== null && effectiveSMaxAge > 0);
      const impliesCdnStrict = effectiveSMaxAge !== null && effectiveSMaxAge > 0;
      if (isMustReval || (isCdnScope && isProxyReval)) {
        clauses.push('then strictly revalidated with the origin before reuse');
      } else if (hasSharedOnlyTtl && impliesCdnStrict) {
        clauses.push('then strictly revalidated with the origin before reuse');
      } else if (!isCdnScope && ((isProxyReval && !isPrivate) || impliesCdnStrict)) {
        clauses.push('then revalidated with the origin (strictly by CDNs)');
      } else {
        clauses.push(`then revalidated with the origin ${when}`);
      }
    }
    if (hasSie) {
      const sieCaveat = !emittedStrictCaveat ? strictCaveat : '';
      const siePrefix = !hasExplicitTtl && !hasSwr ? 'once stale, ' : '';
      clauses.push(`${siePrefix}with a fallback of up to ${formatDuration(sie)} if the origin errors${sieCaveat}`);
    }

    if (clauses.length > 0) {
      summary += `, ${clauses.join(', ')}.`;
    } else {
      summary += '.';
    }

    if (has('no-transform') && !isAuxiliaryFallback) {
      summary += ' Intermediaries cannot modify the payload.';
    }

    return { summary: wrapMustUnderstand(appendFieldExtras(summary)), note: notes.join(' ') };
  }

  /**
   * Suggest typical resource types / URL strategies for well-defined caching archetypes.
   * Returns an empty string for ambiguous or auxiliary-only headers rather than guessing.
   */
  function getUseCase(tokens, options = {}) {
    const { scope, headerName } = normalizeCcOptions(options);
    const isCdnScope = scope === 'cdn';

    if (tokens.length === 0 || tokens.every((t) => t.diagnostic === 'error')) {
      return '';
    }

    const {
      has,
      validSecs,
      hasBarePrivate,
      hasBareNoCache,
      hasMustUnderstandNoStore,
      effectiveNoStore,
    } = analyzeTokens(tokens);

    const isPrivate = hasBarePrivate;
    const maxAge = validSecs('max-age');
    const sMaxAge = validSecs('s-maxage');
    const swr = validSecs('stale-while-revalidate');
    const isImmutable = has('immutable');

    if (isCdnScope) {
      if (hasMustUnderstandNoStore) {
        return 'Best for shared-cache responses with uncommon cacheable status codes; CDNs that understand the status code may store it while others bypass caching.';
      }
      if (effectiveNoStore) {
        return 'Best for dynamic, personalized, or sensitive responses that must bypass the CDN edge cache on every request.';
      }
      if (isPrivate) {
        return 'Best for keeping responses out of the shared CDN edge cache while letting Cache-Control govern browsers.';
      }
      if (hasBareNoCache) {
        return 'Best for HTML or API responses that the CDN may store but must revalidate with the origin before serving.';
      }
      const cdnTtl = sMaxAge !== null ? sMaxAge : maxAge;
      if (cdnTtl === 0) {
        return 'Best for forcing the CDN to revalidate on every request while Cache-Control controls browsers separately.';
      }
      if (cdnTtl !== null && cdnTtl > 0) {
        if (swr !== null && swr > 0) {
          return 'Best for edge-cached HTML, feeds, or API responses where serving stale from the CDN during background refresh is acceptable.';
        }
        if (cdnTtl >= 2592000) {
          return 'Best for versioned or rarely changing static assets cached long-term at the CDN edge.';
        }
        if (cdnTtl >= 3600) {
          return 'Best for semi-static pages, media, or API responses cached at the CDN edge where occasional staleness is fine.';
        }
        return 'Best for frequently updated HTML pages, feeds, or public API responses cached briefly at the CDN edge.';
      }
      if (headerName === 'surrogate-control' && has('content')) {
        return 'Best for signaling edge processing capabilities (such as ESI fragments) to the CDN.';
      }
      return '';
    }

    if (hasMustUnderstandNoStore) {
      return 'Best for responses with uncommon cacheable status codes; caches that understand the status code ignore no-store, while others fall back to not storing it.';
    }

    if (effectiveNoStore) {
      return 'Best for sensitive data (PII, auth, checkout). Avoid on regular HTML pages, as it can disable back/forward cache (bfcache); use no-cache or max-age=0 when you just need fresh content.';
    }

    if (hasBareNoCache) {
      return isPrivate
        ? 'Best for personalized HTML or authenticated API responses that must stay fresh.'
        : 'Best for HTML documents and unhashed assets that need instant updates without re-downloading unchanged bytes.';
    }

    if (isPrivate) {
      if (maxAge === 0) {
        return 'Best for personalized HTML or authenticated API responses that must stay fresh.';
      }
      if (maxAge !== null && maxAge > 0) {
        return maxAge <= 3600
          ? 'Best for user-specific API responses or personalized pages that can be reused briefly in the browser.'
          : 'Best for user-specific assets or account data that rarely changes and shouldn\u2019t be cached on a CDN.';
      }
      return 'Best for personalized or authenticated responses that must not be stored in shared CDNs.';
    }

    if (sMaxAge !== null) {
      if (sMaxAge === 0 && maxAge !== null && maxAge > 0) {
        return 'Best for responses cached in the browser while shared CDNs always revalidate with the origin.';
      }
      if (sMaxAge > 0) {
        if (maxAge !== null && sMaxAge > maxAge) {
          return 'Best for CDN-cached HTML pages or API responses that stay fresh at the edge longer than in browsers.';
        }
        if (maxAge !== null && sMaxAge < maxAge) {
          return 'Best for responses with a shorter CDN edge TTL than browser cache lifetime (for example, to refresh shared caches more frequently).';
        }
        if (maxAge === null) {
          return 'Best for CDN-cached HTML or API responses controlled at the edge without a browser freshness window.';
        }
      }
    }

    const hasPositiveTtl = (maxAge !== null && maxAge > 0) || (sMaxAge !== null && sMaxAge > 0);

    if (isImmutable && hasPositiveTtl) {
      const base = 'Best for content-hashed static assets (JS, CSS, fonts, images) whose URLs change on every edit.';
      if (maxAge !== null && maxAge > 0 && maxAge < 86400) {
        return `${base} With a short ${formatDuration(maxAge)} max-age, browsers only skip reload revalidation briefly; consider a longer TTL (up to 1 year) for versioned assets.`;
      }
      return base;
    }

    if (swr !== null && swr > 0 && hasPositiveTtl) {
      return 'Best for CDN-cached HTML, feeds, or unhashed media where briefly serving stale content is acceptable.';
    }

    if (maxAge === 0) {
      return 'Best for HTML documents and unhashed assets that need instant updates without re-downloading unchanged bytes.';
    }

    if (maxAge !== null && maxAge > 0) {
      if (maxAge >= 2592000) {
        return 'Best for versioned or rarely changing static assets (JS, CSS, fonts, images); avoid on unhashed files you update often.';
      }
      if (maxAge >= 3600) {
        return 'Best for unhashed images, media, or semi-static pages where occasional staleness is fine.';
      }
      return 'Best for frequently updated HTML pages, feeds, or public API responses.';
    }

    return '';
  }

  const DIRECTIVE_ROLES = {
    public: 'scope',
    private: 'scope',
    'max-age': 'freshness',
    's-maxage': 'freshness',
    immutable: 'freshness',
    'stale-while-revalidate': 'stale',
    'stale-if-error': 'stale',
    'no-cache': 'revalidate',
    'must-revalidate': 'revalidate',
    'proxy-revalidate': 'revalidate',
    'must-understand': 'revalidate',
    'no-store': 'restrict',
    'no-transform': 'restrict',
  };

  const DIRECTIVE_NAME_RE = /\b(stale-while-revalidate|stale-if-error|must-revalidate|proxy-revalidate|must-understand|no-transform|no-store|no-cache|s-maxage|immutable|max-age|private|public)(?:=(\d+))?\b/g;

  function getInlineDirectiveRole(name, value, tokens) {
    if ((name === 'max-age' || name === 's-maxage') && value === '0') {
      return 'revalidate';
    }
    if (tokens) {
      const match = tokens.find((t) => t.name === name && t.diagnostic !== 'error')
        || tokens.find((t) => t.name === name);
      if (match && match.role) return match.role;
    }
    return DIRECTIVE_ROLES[name] || 'unknown';
  }

  /**
   * Mark valid directives that are superseded, redundant, or missing a recommended companion directive.
   */
  function markDiagnostics(tokens, options = {}) {
    const { scope } = normalizeCcOptions(options);
    const isCdnScope = scope === 'cdn';

    const {
      has,
      validSecs,
      hasBarePrivate,
      hasBareNoCache,
      effectiveNoStore,
      duplicateIndices,
    } = analyzeTokens(tokens);

    const maxAge = validSecs('max-age');
    const effectiveSMaxAge = hasBarePrivate ? null : validSecs('s-maxage');
    const hasExplicitTtl = maxAge !== null || effectiveSMaxAge !== null;
    const hasBrowserPositiveFreshness = !isCdnScope && maxAge !== null && maxAge > 0;
    const missingNoStoreForMustUnderstand = has('must-understand') && !has('no-store');
    const staleOrRevalNeedsTtl = new Set([
      'stale-while-revalidate', 'stale-if-error', 'must-revalidate', 'proxy-revalidate',
    ]);

    const overriddenByNoStore = new Set([
      'public', 'private', 'max-age', 's-maxage', 'immutable',
      'stale-while-revalidate', 'stale-if-error',
      'no-cache', 'must-revalidate', 'proxy-revalidate',
    ]);
    const overriddenByPrivate = isCdnScope
      ? new Set([
        'public', 'max-age', 's-maxage', 'immutable',
        'stale-while-revalidate', 'stale-if-error',
        'no-cache', 'must-revalidate', 'proxy-revalidate',
      ])
      : new Set(['public', 's-maxage', 'proxy-revalidate']);
    const overriddenByNoCache = new Set([
      'must-revalidate', 'proxy-revalidate', 'max-age', 's-maxage',
      'immutable', 'stale-while-revalidate',
    ]);

    for (const tok of tokens) {
      if (tok.diagnostic === 'error') continue;
      if (duplicateIndices.has(tok.index)) {
        tok.diagnostic = 'superseded';
      } else if (effectiveNoStore && overriddenByNoStore.has(tok.name)) {
        tok.diagnostic = 'superseded';
      } else if (hasBarePrivate && overriddenByPrivate.has(tok.name)) {
        tok.diagnostic = 'superseded';
      } else if (hasBareNoCache && overriddenByNoCache.has(tok.name)) {
        tok.diagnostic = 'superseded';
      } else if (isCdnScope && !effectiveNoStore && !hasBarePrivate && !hasBareNoCache && effectiveSMaxAge !== null && maxAge !== null && effectiveSMaxAge !== maxAge && tok.name === 'max-age') {
        tok.diagnostic = 'superseded';
      } else if (!effectiveNoStore && !hasBareNoCache && effectiveSMaxAge !== null && tok.name === 'proxy-revalidate') {
        tok.diagnostic = 'superseded';
      } else if (missingNoStoreForMustUnderstand && tok.name === 'must-understand') {
        tok.diagnostic = 'warning';
      } else if (!effectiveNoStore && !hasBareNoCache && !(isCdnScope && hasBarePrivate) && tok.name === 'immutable' && (isCdnScope || !hasBrowserPositiveFreshness)) {
        tok.diagnostic = 'warning';
      } else if (!effectiveNoStore && !hasBareNoCache && !hasExplicitTtl && staleOrRevalNeedsTtl.has(tok.name)) {
        tok.diagnostic = 'warning';
      } else if (tok.clamped || tok.hasEqWhitespace) {
        tok.diagnostic = 'warning';
      }
    }
  }

  /**
   * Build normalized timeline tracks with proportional logarithmic segment spans.
   * Returns an empty array when no positive caching windows exist.
   */
  function buildTimelineTracks(tokens, options = {}) {
    const { scope } = normalizeCcOptions(options);
    const isCdnScope = scope === 'cdn';

    const {
      map,
      has,
      validSecs,
      hasBarePrivate,
      hasBareNoCache,
      effectiveNoStore,
    } = analyzeTokens(tokens);

    if (effectiveNoStore || hasBareNoCache || (isCdnScope && hasBarePrivate)) {
      return [];
    }

    const isPrivate = hasBarePrivate;
    const maxAge = validSecs('max-age');
    const sMaxAge = isPrivate ? null : validSecs('s-maxage');
    const swr = validSecs('stale-while-revalidate');
    const sie = validSecs('stale-if-error');
    const isImmutable = has('immutable');
    const isMustReval = has('must-revalidate');
    const isProxyReval = has('proxy-revalidate');

    const hasPositiveTime = isCdnScope
      ? (((sMaxAge !== null ? sMaxAge : maxAge) > 0) || (swr > 0) || (sie > 0))
      : ((maxAge > 0) || (sMaxAge > 0) || (swr > 0) || (sie > 0));
    if (!hasPositiveTime) {
      return [];
    }

    // Build either 1 unified track, 1 CDN-only track, or 2 parallel tracks (Browser vs CDN)
    const rawTracks = [];
    if (isCdnScope) {
      const cdnFresh = sMaxAge !== null ? sMaxAge : maxAge;
      const freshTok = sMaxAge !== null ? map.get('s-maxage') : map.get('max-age');
      rawTracks.push({
        scope: 'CDN / shared cache',
        isShared: true,
        isCdnOnly: true,
        hasExplicitTtl: cdnFresh !== null,
        fresh: cdnFresh ?? 0,
        freshTok,
        swr,
        sie,
        strictReval: isMustReval || isProxyReval || sMaxAge !== null,
      });
    } else if (isPrivate) {
      rawTracks.push({ scope: 'Browser', isShared: false, hasExplicitTtl: maxAge !== null, fresh: maxAge ?? 0, freshTok: map.get('max-age'), swr, sie });
      rawTracks.push({ scope: 'CDN / shared cache', isShared: true, isCdnOnly: true, bypass: true, bypassTok: map.get('private') });
    } else if (sMaxAge !== null && maxAge !== null && (sMaxAge !== maxAge || !isMustReval)) {
      // Split tracks when Browser and CDN differ in TTL or when s-maxage implies proxy-revalidate on CDNs only
      rawTracks.push({ scope: 'Browser', isShared: false, hasExplicitTtl: true, fresh: maxAge, freshTok: map.get('max-age'), swr, sie });
      rawTracks.push({ scope: 'CDN / shared cache', isShared: true, isCdnOnly: true, hasExplicitTtl: true, fresh: sMaxAge, freshTok: map.get('s-maxage'), swr, sie, strictReval: true });
    } else if (sMaxAge !== null && maxAge !== null) {
      rawTracks.push({ scope: 'Browser & CDN', isShared: true, hasExplicitTtl: true, fresh: maxAge, freshTok: map.get('max-age'), swr, sie });
    } else if (sMaxAge !== null) {
      rawTracks.push({ scope: 'CDN / shared cache', isShared: true, isCdnOnly: true, hasExplicitTtl: true, fresh: sMaxAge, freshTok: map.get('s-maxage'), swr, sie, strictReval: true });
    } else if (isProxyReval && !isMustReval) {
      // proxy-revalidate applies only to shared caches, not browsers
      rawTracks.push({ scope: 'Browser', isShared: false, hasExplicitTtl: maxAge !== null, fresh: maxAge ?? 0, freshTok: map.get('max-age'), swr, sie });
      rawTracks.push({ scope: 'CDN / shared cache', isShared: true, isCdnOnly: true, hasExplicitTtl: maxAge !== null, fresh: maxAge ?? 0, freshTok: map.get('max-age'), swr, sie, strictReval: true });
    } else {
      rawTracks.push({ scope: 'Browser & CDN', isShared: true, hasExplicitTtl: maxAge !== null, fresh: maxAge ?? 0, freshTok: map.get('max-age'), swr, sie });
    }

    const swrTok = map.get('stale-while-revalidate');
    const sieTok = map.get('stale-if-error');
    const logWeight = (secs) => Math.max(1.2, Math.log10(secs + 10));

    return rawTracks.map((track) => {
      const segs = [];
      let cursor = 0;
      const tickAt = (pos) => {
        if (!track.hasExplicitTtl) {
          return pos === 0 ? 'after expiry' : `expiry +${formatShortDuration(pos)}`;
        }
        return pos === 0 ? '0' : `+${formatShortDuration(pos)}`;
      };

      if (track.bypass) {
        segs.push({
          kind: 'bypass',
          label: 'Not stored · always origin',
          tick: '0',
          weight: 1,
          index: track.bypassTok ? track.bypassTok.index : null,
        });
      } else {
        const showImmutable = isImmutable && !track.isCdnOnly;
        if (track.fresh > 0) {
          segs.push({
            kind: 'fresh',
            label: showImmutable ? `Fresh · immutable · ${formatShortDuration(track.fresh)}` : `Fresh · ${formatShortDuration(track.fresh)}`,
            tick: '0',
            weight: logWeight(track.fresh),
            index: track.freshTok ? track.freshTok.index : null,
          });
          cursor += track.fresh;
        }

        if (track.swr > 0) {
          const overlapsSie = track.sie > 0 && track.sie <= track.swr;
          let swrLabel;
          if (overlapsSie && track.sie === track.swr) {
            swrLabel = `Stale / error · +${formatShortDuration(track.swr)}`;
          } else if (overlapsSie) {
            swrLabel = `Stale · +${formatShortDuration(track.swr)} (error · +${formatShortDuration(track.sie)})`;
          } else {
            swrLabel = `Stale grace · +${formatShortDuration(track.swr)}`;
          }
          segs.push({
            kind: 'stale',
            label: swrLabel,
            tick: tickAt(cursor),
            weight: logWeight(track.swr),
            index: swrTok ? swrTok.index : null,
          });
          cursor += track.swr;
        }

        if (track.sie > 0 && (track.swr === null || track.sie > track.swr)) {
          const hasPriorSwr = track.swr > 0;
          const extraSie = hasPriorSwr ? track.sie - track.swr : track.sie;
          const sieLabel = hasPriorSwr
            ? `On error · +${formatShortDuration(extraSie)} (${formatShortDuration(track.sie)} from stale)`
            : `On error · +${formatShortDuration(track.sie)}`;
          segs.push({
            kind: 'error',
            label: sieLabel,
            tick: tickAt(cursor),
            weight: Math.max(1.1, logWeight(extraSie) * 0.85),
            index: sieTok ? sieTok.index : null,
          });
          cursor += extraSie;
        }

        const mustReval = isMustReval || Boolean(track.strictReval) || (track.isShared && isProxyReval);
        const revalTok = map.get('must-revalidate') || (track.isShared ? map.get('proxy-revalidate') : null);
        segs.push({
          kind: 'revalidate',
          label: mustReval ? 'Must revalidate' : 'Revalidate',
          tick: tickAt(cursor),
          weight: 1.35,
          index: revalTok ? revalTok.index : null,
        });
      }

      const totalWeight = segs.reduce((sum, s) => sum + s.weight, 0) || 1;
      let offsetWeight = 0;
      const segments = segs.map((seg, i) => {
        const startPct = (offsetWeight / totalWeight) * 100;
        const widthPct = i === segs.length - 1
          ? Math.max(0, 100 - startPct)
          : (seg.weight / totalWeight) * 100;
        offsetWeight += seg.weight;
        return { ...seg, startPct, widthPct };
      });

      return { scope: track.scope, segments };
    });
  }

  /**
   * Real-world HTTP Archive fun facts (mobile root-page responses with Cache-Control).
   */
  function getArchiveFact(tokens) {
    if (tokens.length === 0) return null;

    const map = new Map();
    const allNames = new Set();
    for (const t of tokens) {
      allNames.add(t.name);
      if (t.diagnostic !== 'error' && !map.has(t.name)) map.set(t.name, t);
    }
    const has = (k) => map.has(k);
    const secs = (k) => {
      const t = map.get(k);
      return t && typeof t.secs === 'number' && !Number.isNaN(t.secs) ? t.secs : null;
    };

    // Normalized sorted key for exact header-combination matches
    const normalizedSet = [...new Set(tokens.map((t) => (t.value !== null ? `${t.name}=${t.value}` : t.name)))].sort().join(',');

    if (normalizedSet === 'immutable,max-age=31536000,public') {
      const isTop = REAL_WORLD_BANK[0] && canonicalHeaderKey(REAL_WORLD_BANK[0]) === 'immutable, max-age=31536000, public';
      const pct = ARCHIVE_STATS.exact['immutable,max-age=31536000,public'];
      return isTop
        ? `The #1 most common Cache-Control header, seen on ${pct}% of mobile root-page responses with Cache-Control.`
        : `One of the most common Cache-Control headers, seen on ${pct}% of mobile root-page responses with Cache-Control.`;
    }
    if (normalizedSet === 'must-revalidate,no-cache,no-store') {
      return `Seen on ${ARCHIVE_STATS.exact['must-revalidate,no-cache,no-store']}% of mobile root-page responses with Cache-Control (counting spacing, casing, and order variants), mostly from legacy server defaults.`;
    }
    if (normalizedSet === 'must-revalidate,no-cache') {
      return `Seen on ${ARCHIVE_STATS.exact['must-revalidate,no-cache']}% of mobile root-page responses with Cache-Control.`;
    }
    if (normalizedSet === 'no-cache') {
      return `${ARCHIVE_STATS.directives['no-cache']}% of mobile root-page responses with Cache-Control include no-cache, and ${ARCHIVE_STATS.exact['no-cache']}% send it on its own.`;
    }
    if (normalizedSet === 'no-store') {
      return `${ARCHIVE_STATS.directives['no-store']}% of mobile root-page responses with Cache-Control include no-store, though only ${ARCHIVE_STATS.exact['no-store']}% send it cleanly by itself.`;
    }

    // Notable legacy / TTL / directive easter eggs
    if (allNames.has('post-check') || allNames.has('pre-check')) {
      return `Still sent on ${ARCHIVE_STATS.directives['post-check']}% of mobile root-page responses with Cache-Control 25+ years after IE5, mostly from PHP\u2019s default session limiter.`;
    }
    const maxAge = secs('max-age');
    if (maxAge === 31557600) {
      return `31,557,600 seconds is 1 Julian year (365.25 days), used on ${ARCHIVE_STATS.maxAge[31557600]}% of mobile root-page responses with Cache-Control.`;
    }
    if (maxAge === 315360000) {
      return `10 years: a classic \u201ccache forever\u201d TTL sent on ${ARCHIVE_STATS.maxAge[315360000]}% of mobile root-page responses with Cache-Control.`;
    }
    if (has('stale-while-revalidate')) {
      return `stale-while-revalidate appears on ${ARCHIVE_STATS.directives['stale-while-revalidate']}% of mobile root-page responses with Cache-Control.`;
    }
    if (has('stale-if-error')) {
      return `stale-if-error appears on ${ARCHIVE_STATS.directives['stale-if-error']}% of mobile root-page responses with Cache-Control.`;
    }
    if (maxAge === 31536000) {
      return `A 1-year max-age is the web\u2019s favorite long-term TTL, used on ${ARCHIVE_STATS.maxAge[31536000]}% of mobile root-page responses with Cache-Control.`;
    }
    if (has('immutable')) {
      return `immutable appears on ${ARCHIVE_STATS.directives.immutable}% of mobile root-page responses with Cache-Control.`;
    }
    if (has('s-maxage')) {
      return `s-maxage appears on ${ARCHIVE_STATS.directives['s-maxage']}% of mobile root-page responses with Cache-Control.`;
    }
    if (maxAge === 2592000) {
      return `A 30-day max-age appears on ${ARCHIVE_STATS.maxAge[2592000]}% of mobile root-page responses with Cache-Control.`;
    }
    if (maxAge === 86400) {
      return `A 1-day max-age appears on ${ARCHIVE_STATS.maxAge[86400]}% of mobile root-page responses with Cache-Control.`;
    }
    if (maxAge === 604800) {
      return `A 7-day max-age appears on ${ARCHIVE_STATS.maxAge[604800]}% of mobile root-page responses with Cache-Control.`;
    }
    if (maxAge === 3600) {
      return `A 1-hour max-age appears on ${ARCHIVE_STATS.maxAge[3600]}% of mobile root-page responses with Cache-Control.`;
    }
    if (maxAge === 0) {
      return `max-age=0 appears on ${ARCHIVE_STATS.maxAge[0]}% of mobile root-page responses with Cache-Control.`;
    }

    return null;
  }

  // Standard 6-sided die pip coordinates inside the 16x16 SVG icon
  const DICE_PIPS = Object.freeze({
    1: [[8, 8]],
    2: [[5.5, 5.5], [10.5, 10.5]],
    3: [[5.5, 5.5], [8, 8], [10.5, 10.5]],
    4: [[5.5, 5.5], [10.5, 5.5], [5.5, 10.5], [10.5, 10.5]],
    5: [[5.5, 5.5], [10.5, 5.5], [8, 8], [5.5, 10.5], [10.5, 10.5]],
    6: [[5.5, 5.2], [10.5, 5.2], [5.5, 8], [10.5, 8], [5.5, 10.8], [10.5, 10.8]],
  });

  function nextDieFace(currentFace, random = Math.random) {
    const faces = [1, 2, 3, 4, 5, 6].filter((face) => face !== currentFace);
    const index = Math.min(faces.length - 1, Math.floor(random() * faces.length));
    return faces[index];
  }

  function canonicalHeaderKey(header) {
    return String(header || '')
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean)
      .sort()
      .join(', ');
  }

  function createRandomHeaderPicker(bank = REAL_WORLD_BANK, random = Math.random) {
    let bag = [];

    function refill(excludeKey) {
      bag = bank.filter((item) => canonicalHeaderKey(item) !== excludeKey);
      if (bag.length === 0) {
        bag = [...bank];
      }
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }

    return function nextRandomHeader(current = '') {
      const currentKey = canonicalHeaderKey(current);
      if (bag.length > 0 && currentKey) {
        bag = bag.filter((item) => canonicalHeaderKey(item) !== currentKey);
      }
      if (bag.length === 0) {
        refill(currentKey);
      }
      return bag.pop();
    };
  }

  const exportedApi = {
    DEFAULT_HEADER,
    ARCHIVE_STATS,
    REAL_WORLD_BANK,
    DICE_PIPS,
    KNOWN_DIRECTIVES,
    DIRECTIVE_NAME_RE,
    MAX_DELTA_SECONDS,
    nextDieFace,
    canonicalHeaderKey,
    createRandomHeaderPicker,
    formatDuration,
    formatShortDuration,
    formatSecondsNote,
    parseDeltaSeconds,
    findClosestDirective,
    explainDirective,
    parseHeader,
    synthesize,
    getUseCase,
    markDiagnostics,
    getInlineDirectiveRole,
    buildTimelineTracks,
    getArchiveFact,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportedApi;
  }

  if (typeof window !== 'undefined') {
    window.__CACHE_CONTROL__ = exportedApi;
  }
})();

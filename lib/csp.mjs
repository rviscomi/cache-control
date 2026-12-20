/**
 * Content-Security-Policy (CSP) and Content-Security-Policy-Report-Only
 * parser, directive/source analyzer, diagnostics, and plain-English synthesizer.
 *
 * @module lib/csp
 */

import { CITATIONS } from './citations.mjs';

export const CSP_ROLES = Object.freeze([
  { role: 'scope', label: 'Fallback & Resources', examples: ['default-src', 'img-src', 'font-src', 'connect-src'] },
  { role: 'revalidate', label: 'Script & Object Control', examples: ['script-src', "'nonce-…'", "'strict-dynamic'", "object-src 'none'"] },
  { role: 'freshness', label: 'Document & Framing', examples: ['frame-ancestors', 'base-uri', 'form-action', 'upgrade-insecure-requests'] },
  { role: 'stale', label: 'Reporting', examples: ['report-to', 'report-uri', 'Report-Only'] },
  { role: 'restrict', label: 'Permissive / Risky', examples: ['*', "'unsafe-inline'", "'unsafe-eval'", 'data:'] },
]);

export const CSP_BANK = Object.freeze([
  "default-src 'self'; script-src 'self' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'",
  "script-src 'nonce-r4nd0m' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; report-to main-endpoint",
  "script-src 'sha256-B2yPHKaXnvFWtRChIbabYmUBFZdVfKKXHbWtWidDVF8=' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'",
  "script-src 'nonce-r4nd0m' 'strict-dynamic' https: 'unsafe-inline' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; report-to main-endpoint",
  "default-src 'self'; script-src 'nonce-r4nd0m' 'strict-dynamic' 'report-sample'; object-src 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types sanitize-html dompurify",
  "default-src 'self'; script-src 'self' https://cdn.example.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  "default-src 'self'; script-src 'self'; trusted-types *; frame-ancestors 'none'",
  "default-src 'self' https:; img-src 'self' data: https:; upgrade-insecure-requests",
  "default-src *; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'",
  "default-src 'none'; script-src 'self' 'report-sample'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  "default-src 'self'; frame-ancestors 'self' https://partner.example; report-to csp-endpoint",
  "default-src 'self'; script-src 'self' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; report-uri /csp-report; report-to main-endpoint",
]);

const SCRIPT_DIRECTIVES = new Set(['script-src', 'script-src-elem', 'script-src-attr']);
const STYLE_DIRECTIVES = new Set(['style-src', 'style-src-elem', 'style-src-attr']);
const VALUELESS_DIRECTIVES = new Set(['upgrade-insecure-requests', 'block-all-mixed-content']);
const HIGH_RISK_FETCH_DIRECTIVES = new Set(['default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'object-src', 'base-uri']);

const KNOWN_KEYWORDS = new Set([
  "'self'",
  "'none'",
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'wasm-unsafe-eval'",
  "'unsafe-hashes'",
  "'strict-dynamic'",
  "'report-sample'",
  "'unsafe-allow-redirects'",
]);

const UNQUOTED_KEYWORDS = new Set([
  'self',
  'none',
  'unsafe-inline',
  'unsafe-eval',
  'wasm-unsafe-eval',
  'unsafe-hashes',
  'strict-dynamic',
  'report-sample',
]);

const DIRECTIVE_INFO = Object.freeze({
  'default-src': { label: 'Fallback', desc: 'Default for unspecified fetch directives (scripts, styles, images, fonts, etc.).', defaultRole: 'scope' },
  'script-src': { label: 'Scripts', desc: 'Controls which JavaScript files, inline scripts, and eval() calls can run.', defaultRole: 'revalidate' },
  'script-src-elem': { label: 'Script elements', desc: 'Controls <script> tags and their external sources (overrides script-src).', defaultRole: 'revalidate' },
  'script-src-attr': { label: 'Script attributes', desc: 'Controls inline event handlers like onclick="" (overrides script-src).', defaultRole: 'revalidate' },
  'style-src': { label: 'Styles', desc: 'Controls stylesheets, <style> tags, and inline style="" attributes.', defaultRole: 'scope' },
  'style-src-elem': { label: 'Style elements', desc: 'Controls <style> tags and <link rel="stylesheet"> sources.', defaultRole: 'scope' },
  'style-src-attr': { label: 'Style attributes', desc: 'Controls inline style="" attributes on elements.', defaultRole: 'scope' },
  'img-src': { label: 'Images', desc: 'Controls allowed origins for images and favicons.', defaultRole: 'scope' },
  'font-src': { label: 'Fonts', desc: 'Controls allowed origins for @font-face web fonts.', defaultRole: 'scope' },
  'connect-src': { label: 'Connections', desc: 'Controls URLs for fetch(), XHR, WebSockets, and sendBeacon().', defaultRole: 'scope' },
  'media-src': { label: 'Media', desc: 'Controls allowed origins for <audio>, <video>, and <track> elements.', defaultRole: 'scope' },
  'object-src': { label: 'Plugins', desc: 'Controls legacy plugins such as <object>, <embed>, and <applet>.', defaultRole: 'revalidate' },
  'frame-src': { label: 'Frames', desc: 'Controls allowed URLs for nested <iframe> and <frame> elements.', defaultRole: 'scope' },
  'child-src': { label: 'Child contexts', desc: 'Fallback for web workers and nested <iframe> contexts.', defaultRole: 'scope' },
  'worker-src': { label: 'Workers', desc: 'Controls allowed scripts for Worker, SharedWorker, and ServiceWorker.', defaultRole: 'revalidate' },
  'manifest-src': { label: 'Manifest', desc: 'Controls allowed URLs for the web app manifest.', defaultRole: 'scope' },
  'prefetch-src': { label: 'Prefetch', desc: 'Deprecated directive for controlling resource prefetching.', defaultRole: 'scope', deprecated: true },
  'fenced-frame-src': { label: 'Fenced frames', desc: 'Controls allowed URLs for <fencedframe> elements.', defaultRole: 'scope' },
  'base-uri': { label: 'Base URL', desc: 'Restricts URLs allowed in a document <base> element.', defaultRole: 'freshness' },
  'form-action': { label: 'Form targets', desc: 'Restricts URLs that HTML forms can submit to.', defaultRole: 'freshness' },
  'frame-ancestors': { label: 'Framing', desc: 'Controls which sites can embed this page in an iframe (clickjacking defense).', defaultRole: 'freshness' },
  'navigate-to': { label: 'Navigation', desc: 'Experimental directive restricting where the document can navigate.', defaultRole: 'freshness' },
  sandbox: { label: 'Sandbox', desc: 'Applies iframe-style sandbox restrictions to the document itself.', defaultRole: 'freshness' },
  'report-to': { label: 'Reporting', desc: 'Sends violation reports to a Reporting API endpoint group.', defaultRole: 'stale' },
  'report-uri': { label: 'Report URI', desc: 'Sends violation reports to a URL (deprecated in favor of report-to).', defaultRole: 'stale', deprecated: true },
  'upgrade-insecure-requests': { label: 'Upgrade HTTPS', desc: 'Rewrites insecure http:// subresource requests to https:// before loading.', defaultRole: 'freshness' },
  'block-all-mixed-content': { label: 'Mixed content', desc: 'Deprecated; modern browsers already block or upgrade mixed content.', defaultRole: 'stale', deprecated: true },
  'require-trusted-types-for': { label: 'Trusted Types', desc: 'Enforces Trusted Types on DOM XSS sinks to prevent injection.', defaultRole: 'revalidate' },
  'trusted-types': { label: 'Trusted Types policy', desc: 'Restricts which Trusted Types policy names can be created.', defaultRole: 'revalidate' },
  webrtc: { label: 'WebRTC', desc: 'Experimental directive controlling WebRTC connections.', defaultRole: 'scope' },
});

export const CSP_DIRECTIVE_ROLES = Object.freeze(
  Object.fromEntries(Object.entries(DIRECTIVE_INFO).map(([directive, info]) => [directive, info.defaultRole]))
);

const NONCE_RE = /^'nonce-[^']+'$/i;
const HASH_RE = /^'sha(256|384|512)-[^']+'$/i;
const EMPTY_NONCE_OR_HASH_RE = /^'(?:nonce|sha(?:256|384|512))-'$/i;
const UNQUOTED_NONCE_OR_HASH_RE = /^(?:nonce|sha(?:256|384|512))-\S*$/i;
const DOUBLE_QUOTED_RE = /^"[^"]*"$/;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:$/i;

function formatList(items) {
  if (items.length <= 1) return items[0] || '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function summarizeSourceList(sources) {
  const lower = sources.map((s) => s.toLowerCase());
  const hasSelf = lower.includes("'self'");
  const hasNone = lower.includes("'none'");
  const hasStar = sources.includes('*');
  const hasUnsafeInline = lower.includes("'unsafe-inline'");
  const hasUnsafeEval = lower.includes("'unsafe-eval'");
  const hasWasmUnsafeEval = lower.includes("'wasm-unsafe-eval'");
  const hasUnsafeHashes = lower.includes("'unsafe-hashes'");
  const hasStrictDynamic = lower.includes("'strict-dynamic'");
  const hasReportSample = lower.includes("'report-sample'");
  const nonces = sources.filter((s) => NONCE_RE.test(s));
  const hashes = sources.filter((s) => HASH_RE.test(s));
  const schemes = sources.filter((s) => SCHEME_RE.test(s));

  const unquotedKeywords = [];
  const doubleQuotedKeywords = [];
  const malformedQuoted = [];
  const unknownKeywords = [];
  const hosts = [];

  for (const s of sources) {
    const ls = s.toLowerCase();
    if (s === '*' || SCHEME_RE.test(s)) continue;
    if (s.startsWith("'")) {
      if (KNOWN_KEYWORDS.has(ls) || NONCE_RE.test(s) || HASH_RE.test(s)) continue;
      if (EMPTY_NONCE_OR_HASH_RE.test(s) || !s.endsWith("'")) {
        malformedQuoted.push(s);
      } else {
        unknownKeywords.push(s);
      }
      continue;
    }
    if (DOUBLE_QUOTED_RE.test(s)) {
      doubleQuotedKeywords.push(s);
      continue;
    }
    if (UNQUOTED_KEYWORDS.has(ls) || UNQUOTED_NONCE_OR_HASH_RE.test(s)) {
      unquotedKeywords.push(s);
      continue;
    }
    hosts.push(s);
  }

  const strictDynamicActive = hasStrictDynamic && (nonces.length > 0 || hashes.length > 0);
  const inlineNeutralized = hasUnsafeInline && (nonces.length > 0 || hashes.length > 0 || hasStrictDynamic);
  const hasRiskyScheme = schemes.some((s) => {
    const ls = s.toLowerCase();
    return ls === 'data:' || ls === 'http:' || ls === 'blob:' || ls === 'filesystem:';
  });

  return {
    hasSelf,
    hasNone,
    hasStar,
    hasUnsafeInline,
    hasUnsafeEval,
    hasWasmUnsafeEval,
    hasUnsafeHashes,
    hasStrictDynamic,
    strictDynamicActive,
    hasReportSample,
    nonces,
    hashes,
    schemes,
    hosts,
    unquotedKeywords,
    doubleQuotedKeywords,
    malformedQuoted,
    unknownKeywords,
    inlineNeutralized,
    hasRiskyScheme,
  };
}

function describeSourcePhrase(sources, info) {
  if (sources.length === 0) return 'no sources';
  if (info.hasNone && sources.length === 1) return 'blocked';
  if (info.hasStar) return 'any origin (*)';

  const parts = [];
  if (info.hasSelf) parts.push('same origin');
  if (info.nonces.length > 0) parts.push(info.nonces.length === 1 ? 'nonce' : `${info.nonces.length} nonces`);
  if (info.hashes.length > 0) parts.push(info.hashes.length === 1 ? 'hash' : `${info.hashes.length} hashes`);
  if (info.hasStrictDynamic) parts.push('strict-dynamic');
  if (info.schemes.length > 0) parts.push(info.schemes.join(', '));
  if (info.hosts.length > 0) {
    if (info.hosts.length === 1) parts.push(info.hosts[0]);
    else parts.push(`${info.hosts.length} hosts`);
  }
  if (info.hasUnsafeInline && !info.inlineNeutralized) parts.push('inline');
  if (info.hasUnsafeEval) parts.push('eval()');
  if (info.hasWasmUnsafeEval) parts.push('WebAssembly eval');
  if (info.hasNone && sources.length > 1) parts.push("'none' (redundant)");

  return parts.length > 0 ? parts.join(' + ') : sources.join(' ');
}

function formatHostList(hosts) {
  if (hosts.length <= 2) return hosts.join(', ');
  return `${hosts.slice(0, 2).join(', ')} and ${hosts.length - 2} more`;
}

function buildDirectiveToken(raw, index, seenDirectives, policyIndex, { reportOnly = false } = {}) {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  const dir = parts[0].toLowerCase();
  const sources = parts.slice(1);
  const spec = DIRECTIVE_INFO[dir];
  const isDuplicate = seenDirectives.has(dir);
  seenDirectives.add(dir);

  const src = summarizeSourceList(sources);
  const isScript = SCRIPT_DIRECTIVES.has(dir);
  const isStyle = STYLE_DIRECTIVES.has(dir);
  const isHighRisk = HIGH_RISK_FETCH_DIRECTIVES.has(dir);
  const isSourceListDirective = Boolean(
    spec &&
    !VALUELESS_DIRECTIVES.has(dir) &&
    dir !== 'sandbox' &&
    dir !== 'report-uri' &&
    dir !== 'report-to' &&
    dir !== 'require-trusted-types-for' &&
    dir !== 'trusted-types' &&
    dir !== 'webrtc'
  );

  let role = spec ? spec.defaultRole : 'unknown';
  let warn = false;
  let invalid = false;
  let title = '';
  let detail = '';

  if (isDuplicate) {
    role = 'unknown';
    warn = true;
    title = `${spec ? spec.label : dir}: duplicate (ignored)`;
    detail = `Browsers only enforce the first ${dir} directive in a policy and ignore duplicates.`;
  } else if (!spec) {
    role = 'unknown';
    warn = true;
    title = `Unknown directive (${dir})`;
    detail = sources.length > 0
      ? `Unrecognized CSP directive with value: ${sources.join(' ')}.`
      : 'Unrecognized CSP directive; browsers ignore directives they do not support.';
  } else if (isSourceListDirective && (src.unquotedKeywords.length > 0 || src.doubleQuotedKeywords.length > 0 || src.malformedQuoted.length > 0)) {
    role = 'restrict';
    invalid = true;
    if (src.unquotedKeywords.length > 0) {
      const sample = src.unquotedKeywords[0];
      title = `${spec.label}: missing single quotes`;
      detail = `Unquoted ${formatList(src.unquotedKeywords)} is treated as a hostname, not a keyword. Wrap in single quotes (e.g., '${sample}').`;
    } else if (src.doubleQuotedKeywords.length > 0) {
      const sample = src.doubleQuotedKeywords[0].slice(1, -1);
      title = `${spec.label}: use single quotes`;
      detail = `CSP keywords must use single quotes, not double quotes (use '${sample}' instead of ${src.doubleQuotedKeywords[0]}).`;
    } else {
      title = `${spec.label}: malformed keyword`;
      detail = `Invalid source keyword syntax (${src.malformedQuoted.join(', ')}). Check single quotes and nonce/hash values.`;
    }
  } else if (dir === 'upgrade-insecure-requests') {
    role = 'freshness';
    if (reportOnly) {
      warn = true;
      title = 'Upgrade HTTPS (ignored in Report-Only)';
      detail = 'Browsers ignore upgrade-insecure-requests in Content-Security-Policy-Report-Only headers.';
    } else {
      title = 'Upgrade HTTP to HTTPS';
      detail = spec.desc;
    }
    if (sources.length > 0) {
      warn = true;
      detail += ' Takes no source values; extra tokens are ignored.';
    }
  } else if (dir === 'block-all-mixed-content') {
    role = 'stale';
    warn = true;
    title = 'Block mixed content (deprecated)';
    detail = spec.desc;
  } else if (dir === 'sandbox') {
    const lowerSand = sources.map((s) => s.toLowerCase());
    const hasScriptsAndOrigin = lowerSand.includes('allow-scripts') && lowerSand.includes('allow-same-origin');
    role = hasScriptsAndOrigin ? 'restrict' : 'freshness';
    if (reportOnly) {
      warn = true;
      title = 'Sandbox (ignored in Report-Only)';
      detail = hasScriptsAndOrigin
        ? 'Browsers ignore sandbox in Content-Security-Policy-Report-Only headers. Note: combining allow-scripts and allow-same-origin lets scripts remove sandbox restrictions when enforced.'
        : 'Browsers ignore sandbox in Content-Security-Policy-Report-Only headers.';
    } else {
      warn = hasScriptsAndOrigin;
      if (hasScriptsAndOrigin) {
        title = 'Sandbox: weak (scripts + same-origin)';
        detail = 'Combining allow-scripts and allow-same-origin lets scripts inside the document remove its own sandbox restrictions.';
      } else {
        title = sources.length > 0 ? `Sandbox: ${sources.join(', ')}` : 'Sandbox: maximum restrictions';
        detail = sources.length > 0
          ? `Sandboxes the document while selectively allowing: ${sources.join(', ')}.`
          : 'Blocks scripts, forms, popups, and same-origin access for the document.';
      }
    }
  } else if (dir === 'report-uri') {
    role = 'stale';
    warn = true;
    title = 'Report URI (deprecated)';
    detail = sources.length > 0
      ? `Logs CSP violations to ${sources.join(', ')}. Prefer report-to with a Reporting-Endpoints header.`
      : 'Missing report endpoint URL. Prefer report-to for modern browsers.';
    if (sources.length === 0) invalid = true;
  } else if (dir === 'report-to') {
    role = 'stale';
    title = sources.length > 0 ? `Report group: ${sources.join(', ')}` : 'Report group (missing name)';
    detail = sources.length > 0
      ? 'Sends JSON violation reports to this Reporting-Endpoints group.'
      : 'Specify the endpoint group name defined in Reporting-Endpoints.';
    if (sources.length === 0) invalid = true;
  } else if (dir === 'require-trusted-types-for') {
    const isExactScript = sources.length === 1 && sources[0].toLowerCase() === "'script'";
    role = isExactScript ? 'revalidate' : 'unknown';
    warn = !isExactScript;
    invalid = sources.length === 0;
    title = isExactScript ? 'Requires Trusted Types' : 'Trusted Types (invalid value)';
    detail = isExactScript
      ? spec.desc
      : "Expected only 'script' as the value (e.g., require-trusted-types-for 'script').";
  } else if (dir === 'trusted-types') {
    const lowerTt = sources.map((s) => s.toLowerCase());
    const hasWildcard = sources.includes('*');
    const isNoneOnly = sources.length === 0 || (sources.length === 1 && lowerTt[0] === "'none'");
    if (hasWildcard) {
      role = 'restrict';
      warn = true;
      title = 'Trusted Types: any policy (*)';
      detail = 'Allows any Trusted Types policy name to be created, weakening policy allowlisting. List explicit policy names instead.';
    } else if (isNoneOnly) {
      role = 'revalidate';
      title = 'Trusted Types: no policies allowed';
      detail = 'Blocks creating any Trusted Types policies on this document.';
    } else {
      role = 'revalidate';
      title = `Trusted Types: ${sources.join(', ')}`;
      detail = `${spec.desc}${lowerTt.includes('default') ? ' Includes a default fallback policy for incremental sink migration.' : ''}`;
    }
  } else if (sources.length === 0 && !VALUELESS_DIRECTIVES.has(dir)) {
    role = 'restrict';
    warn = true;
    title = reportOnly ? `${spec.label}: empty (reports all)` : `${spec.label}: empty (blocks all)`;
    detail = reportOnly
      ? `No sources listed, which behaves like 'none' for ${dir} (logs violations without blocking in Report-Only). Use 'none' explicitly for clarity.`
      : `No sources listed, which behaves like 'none' for ${dir}. Use 'none' explicitly for clarity.`;
  } else if (src.hasNone && sources.length === 1) {
    role = isScript || dir === 'object-src' ? 'revalidate' : spec.defaultRole;
    if (dir === 'default-src') {
      title = reportOnly ? 'Fallback: reports all by default' : 'Fallback: blocked by default';
      detail = reportOnly
        ? 'Unspecified fetch directives trigger violation reports unless explicitly allowed below (does not block in Report-Only).'
        : 'Unspecified fetch directives are blocked unless explicitly allowed below.';
    } else if (dir === 'object-src') {
      title = reportOnly ? 'Plugins: reports all' : 'Plugins: blocked';
      detail = reportOnly
        ? 'Reports violations for Flash, Java, and other legacy <object>/<embed> plugins (does not block in Report-Only).'
        : 'Disables Flash, Java, and other legacy <object>/<embed> plugins.';
    } else if (dir === 'frame-ancestors') {
      title = reportOnly ? 'Framing: reports any embed' : 'Framing: blocked';
      detail = reportOnly
        ? 'Reports violations when any site embeds this page in an iframe (does not block in Report-Only).'
        : 'Prevents any site from embedding this page in an iframe (clickjacking defense).';
    } else if (dir === 'base-uri') {
      title = reportOnly ? 'Base URL: reports all' : 'Base URL: blocked';
      detail = reportOnly
        ? 'Reports violations for <base> tags (does not block in Report-Only).'
        : 'Prevents <base> tag injection from redirecting relative script or form URLs.';
    } else if (isScript) {
      title = reportOnly ? `${spec.label}: reports all` : `${spec.label}: blocked`;
      detail = reportOnly
        ? 'Reports violations for all JavaScript execution for this directive (does not block in Report-Only).'
        : 'Blocks all JavaScript execution for this directive.';
    } else {
      title = reportOnly ? `${spec.label}: reports all` : `${spec.label}: blocked`;
      detail = reportOnly
        ? `${spec.desc} Nothing is permitted for ${dir} (logs violations without blocking in Report-Only).`
        : `${spec.desc} Nothing is permitted for ${dir}.`;
    }
  } else if (isScript) {
    const activeUnsafeInline = src.hasUnsafeInline && !src.inlineNeutralized;
    const strictDynamicWithoutAnchor = src.hasStrictDynamic && src.nonces.length === 0 && src.hashes.length === 0;
    const issues = [];
    if (activeUnsafeInline) issues.push("inline <script>/event handlers ('unsafe-inline')");
    if (src.hasUnsafeEval) issues.push("eval() / new Function() ('unsafe-eval')");
    if (!src.strictDynamicActive) {
      if (src.hasStar) issues.push('any HTTP/HTTPS origin (*)');
      if (src.schemes.some((s) => s.toLowerCase() === 'data:')) issues.push('data: URIs');
      if (src.schemes.some((s) => s.toLowerCase() === 'http:')) issues.push('insecure http: scripts');
      if (src.schemes.some((s) => s.toLowerCase() === 'https:')) issues.push('any https: origin');
      if (src.schemes.some((s) => ['blob:', 'filesystem:'].includes(s.toLowerCase()))) issues.push('blob:/filesystem: URIs');
    }

    if (strictDynamicWithoutAnchor) {
      role = 'restrict';
      invalid = true;
      title = `${spec.label}: strict-dynamic missing nonce/hash`;
      detail = reportOnly
        ? "'strict-dynamic' requires a nonce or hash; without one, browsers report violations for scripts (and would block them when enforced)."
        : "'strict-dynamic' requires a nonce or hash; without one, browsers block scripts.";
    } else if (issues.length > 0) {
      role = 'restrict';
      warn = true;
      if (activeUnsafeInline && src.hasUnsafeEval) {
        title = `${spec.label}: inline & eval allowed`;
      } else if (activeUnsafeInline) {
        title = `${spec.label}: inline scripts allowed`;
      } else if (src.hasUnsafeEval) {
        title = `${spec.label}: eval() allowed`;
      } else if (src.hasStar) {
        title = `${spec.label}: any origin (*)`;
      } else {
        title = `${spec.label}: risky script source`;
      }
      const allowedParts = [];
      if (src.hasSelf && !src.strictDynamicActive) allowedParts.push('same-origin scripts');
      if (src.nonces.length > 0) allowedParts.push(src.nonces.length === 1 ? 'nonced scripts' : `${src.nonces.length} nonces`);
      if (src.hashes.length > 0) allowedParts.push(src.hashes.length === 1 ? 'hashed scripts' : `${src.hashes.length} hashes`);
      if (src.hosts.length > 0 && !src.strictDynamicActive) allowedParts.push(formatHostList(src.hosts));
      const allowedPrefix = allowedParts.length > 0 ? `Allows ${formatList(allowedParts)} plus ` : 'Allows ';
      detail = `${allowedPrefix}${formatList(issues)}. Weakens XSS protection.`;
      if (src.inlineNeutralized) {
        detail += " 'unsafe-inline' is ignored by modern browsers because a nonce or hash is present.";
      }
      if (src.hasUnsafeHashes) {
        detail += " Also permits hashed inline handlers ('unsafe-hashes').";
      }
    } else if (src.strictDynamicActive) {
      role = 'revalidate';
      const anchor = src.nonces.length > 0 ? 'nonce' : 'hash';
      title = `${spec.label}: ${anchor} + strict-dynamic`;
      detail = `Trusts only scripts with a matching ${anchor} and scripts they load dynamically.`;
      const ignoredFallbacks = [];
      if (src.inlineNeutralized) ignoredFallbacks.push("'unsafe-inline'");
      if (src.hasSelf) ignoredFallbacks.push("'self'");
      if (src.hasStar) ignoredFallbacks.push('*');
      if (src.schemes.length > 0) ignoredFallbacks.push(...src.schemes);
      if (src.hosts.length > 0) ignoredFallbacks.push('host allowlists');
      if (ignoredFallbacks.length > 0) {
        detail += ` Modern browsers ignore ${formatList(ignoredFallbacks)} as CSP1/2 fallbacks.`;
      }
      if (src.hasReportSample) {
        detail += ' Includes the first 40 characters of violating scripts in reports.';
      }
    } else if (src.nonces.length > 0 || src.hashes.length > 0) {
      role = 'revalidate';
      const anchor = src.nonces.length > 0 ? 'per-response nonce' : 'SHA hash';
      title = `${spec.label}: ${src.nonces.length > 0 ? 'nonce' : 'hash'} allowlist`;
      detail = `Runs scripts matching the ${anchor}${src.hasSelf ? ' or same origin' : ''}${src.hosts.length > 0 ? ` and ${formatHostList(src.hosts)}` : ''}.`;
      if (src.hosts.length > 0) {
        warn = true;
        detail += " Host allowlists without 'strict-dynamic' can be bypassed via open redirects or JSONP on those hosts.";
      }
      if (src.inlineNeutralized) {
        detail += " 'unsafe-inline' is ignored by modern browsers because a nonce/hash is present.";
      }
      if (src.hasReportSample) {
        detail += ' Includes the first 40 characters of violating scripts in reports.';
      }
    } else if (sources.length === 1 && src.hasReportSample) {
      role = 'restrict';
      warn = true;
      title = `${spec.label}: blocks all (report-sample only)`;
      detail = "No script sources are allowed; 'report-sample' only includes the first 40 characters of violating scripts in reports.";
    } else {
      role = src.hosts.length > 0 || src.schemes.length > 0 ? 'scope' : 'revalidate';
      const phrase = describeSourcePhrase(sources, src);
      title = `${spec.label}: ${phrase}`;
      const descParts = [];
      if (src.hasSelf) descParts.push('same-origin scripts');
      if (src.hosts.length > 0) descParts.push(formatHostList(src.hosts));
      if (src.schemes.length > 0) descParts.push(`${src.schemes.join(', ')} sources`);
      if (src.hasWasmUnsafeEval) descParts.push('WebAssembly compilation');
      detail = `Allows ${descParts.join(', ') || sources.join(' ')}. ${reportOnly ? 'Reports violations for inline scripts and eval() without blocking.' : 'Blocks inline scripts and eval().'}`;
      if (src.hosts.length > 0) {
        warn = true;
        detail += " Host allowlists without nonces/hashes and 'strict-dynamic' can be bypassed via open redirects, JSONP, or dependency injection.";
      }
      if (src.hasReportSample) {
        detail += ' Includes the first 40 characters of violating scripts in reports.';
      }
    }
  } else if (isStyle) {
    const activeUnsafeInline = src.hasUnsafeInline && !src.inlineNeutralized;
    if (activeUnsafeInline || src.hasUnsafeEval) {
      role = 'restrict';
      warn = true;
      title = activeUnsafeInline ? `${spec.label}: inline CSS allowed` : `${spec.label}: unsafe-eval present`;
      if (activeUnsafeInline) {
        detail = src.hasSelf
          ? 'Allows same-origin stylesheets, inline <style> tags, and style="" attributes. Lower risk than inline scripts, though still permits CSS injection.'
          : 'Allows inline <style> tags and style="" attributes. Lower risk than inline scripts, though still permits CSS injection.';
      } else {
        detail = "'unsafe-eval' has no practical benefit for styles and weakens the policy.";
      }
    } else if (src.hasStar) {
      role = 'restrict';
      warn = true;
      title = `${spec.label}: any origin (*)`;
      detail = 'Allows stylesheets from any HTTP/HTTPS origin.';
    } else if (src.nonces.length > 0 || src.hashes.length > 0) {
      role = 'scope';
      const anchor = src.nonces.length > 0 ? 'nonce' : 'hash';
      title = `${spec.label}: ${anchor} allowlist`;
      detail = `Allows stylesheets matching the ${anchor}${src.hasSelf ? ' or same origin' : ''}${src.hosts.length > 0 ? ` and ${formatHostList(src.hosts)}` : ''}.`;
      if (src.inlineNeutralized) {
        detail += " 'unsafe-inline' is ignored by modern browsers because a nonce/hash is present.";
      }
    } else {
      role = 'scope';
      const phrase = describeSourcePhrase(sources, src);
      title = `${spec.label}: ${phrase}`;
      detail = `Allows stylesheets from ${phrase === 'same origin' ? 'this origin only' : phrase}. ${reportOnly ? 'Reports violations for inline <style> tags without blocking.' : 'Blocks inline <style> tags.'}`;
    }
  } else if (dir === 'default-src') {
    if (src.hasStar) {
      role = 'restrict';
      warn = true;
      title = 'Fallback: any origin (*)';
      detail = 'Default for unspecified fetch directives (images, fonts, frames, etc.). Wildcard * allows any HTTP/HTTPS source.';
    } else if ((src.hasUnsafeInline && !src.inlineNeutralized) || src.hasUnsafeEval) {
      role = 'restrict';
      warn = true;
      title = 'Fallback: unsafe inline/eval';
      detail = 'Inherits unsafe script/style permissions into any directive that is not explicitly overridden.';
    } else if (src.hasSelf && sources.length === 1) {
      role = 'scope';
      title = 'Fallback: same origin only';
      detail = 'Unspecified fetch directives (images, styles, fonts, etc.) only load from this site.';
    } else if (src.hasSelf && src.schemes.length > 0 && src.schemes.every((s) => s.toLowerCase() === 'https:')) {
      role = 'scope';
      title = 'Fallback: same origin or HTTPS';
      detail = 'Unspecified resources can load from this site or any HTTPS origin.';
    } else {
      const phrase = describeSourcePhrase(sources, src);
      role = src.hasRiskyScheme ? 'restrict' : 'scope';
      warn = src.hasRiskyScheme;
      title = `Fallback: ${phrase}`;
      detail = `Default source policy for unspecified fetch directives: ${sources.join(' ')}.`;
    }
  } else if (dir === 'frame-ancestors') {
    const schemeWildcard = src.schemes.some((s) => s.toLowerCase() === 'https:' || s.toLowerCase() === 'http:');
    if (src.hasStar) {
      role = 'restrict';
      warn = true;
      title = 'Framing: any site (*)';
      detail = 'Allows any website to embed this page in an iframe, leaving it open to clickjacking.';
    } else if (schemeWildcard) {
      role = 'restrict';
      warn = true;
      title = `Framing: any ${src.schemes.join('/')} site`;
      detail = `Scheme-only source (${src.schemes.join(', ')}) lets any matching site embed this page in an iframe.`;
    } else if (src.hasSelf && sources.length === 1) {
      role = 'freshness';
      title = 'Framing: same origin only';
      detail = reportOnly
        ? 'Reports violations when any site other than this origin embeds this page in an iframe (does not block in Report-Only).'
        : 'Allows only this site to embed this page in an iframe.';
    } else {
      role = 'freshness';
      title = `Framing: ${describeSourcePhrase(sources, src)}`;
      detail = reportOnly
        ? `Reports violations when sites outside ${sources.join(', ')} embed this page in an iframe (does not block in Report-Only).`
        : `Allows only ${sources.join(', ')} to embed this page in an iframe.`;
    }
  } else if (dir === 'base-uri') {
    const riskyBaseScheme = src.schemes.some((s) => ['data:', 'http:', 'https:'].includes(s.toLowerCase()));
    if (src.hasStar) {
      role = 'restrict';
      warn = true;
      title = 'Base URL: any origin (*)';
      detail = 'Allows <base> tags to point to any origin, which can hijack relative script URLs.';
    } else if (riskyBaseScheme) {
      role = 'restrict';
      warn = true;
      title = `Base URL: ${src.schemes.join(', ')} (broad)`;
      detail = `Broad scheme source (${src.schemes.join(', ')}) allows <base> tags to hijack relative URLs.`;
    } else if (src.hasSelf && sources.length === 1) {
      role = 'freshness';
      title = 'Base URL: same origin only';
      detail = 'Prevents <base> tags from pointing to external origins.';
    } else {
      role = 'freshness';
      title = `Base URL: ${describeSourcePhrase(sources, src)}`;
      detail = spec.desc;
    }
  } else if (isHighRisk && src.hasStar) {
    role = 'restrict';
    warn = true;
    title = `${spec.label}: any origin (*)`;
    detail = `${spec.desc} Wildcard * leaves this directive effectively unrestricted.`;
  } else {
    const phrase = describeSourcePhrase(sources, src);
    role = spec.defaultRole;
    if (spec.deprecated) warn = true;
    if (src.hasStar) {
      warn = true;
      role = 'restrict';
    }
    title = `${spec.label}: ${phrase}`;
    detail = `${spec.desc}${sources.length > 0 ? ` Allows ${sources.join(' ')}.` : ''}`;
  }

  if (spec && isSourceListDirective && !isDuplicate && !invalid) {
    if (src.unknownKeywords.length > 0) {
      warn = true;
      detail += ` Unrecognized quoted keyword${src.unknownKeywords.length === 1 ? '' : 's'}: ${src.unknownKeywords.join(', ')}.`;
    }
    if (src.hasNone && sources.length > 1) {
      warn = true;
      detail += " Note: 'none' is ignored when combined with other sources.";
    }
  }

  return {
    index,
    raw,
    directive: dir,
    sources,
    policyIndex,
    role,
    title,
    detail,
    warn,
    invalid,
    meta: {
      isDuplicate,
      isDeprecated: Boolean(spec && spec.deprecated),
      isUnknown: !spec,
      policyIndex,
      ...src,
    },
  };
}

/**
 * Parse a CSP header value (including comma-separated multi-policy lists per CSP3 §2.2.1)
 * into syntax segments and rich directive tokens.
 *
 * @param {string} rawInput
 * @param {{ reportOnly?: boolean }} [options]
 * @returns {{ raw: string, segments: Array<any>, tokens: Array<any>, policyCount: number }}
 */
export function parseCspHeader(rawInput, { reportOnly = false } = {}) {
  let raw = String(rawInput || '');
  const headerMatch = raw.match(/^\s*(content-security-policy(?:-report-only)?)\s*:\s*/i);
  const effectiveReportOnly = reportOnly || Boolean(headerMatch && headerMatch[1].toLowerCase() === 'content-security-policy-report-only');
  if (headerMatch) {
    raw = raw.slice(headerMatch[0].length);
  }

  const segments = [];
  const tokens = [];

  if (!raw.trim()) {
    return { raw, segments, tokens, policyCount: 0 };
  }

  let policyIndex = 0;
  let seenDirectives = new Set();
  let cursor = 0;

  while (cursor <= raw.length) {
    let delimIdx = -1;
    let delimChar = '';
    for (let i = cursor; i < raw.length; i += 1) {
      const ch = raw[i];
      if (ch === ';' || ch === ',') {
        delimIdx = i;
        delimChar = ch;
        break;
      }
    }
    const end = delimIdx === -1 ? raw.length : delimIdx;
    const slice = raw.slice(cursor, end);

    const leadLen = (slice.match(/^\s*/) || [''])[0].length;
    const trailLen = (slice.match(/\s*$/) || [''])[0].length;
    const trimmed = slice.trim();

    if (leadLen > 0) segments.push({ type: 'sep', text: slice.slice(0, leadLen) });
    if (trimmed.length > 0) {
      const token = buildDirectiveToken(trimmed, tokens.length, seenDirectives, policyIndex, { reportOnly: effectiveReportOnly });
      tokens.push(token);
      segments.push({ type: 'token', text: trimmed, token });
    }
    if (trailLen > 0 && trimmed.length > 0) {
      segments.push({ type: 'sep', text: slice.slice(slice.length - trailLen) });
    }
    if (delimIdx === -1) break;
    segments.push({ type: 'sep', text: delimChar });
    if (delimChar === ',') {
      policyIndex += 1;
      seenDirectives = new Set();
    }
    cursor = delimIdx + 1;
  }

  // Post-pass: when report-uri is paired with report-to in the same policy, treat report-uri as a cross-browser fallback
  const policiesWithReportTo = new Set(
    tokens.filter((t) => t.directive === 'report-to' && !t.invalid && !t.meta.isDuplicate).map((t) => t.policyIndex)
  );
  for (const t of tokens) {
    if (t.directive === 'report-uri' && !t.invalid && !t.meta.isDuplicate && policiesWithReportTo.has(t.policyIndex)) {
      t.warn = false;
      t.title = 'Report URI (legacy fallback)';
      t.detail = `Fallback reporting URL (${t.sources.join(', ')}) alongside report-to for browsers without Reporting API support.`;
    }
  }

  const distinctPolicies = new Set(tokens.map((t) => t.policyIndex)).size;
  return { raw, segments, tokens, policyCount: distinctPolicies };
}

/**
 * Synthesize a concrete plain-English summary and top actionable recommendation.
 *
 * @param {Array<any>} tokens
 * @param {{ reportOnly?: boolean, policyCount?: number }} [options]
 * @returns {{ summary: string, bestFor: string | null, note: string | null, fact: null }}
 */
export function synthesizeCsp(tokens, { reportOnly = false, policyCount = 1 } = {}) {
  if (!tokens || tokens.length === 0) {
    return {
      summary: 'Empty Content Security Policy (no restrictions applied).',
      bestFor: null,
      note: null,
      fact: null,
    };
  }

  const byDir = new Map();
  for (const t of tokens) {
    if (!byDir.has(t.directive)) byDir.set(t.directive, t);
  }

  const defaultDir = byDir.get('default-src');
  const scriptDir = byDir.get('script-src');
  const scriptElemDir = byDir.get('script-src-elem');
  const scriptAttrDir = byDir.get('script-src-attr');
  const objectDir = byDir.get('object-src');
  const baseDir = byDir.get('base-uri');
  const frameDir = byDir.get('frame-ancestors');
  const reportToDir = byDir.get('report-to');
  const reportUriDir = byDir.get('report-uri');
  const upgradeDir = byDir.get('upgrade-insecure-requests');
  const sandboxDir = byDir.get('sandbox');
  const requireTtDir = byDir.get('require-trusted-types-for');
  const trustedTypesDir = byDir.get('trusted-types');
  const hasTrustedTypesEnforcement = Boolean(
    requireTtDir && requireTtDir.sources.length === 1 && requireTtDir.sources[0].toLowerCase() === "'script'"
  );

  // Effective script element & attribute controls per CSP3 fallback chain
  const effectiveScript = scriptElemDir || scriptDir || defaultDir;
  const effectiveScriptAttr = scriptAttrDir || scriptDir || defaultDir;
  const scriptEvalSource = scriptDir || defaultDir;

  const scriptHasUnsafeInline = Boolean(
    (effectiveScript && effectiveScript.meta.hasUnsafeInline && !effectiveScript.meta.inlineNeutralized) ||
    (effectiveScriptAttr && effectiveScriptAttr.meta.hasUnsafeInline && !effectiveScriptAttr.meta.inlineNeutralized)
  );
  const scriptHasUnsafeEval = Boolean(scriptEvalSource && scriptEvalSource.meta.hasUnsafeEval);
  const scriptHasStrictDynamic = Boolean(
    effectiveScript && effectiveScript.meta.strictDynamicActive
  );
  const scriptHasNonceOrHash = Boolean(
    effectiveScript && (effectiveScript.meta.nonces.length > 0 || effectiveScript.meta.hashes.length > 0)
  );
  const scriptHasHostAllowlist = Boolean(
    effectiveScript && !effectiveScript.meta.strictDynamicActive && effectiveScript.meta.hosts.length > 0
  );
  const scriptHasReportSample = Boolean(
    effectiveScript && effectiveScript.meta.hasReportSample
  );
  const scriptIsNone = Boolean(
    (scriptDir || scriptElemDir) &&
    effectiveScript && effectiveScript.meta.hasNone && effectiveScript.sources.length === 1 &&
    (!effectiveScriptAttr || (effectiveScriptAttr.meta.hasNone && effectiveScriptAttr.sources.length === 1))
  );
  const scriptIsWildcard = Boolean(
    effectiveScript && !effectiveScript.meta.strictDynamicActive && (
      effectiveScript.meta.hasStar ||
      effectiveScript.meta.schemes.some((s) => ['http:', 'https:', 'data:', 'blob:', 'filesystem:'].includes(s.toLowerCase()))
    )
  );
  const scriptIsSelfOnly = Boolean(
    effectiveScript &&
    effectiveScript.meta.hasSelf &&
    !scriptHasUnsafeInline &&
    !scriptHasUnsafeEval &&
    !scriptIsWildcard &&
    !effectiveScript.invalid &&
    effectiveScript.meta.hosts.length === 0 &&
    effectiveScript.meta.schemes.length === 0
  );
  const defaultIsWildcard = Boolean(defaultDir && defaultDir.meta.hasStar);
  const defaultIsNone = Boolean(defaultDir && defaultDir.meta.hasNone && defaultDir.sources.length === 1);
  const defaultHasRiskyScheme = Boolean(defaultDir && defaultDir.meta.hasRiskyScheme);
  const objectIsNone = Boolean(objectDir && objectDir.meta.hasNone && objectDir.sources.length === 1);
  const baseIsRestricted = Boolean(
    baseDir && !baseDir.invalid && (baseDir.meta.hasNone || (baseDir.meta.hasSelf && baseDir.sources.length === 1))
  );
  const frameHasSchemeWildcard = Boolean(
    frameDir && frameDir.meta.schemes.some((s) => s.toLowerCase() === 'https:' || s.toLowerCase() === 'http:')
  );
  const frameIsRestricted = Boolean(
    frameDir && !frameDir.invalid && !frameDir.meta.hasStar && !frameHasSchemeWildcard && frameDir.sources.length > 0
  );
  const hasQuoteError = tokens.some((t) => t.invalid && (t.meta.unquotedKeywords.length > 0 || t.meta.doubleQuotedKeywords.length > 0));

  const prefix = reportOnly ? 'Report-only policy (logs without blocking): ' : '';
  let summary = '';
  let bestFor = null;
  let bestForSource = null;

  if (hasQuoteError) {
    summary = `${prefix}Policy contains invalid keyword quoting; browsers will misinterpret unquoted or double-quoted keywords as hostnames.`;
    bestFor = null;
  } else if (scriptIsNone) {
    const extras = [];
    if (objectIsNone) extras.push('plugins');
    if (frameIsRestricted) extras.push(frameDir.meta.hasNone && frameDir.sources.length === 1 ? 'iframe embedding' : 'unauthorized framing');
    summary = reportOnly
      ? `${prefix}reports violations for all JavaScript execution${extras.length ? ` along with ${formatList(extras)}` : ''}.`
      : `${prefix}Strict policy: blocks all JavaScript execution${extras.length ? ` along with ${formatList(extras)}` : ''}.`;
    bestFor = reportOnly
      ? 'Verifying static pages run cleanly with scripts disabled.'
      : 'Static documents or sandboxes that need zero JavaScript.';
    if (reportOnly) bestForSource = CITATIONS.mwgReportOnly;
  } else if (scriptHasStrictDynamic && !scriptHasUnsafeEval && !scriptHasUnsafeInline) {
    const extras = [];
    if (objectIsNone) extras.push(reportOnly ? 'reports plugin usage' : 'disables plugins');
    if (baseIsRestricted) extras.push(reportOnly ? 'reports external <base> URLs' : 'locks down <base>');
    if (frameIsRestricted) extras.push(reportOnly ? 'reports unauthorized framing' : 'restricts framing');
    summary = `${prefix}Strict nonce/hash policy using 'strict-dynamic'${extras.length ? `; ${formatList(extras)}` : ''}.`;
    bestFor = reportOnly
      ? 'Safely testing strict CSP3 rules in production before enforcing.'
      : 'Modern XSS defense, even when loading third-party scripts.';
    bestForSource = reportOnly ? CITATIONS.mwgReportOnly : CITATIONS.mwgCsp;
  } else if (scriptHasUnsafeInline || scriptHasUnsafeEval || scriptIsWildcard || defaultIsWildcard || defaultHasRiskyScheme) {
    const flaws = [];
    if (scriptHasUnsafeInline) flaws.push('inline scripts');
    if (scriptHasUnsafeEval) flaws.push('eval()');
    if (scriptIsWildcard && !defaultIsWildcard) flaws.push('broad script origins');
    if (defaultIsWildcard) flaws.push('wildcard fallback loading from any origin');
    if (defaultHasRiskyScheme) flaws.push(`broad fallback schemes (${defaultDir.meta.schemes.join(', ')})`);
    summary = reportOnly
      ? `${prefix}permissive policy that would allow ${formatList(flaws)} if enforced.`
      : `${prefix}Permissive policy allowing ${formatList(flaws)}.`;
    bestFor = reportOnly
      ? 'Auditing legacy violations before removing unsafe directives.'
      : 'Baseline rollout only; offers weak XSS protection as written.';
    if (reportOnly) bestForSource = CITATIONS.mwgReportOnly;
  } else if (scriptHasNonceOrHash) {
    summary = reportOnly
      ? `${prefix}nonce/hash-based policy reporting script violations without 'strict-dynamic'.`
      : `${prefix}Nonce/hash-based policy restricting script execution without 'strict-dynamic'.`;
    bestFor = reportOnly
      ? 'Validating script nonces or hashes before enforcing.'
      : 'Mitigating XSS for pages with known inline scripts.';
    if (reportOnly) bestForSource = CITATIONS.mwgReportOnly;
  } else if (scriptIsSelfOnly) {
    const restricted = ['inline scripts'];
    if (objectIsNone) restricted.push('plugins');
    if (frameIsRestricted) restricted.push(frameDir.meta.hasNone && frameDir.sources.length === 1 ? 'iframe embedding' : 'unauthorized framing');
    summary = reportOnly
      ? `${prefix}same-origin policy reporting violations for ${formatList(restricted)}${objectIsNone || frameIsRestricted ? '' : ' and third-party JS hosts'}.`
      : `${prefix}${objectIsNone || frameIsRestricted ? 'Strict same-origin' : 'Same-origin'} policy: blocks ${formatList(restricted)}${objectIsNone || frameIsRestricted ? '' : ' and third-party JS hosts'}.`;
    bestFor = reportOnly
      ? 'Testing same-origin restrictions before enforcing.'
      : 'Mitigating XSS for apps that self-host their scripts.';
    if (reportOnly) bestForSource = CITATIONS.mwgReportOnly;
  } else if (defaultIsNone) {
    summary = reportOnly
      ? `${prefix}default-deny policy reporting violations for anything not explicitly allowlisted.`
      : `${prefix}Default-deny policy: blocks everything not explicitly allowlisted.`;
    bestFor = 'Strict allowlist security with minimal attack surface.';
  } else if (upgradeDir && defaultDir && defaultDir.meta.schemes.some((s) => s.toLowerCase() === 'https:')) {
    summary = reportOnly
      ? `${prefix}HTTPS allowlist policy (upgrade-insecure-requests is ignored in Report-Only headers).`
      : `${prefix}HTTPS allowlist policy that upgrades insecure subresources to HTTPS.`;
    bestFor = reportOnly
      ? 'Auditing HTTPS subresource policies before enforcing.'
      : 'Migrating mixed-content pages to HTTPS.';
  } else if (upgradeDir && !scriptDir && !defaultDir) {
    summary = reportOnly
      ? `${prefix}contains upgrade-insecure-requests, which browsers ignore in Report-Only headers.`
      : `${prefix}Upgrades insecure HTTP subresources to HTTPS without restricting script origins.`;
    bestFor = reportOnly
      ? 'Move upgrade-insecure-requests to an enforced Content-Security-Policy header.'
      : 'Migrating mixed-content pages to HTTPS.';
  } else {
    summary = `${prefix}Allowlist policy with ${tokens.length} directive${tokens.length === 1 ? '' : 's'}.`;
    bestFor = reportOnly
      ? 'Safely testing new CSP rules in production before enforcing.'
      : null;
    if (reportOnly) bestForSource = CITATIONS.mwgReportOnly;
  }

  // Build concise, actionable notes prioritized by impact
  const noteItems = [];
  const addNote = (text, source = null) => noteItems.push({ text, source });
  if (policyCount > 1) {
    addNote(`contains ${policyCount} comma-separated policies (browsers ${reportOnly ? 'evaluate' : 'enforce'} the intersection of all of them)`);
  }
  if (reportOnly && sandboxDir) {
    addNote('sandbox is ignored in Content-Security-Policy-Report-Only headers');
  }
  if (reportOnly && upgradeDir) {
    addNote('upgrade-insecure-requests is ignored in Content-Security-Policy-Report-Only headers');
  }
  if (hasQuoteError) {
    addNote("wrap CSP keywords like 'self', 'none', and 'unsafe-inline' in single quotes");
  }
  const brokenStrictDynamic = tokens.find((t) => SCRIPT_DIRECTIVES.has(t.directive) && t.meta.hasStrictDynamic && t.meta.nonces.length === 0 && t.meta.hashes.length === 0);
  if (brokenStrictDynamic) {
    addNote("add a 'nonce-…' or 'sha256-…' source alongside 'strict-dynamic' so scripts can execute");
  }
  if (scriptHasUnsafeInline || scriptHasUnsafeEval) {
    const unsafe = [];
    if (scriptHasUnsafeInline) unsafe.push("'unsafe-inline'");
    if (scriptHasUnsafeEval) unsafe.push("'unsafe-eval'");
    const targetDir = scriptElemDir?.meta.hasUnsafeInline
      ? 'script-src-elem'
      : scriptAttrDir?.meta.hasUnsafeInline
        ? 'script-src-attr'
        : scriptDir
          ? scriptDir.directive
          : 'default-src';
    addNote(`replace ${unsafe.join(' and ')} in ${targetDir} with nonces or hashes`, CITATIONS.mwgCsp);
  }
  if (defaultIsWildcard) {
    addNote("tighten default-src * (e.g., to 'self' or 'none')");
  }
  if (trustedTypesDir && !hasTrustedTypesEnforcement) {
    addNote("add require-trusted-types-for 'script' so trusted-types enforces DOM sinks", CITATIONS.mwgTrustedTypes);
  }
  if (scriptHasHostAllowlist) {
    addNote("replace script host allowlists with nonces or hashes plus 'strict-dynamic' to prevent JSONP and open-redirect bypasses", CITATIONS.mwgCsp);
  }
  if (!objectDir && !defaultIsNone) {
    addNote("add object-src 'none'", CITATIONS.mwgCsp);
  }
  if (!baseDir && (scriptDir || scriptElemDir)) {
    addNote("add base-uri 'none'", CITATIONS.mwgCsp);
  }
  if (!frameDir) {
    addNote("add frame-ancestors 'none' (or 'self') to prevent clickjacking", CITATIONS.mwgClickjacking);
  }
  if (reportOnly && !reportToDir && !reportUriDir) {
    addNote('add report-to with a Reporting-Endpoints header to receive violation reports', CITATIONS.mwgReportOnly);
  }
  if (reportUriDir && !reportToDir) {
    addNote('migrate deprecated report-uri to report-to');
  }
  if (!hasTrustedTypesEnforcement && !scriptIsNone && (scriptDir || scriptElemDir || defaultDir)) {
    addNote("add require-trusted-types-for 'script' for DOM XSS defense", CITATIONS.mwgTrustedTypes);
  }
  if (!scriptHasReportSample && !scriptIsNone && (scriptDir || scriptElemDir)) {
    addNote("add 'report-sample' to script-src for violation debugging snippets", CITATIONS.mwgReportOnly);
  }

  const visibleNotes = noteItems.slice(0, 3);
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
 * Full CSP plate analysis used by both headers-app.mjs and lib/companions.mjs.
 *
 * @param {string} headerName
 * @param {string} rawValue
 * @returns {{ segments: Array<any>, tokens: Array<any>, synthesis: { summary: string, bestFor: string | null, note: string | null, fact: null } }}
 */
export function analyzeCspHeader(headerName, rawValue) {
  const reportOnly = String(headerName || '').trim().toLowerCase() === 'content-security-policy-report-only';
  const { segments, tokens, policyCount } = parseCspHeader(rawValue, { reportOnly });
  const synthesis = synthesizeCsp(tokens, { reportOnly, policyCount });
  return { segments, tokens, synthesis };
}

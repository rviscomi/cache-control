import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  ORIGIN,
  MAX_HEADER_INPUT_LEN,
  HEADER_DEFAULTS,
  clampInput,
  resolveHeaderName,
  analyzeForMeta,
  buildMetaForHeader,
} from "./meta.mjs";
import { buildOgTree, buildTimelineBar } from "./og-layout.mjs";
import {
  createWorkerHandler,
  INLINE_BOOTSTRAP_HASH,
  DOCUMENT_CSP,
  DOCUMENT_CACHE_CONTROL,
} from "./router.mjs";
import { analyzeHeader } from "../lib/headers.mjs";
import { parseRawHttpHeaders } from "../lib/http-parser.mjs";
import { analyzeResponseInterplay } from "../lib/interplay.mjs";
import {
  looksLikeSecret,
  redactSetCookieHeader,
  redactCookieRequestHeader,
  redactHeaderValue,
  redactHeaderEntries,
} from "../lib/redact.mjs";

describe("worker/meta", () => {
  it("clamps and trims raw header input", () => {
    assert.equal(clampInput(null), "");
    assert.equal(clampInput("  no-store  "), "no-store");
    const long = "a".repeat(MAX_HEADER_INPUT_LEN + 50);
    assert.equal(clampInput(long).length, MAX_HEADER_INPUT_LEN);
  });

  it("builds dynamic social metadata for a shared header", () => {
    const meta = buildMetaForHeader("no-store");
    assert.equal(meta.title, "Cache-Control: no-store");
    assert.equal(
      meta.description,
      "Never stored by any browser, CDN, or proxy; every request fetches fresh from the origin."
    );
    assert.equal(meta.pageUrl, `${ORIGIN}/cache-control?v=no-store`);
    assert.equal(meta.imageUrl, `${ORIGIN}/og.png?v=no-store`);
    assert.match(meta.imageAlt, /Cache-Control: no-store/);
  });

  it("URL-encodes spaces and commas and truncates long titles cleanly", () => {
    const header =
      "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=604800";
    const meta = buildMetaForHeader(header);
    assert.ok(meta.title.length <= "Cache-Control: ".length + 58);
    assert.ok(meta.title.endsWith("\u2026"));
    assert.equal(meta.pageUrl, `${ORIGIN}/cache-control?v=${encodeURIComponent(header)}`);
    assert.equal(meta.imageUrl, `${ORIGIN}/og.png?v=${encodeURIComponent(header)}`);
    assert.ok(meta.description.length <= 180);
    assert.ok(meta.imageAlt.length <= 220);
  });

  it("builds dynamic social metadata for Set-Cookie and redacts high-entropy secrets", () => {
    const meta = buildMetaForHeader(
      "session=9f86d081884c7d659a2feaa0c55ad015; Path=/; Secure; HttpOnly; SameSite=Lax",
      "set-cookie"
    );
    assert.match(meta.title, /^Set-Cookie: session=<redacted>/);
    assert.doesNotMatch(meta.imageUrl, /9f86d081884c7d659a2feaa0c55ad015/);
    assert.match(meta.pageUrl, /^https:\/\/headers\.rviscomi\.dev\/set-cookie\?v=/);
    assert.match(meta.imageUrl, /h=set-cookie&v=/);
  });

  it("resolves short aliases case-insensitively and preserves their own defaults", () => {
    assert.equal(resolveHeaderName("csp"), "content-security-policy");
    assert.equal(resolveHeaderName("CSP"), "content-security-policy");
    assert.equal(resolveHeaderName("hsts"), "strict-transport-security");
    assert.equal(resolveHeaderName("HSTS"), "strict-transport-security");
    assert.equal(resolveHeaderName(""), "cache-control");
    assert.equal(HEADER_DEFAULTS["cookie"], HEADER_DEFAULTS["set-cookie"]);

    const cspMeta = buildMetaForHeader(HEADER_DEFAULTS["content-security-policy"], "CSP");
    assert.match(cspMeta.title, /^Content-Security-Policy:/);
    assert.match(cspMeta.pageUrl, /^https:\/\/headers\.rviscomi\.dev\/csp\?v=/);

    const hstsMeta = buildMetaForHeader(HEADER_DEFAULTS["strict-transport-security"], "hsts");
    assert.match(hstsMeta.title, /^Strict-Transport-Security:/);
    assert.match(hstsMeta.pageUrl, /^https:\/\/headers\.rviscomi\.dev\/hsts\?v=/);
  });

  it("redacts single-header Cookie and all sensitive header names in metadata", () => {
    const cookieMeta = buildMetaForHeader(
      "session=9f86d081884c7d659a2feaa0c55ad015; theme=dark",
      "cookie"
    );
    assert.equal(cookieMeta.title, "Cookie: session=<redacted>; theme=dark");
    assert.doesNotMatch(cookieMeta.pageUrl, /9f86d081884c7d659a2feaa0c55ad015/);
    assert.doesNotMatch(cookieMeta.imageUrl, /9f86d081884c7d659a2feaa0c55ad015/);
    assert.doesNotMatch(cookieMeta.imageAlt, /9f86d081884c7d659a2feaa0c55ad015/);

    const authMeta = buildMetaForHeader(
      "Bearer tok_example_1234567890abcdef",
      "authorization"
    );
    assert.equal(authMeta.title, "Authorization: Bearer <redacted>");
    assert.doesNotMatch(authMeta.pageUrl, /tok_example_/);
    assert.doesNotMatch(authMeta.imageUrl, /tok_example_/);

    const xAuthMeta = buildMetaForHeader("secret_token_9876543210", "x-auth-token");
    assert.equal(xAuthMeta.title, "X-Auth-Token: <redacted>");
    assert.doesNotMatch(xAuthMeta.imageUrl, /secret_token_9876543210/);
  });

  it("handles empty header values without dangling colon or trailing space in title", () => {
    const meta = buildMetaForHeader("", "set-cookie");
    assert.equal(meta.title, "Set-Cookie");
    assert.doesNotMatch(meta.title, /:\s*$/);
    assert.doesNotMatch(meta.imageAlt, /Set-Cookie:\s*\./);
  });

  it("produces token.detail on Set-Cookie tokens for OG bracket mode", () => {
    const analyzed = analyzeForMeta("__Host-sid=1; Path=/; Secure", "set-cookie");
    assert.ok(analyzed.tokens.length >= 1);
    assert.equal(analyzed.tokens[0].body, undefined);
    assert.ok(analyzed.tokens[0].detail);
  });

  it("includes permissions-policy and referrer-policy defaults and guards prototype lookups", () => {
    assert.equal(
      HEADER_DEFAULTS["permissions-policy"],
      "camera=(), microphone=(), geolocation=(self)"
    );
    assert.equal(
      HEADER_DEFAULTS["referrer-policy"],
      "strict-origin-when-cross-origin"
    );

    assert.equal(resolveHeaderName("constructor"), "constructor");
    assert.equal(resolveHeaderName("toString"), "tostring");
    const protoMeta = buildMetaForHeader("", "toString");
    assert.equal(protoMeta.title, "Tostring");
    assert.equal(protoMeta.pageUrl, `${ORIGIN}/?h=tostring&v=`);

    const ppMeta = buildMetaForHeader(HEADER_DEFAULTS["permissions-policy"], "permissions-policy");
    assert.equal(ppMeta.title, "Permissions-Policy: camera=(), microphone=(), geolocation=(self)");
    assert.equal(
      ppMeta.pageUrl,
      `${ORIGIN}/?h=permissions-policy&v=${encodeURIComponent(HEADER_DEFAULTS["permissions-policy"])}`
    );

    const rpMeta = buildMetaForHeader(HEADER_DEFAULTS["referrer-policy"], "referrer-policy");
    assert.equal(rpMeta.title, "Referrer-Policy: strict-origin-when-cross-origin");
  });

  it("routes surrogate-control and CDN cache-control headers with cdn scope options", () => {
    const surrogate = analyzeForMeta("max-age=3600", "surrogate-control");
    assert.equal(surrogate.canonical, "Surrogate-Control");
    assert.deepEqual(surrogate.timelineOptions, { scope: "cdn", headerName: "surrogate-control" });
    assert.ok(surrogate.tokens.length >= 1);
    assert.match(surrogate.synthesis.summary, /CDN|shared/i);

    const cdn = analyzeForMeta("max-age=600", "cdn-cache-control");
    assert.equal(cdn.canonical, "CDN-Cache-Control");
    assert.deepEqual(cdn.timelineOptions, { scope: "cdn", headerName: "cdn-cache-control" });
  });
});

describe("lib/redact edge cases", () => {
  it("splits Set-Cookie unconditionally on literal semicolons per RFC 6265bis", () => {
    const strayQuote = redactSetCookieHeader('sid=a"b1234567890; Path=/; Secure');
    assert.equal(strayQuote.redacted, true);
    assert.equal(strayQuote.value, "sid=<redacted>; Path=/; Secure");

    const quotedSemi = redactSetCookieHeader('sid="abc;def123456789"; Secure');
    assert.equal(quotedSemi.redacted, true);
    assert.equal(quotedSemi.value, 'sid=<redacted>;def123456789"; Secure');

    const leading = redactSetCookieHeader("; session=9f86d081884c7d659a2feaa0c55ad015; Path=/");
    assert.equal(leading.redacted, true);
    assert.equal(leading.value, "; session=<redacted>; Path=/");
  });

  it("catches short numeric, short hex, mixed, lowercase-sensitive, base64, and quoted whitespace secrets", () => {
    const shouldRedact = [
      "session=1234567890; Path=/; HttpOnly",
      "session=a1b2c3d4e5f6; Path=/; HttpOnly",
      "sid=Ab1Cd2Ef3Gh; Path=/; HttpOnly",
      "sid=abcdef123456789; Path=/; HttpOnly",
      "token=abcdefghijklmnop; Path=/",
      "tok=abcd_efgh-ijkl!mno; Path=/",
      'session="Bearer secret_token_12345678"; Path=/',
    ];
    for (const raw of shouldRedact) {
      const res = redactSetCookieHeader(raw);
      assert.equal(res.redacted, true, `expected redaction for: ${raw}`);
    }
  });

  it("spares benign cookie values", () => {
    assert.equal(redactSetCookieHeader("theme=dark; Path=/").redacted, false);
    assert.equal(redactSetCookieHeader("lang=en-US; Path=/").redacted, false);
    assert.equal(redactSetCookieHeader("consent=accepted; Path=/").redacted, false);
    assert.equal(looksLikeSecret("dark"), false);
    assert.equal(looksLikeSecret("en-US"), false);
    assert.equal(looksLikeSecret("accepted"), false);
    assert.equal(looksLikeSecret("a1b2c3d4"), false);
  });

  it("redacts expanded sensitive header names and Cookie request headers", () => {
    const headers = [
      { name: "x-auth-token", canonicalName: "X-Auth-Token", value: "secret_token_9876543210" },
      { name: "x-session-id", canonicalName: "X-Session-Id", value: "9f86d081884c7d659a2feaa0c55ad015" },
      { name: "x-access-token", canonicalName: "X-Access-Token", value: "ghp_1234567890abcdefghijklmnopqrstuv" },
      { name: "x-csrf-token", canonicalName: "X-Csrf-Token", value: "a1b2c3d4e5f6a7b8c9d0" },
      { name: "x-xsrf-token", canonicalName: "X-Xsrf-Token", value: "f0e1d2c3b4a596877869" },
      { name: "private-token", canonicalName: "Private-Token", value: "glpat-1234567890abcdefghij" },
      { name: "cookie", canonicalName: "Cookie", value: "sid=abcdef123456789; theme=dark" },
    ];
    const { entries, redactedCount } = redactHeaderEntries(headers);
    assert.equal(redactedCount, headers.length);
    for (let i = 0; i < 6; i += 1) {
      assert.equal(entries[i].value, "<redacted>");
    }
    assert.equal(entries[6].value, "sid=<redacted>; theme=dark");

    assert.deepEqual(redactHeaderValue("cache-control", "public, max-age=60"), {
      value: "public, max-age=60",
      redacted: false,
    });
    assert.deepEqual(redactCookieRequestHeader('sid="abc;def123456789"; theme=dark'), {
      value: 'sid=<redacted>;def123456789"; theme=dark',
      redacted: true,
    });
  });
});

function collectText(node) {
  if (node == null || node === false) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (typeof node === "object" && node.props) return collectText(node.props.children);
  return "";
}

describe("worker/og-layout behavioral tests", () => {
  it("selects bracket layout for short headers and falls back to wrapped layout for long headers", () => {
    const shortCard = buildOgTree("public, max-age=3600", "cache-control");
    assert.equal(shortCard.layout, "brackets");
    assert.equal(shortCard.canonical, "Cache-Control");
    assert.match(collectText(shortCard.tree), /Cache-Control/);
    assert.match(collectText(shortCard.tree), /headers\.rviscomi\.dev/);

    const longCard = buildOgTree(
      "default-src 'self'; script-src 'self' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      "csp"
    );
    assert.equal(longCard.layout, "wrapped");
    assert.equal(longCard.canonical, "Content-Security-Policy");
    assert.match(collectText(longCard.tree), /default-src 'self'/);
  });

  it("renders Set-Cookie token details in bracket mode and redacts secrets", () => {
    const res = buildOgTree("sid=supersecretjwt1234567890; Secure; HttpOnly", "set-cookie");
    const text = collectText(res.tree);
    assert.doesNotMatch(text, /supersecretjwt1234567890/);
    assert.match(text, /<redacted>/);
    assert.match(text, /HTTPS only|JavaScript/i);
  });

  it("renders CDN-scoped timeline tracks for surrogate-control and dual tracks for s-maxage", () => {
    const surrogate = analyzeForMeta("max-age=600", "surrogate-control");
    const cdnBar = buildTimelineBar(surrogate.tokens, surrogate.timelineOptions);
    assert.ok(cdnBar);
    assert.equal(cdnBar.isDual, false);
    assert.match(collectText(cdnBar.element), /CDN/);

    const dual = analyzeForMeta("public, max-age=60, s-maxage=3600", "cache-control");
    const dualBar = buildTimelineBar(dual.tokens, dual.timelineOptions);
    assert.ok(dualBar);
    assert.equal(dualBar.isDual, true);
    const dualText = collectText(dualBar.element);
    assert.match(dualText, /Browser/);
    assert.match(dualText, /CDN/);
  });
});

describe("worker/router behavioral tests", () => {
  function makeTestHarness() {
    const cacheStore = new Map();
    const assetRequests = [];
    const ogCalls = [];
    const rewrittenMetas = [];

    const handler = createWorkerHandler({
      fetchAsset: async (req) => {
        assetRequests.push(new URL(req.url).pathname);
        if (new URL(req.url).pathname === "/og-image.png") {
          return new Response(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          });
        }
        return new Response("<html><title>Default</title></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },
      renderOgPng: async (value, headerName) => {
        ogCalls.push({ value, headerName });
        return new Uint8Array([137, 80, 78, 71, 1]);
      },
      rewriteHtml: (res, meta) => {
        rewrittenMetas.push(meta);
        return new Response(`<html><title>${meta.title}</title></html>`, {
          status: res.status,
          headers: res.headers,
        });
      },
      cache: {
        match: async (key) => cacheStore.get(key.url)?.clone(),
        put: async (key, res) => { cacheStore.set(key.url, res.clone()); },
      },
    });

    return { handler, cacheStore, assetRequests, ogCalls, rewrittenMetas };
  }

  it("enforces 301 canonical lowercase/no-trailing-slash redirects with security headers", async () => {
    const { handler } = makeTestHarness();
    const res = await handler(new Request(`${ORIGIN}/CSP/?v=default-src%20%27self%27`));
    assert.equal(res.status, 301);
    assert.equal(res.headers.get("Location"), `${ORIGIN}/csp?v=default-src%20%27self%27`);
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
  });

  it("rejects non-GET/HEAD on /og.png with 405 and invalid header names with 400", async () => {
    const { handler } = makeTestHarness();
    const postRes = await handler(new Request(`${ORIGIN}/og.png`, { method: "POST" }));
    assert.equal(postRes.status, 405);
    assert.equal(postRes.headers.get("X-Content-Type-Options"), "nosniff");

    const badHeaderRes = await handler(new Request(`${ORIGIN}/og.png?h=bad%20header&v=1`));
    assert.equal(badHeaderRes.status, 400);
    assert.equal(badHeaderRes.headers.get("X-Frame-Options"), "DENY");
  });

  it("redacts /og.png values before caching and serves static og-image.png for default Cache-Control", async () => {
    const { handler, cacheStore, assetRequests, ogCalls } = makeTestHarness();

    const staticRes = await handler(new Request(`${ORIGIN}/og.png`));
    assert.equal(staticRes.status, 200);
    assert.deepEqual(assetRequests, ["/og-image.png"]);
    assert.equal(ogCalls.length, 0);

    const secretUrl = `${ORIGIN}/og.png?h=set-cookie&v=${encodeURIComponent("__Host-sid=eyJhbGciOiJIUzI1NiJ9.secret123; Secure")}`;
    const first = await handler(new Request(secretUrl));
    assert.equal(first.status, 200);
    assert.equal(ogCalls.length, 1);
    assert.match(ogCalls[0].value, /<redacted>/);
    const cacheKeys = [...cacheStore.keys()];
    assert.equal(cacheKeys.length, 1);
    assert.doesNotMatch(cacheKeys[0], /secret123/);

    // Second request hits cache
    const second = await handler(new Request(secretUrl));
    assert.equal(second.status, 200);
    assert.equal(ogCalls.length, 1);
  });

  it("gives path route precedence over ?h= and rewrites HTML meta with security headers", async () => {
    const { handler, rewrittenMetas } = makeTestHarness();
    const res = await handler(new Request(`${ORIGIN}/hsts?h=csp`));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
    assert.equal(res.headers.get("Content-Security-Policy"), DOCUMENT_CSP);
    assert.equal(res.headers.get("Cache-Control"), DOCUMENT_CACHE_CONTROL);
    assert.equal(rewrittenMetas.length, 1);
    assert.match(rewrittenMetas[0].title, /^Strict-Transport-Security:/);
  });

  it("matches INLINE_BOOTSTRAP_HASH cryptographically to index.html and passes self-dogfooding with zero warnings or errors", async () => {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(match, "Expected inline bootstrap <script> in index.html");
    const computed = `sha256-${createHash("sha256").update(match[1], "utf8").digest("base64")}`;
    assert.equal(INLINE_BOOTSTRAP_HASH, computed);

    const { handler } = makeTestHarness();
    const res = await handler(new Request(`${ORIGIN}/`));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), DOCUMENT_CACHE_CONTROL);
    assert.equal(res.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
    assert.equal(res.headers.get("Cross-Origin-Opener-Policy"), "same-origin");
    assert.equal(res.headers.get("Strict-Transport-Security"), "max-age=63072000; includeSubDomains; preload");

    // Dogfooding check: feed our own live document response headers through our own analyzers!
    const rawLines = ["HTTP/2 200"];
    res.headers.forEach((value, name) => {
      rawLines.push(`${name}: ${value}`);
    });
    const parsed = parseRawHttpHeaders(rawLines.join("\n"));
    for (const entry of parsed.entries) {
      const analysis = analyzeHeader(entry.name, entry.value);
      const badTokens = analysis.tokens.filter((t) => t.invalid || t.warn || t.diagnostic === "error" || t.diagnostic === "warning");
      assert.deepEqual(badTokens, [], `Expected zero warnings/errors on self header ${entry.canonicalName}: ${entry.value}`);
    }
    const interplay = analyzeResponseInterplay(parsed.entries);
    assert.equal(interplay.headerValidations.length, 0, `Expected zero interplay warnings/errors on self headers: ${JSON.stringify(interplay.headerValidations)}`);

    // Verify /og.png exposes cross-origin CORP so social crawlers can embed it
    const ogRes = await handler(new Request(`${ORIGIN}/og.png`));
    assert.equal(ogRes.headers.get("Cross-Origin-Resource-Policy"), "cross-origin");

    // Verify _headers configures immutable caching for fonts and nosniff for static assets
    const staticHeaders = readFileSync(new URL("../_headers", import.meta.url), "utf8");
    assert.match(staticHeaders, /\/fonts\/\*[\s\S]*Cache-Control:\s*public,\s*max-age=31536000,\s*immutable/);
    assert.match(staticHeaders, /X-Content-Type-Options:\s*nosniff/);
  });
});

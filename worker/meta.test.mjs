import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  ORIGIN,
  MAX_HEADER_INPUT_LEN,
  HEADER_DEFAULTS,
  clampInput,
  resolveHeaderName,
  analyzeForMeta,
  buildMetaForHeader,
} from "./meta.mjs";
import {
  looksLikeSecret,
  redactSetCookieHeader,
  redactCookieRequestHeader,
  redactHeaderValue,
  redactHeaderEntries,
} from "../lib/redact.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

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

describe("worker/og and worker/index invariants", () => {
  it("worker/og.js reads token.detail fallback and diagnostic error/warning flags", () => {
    const ogSrc = readFileSync(join(__dirname, "og.js"), "utf8");
    assert.match(ogSrc, /col\.token\.body \|\| col\.token\.detail \|\| ""/);
    assert.match(ogSrc, /tok\.diagnostic === "error"/);
    assert.match(ogSrc, /tok\.diagnostic === "warning"/);
    assert.equal((ogSrc.match(/isErrorToken\(/g) || []).length >= 3, true);
    assert.equal((ogSrc.match(/isWarningToken\(/g) || []).length >= 3, true);
  });

  it("worker/og.js guards bracket collisions with backward pass, shrinking, dot clearance, and wrapped fallback", () => {
    const ogSrc = readFileSync(join(__dirname, "og.js"), "utf8");
    assert.match(ogSrc, /const BRACKET_MIN_COL_WIDTH = 200;/);
    assert.match(ogSrc, /const maxAllowedColWidth =/);
    assert.match(ogSrc, /if \(colWidth < BRACKET_MIN_COL_WIDTH\)/);
    assert.match(ogSrc, /last\.left = STAGE_WIDTH - last\.width;/);
    assert.match(ogSrc, /const maxLeft = next\.left - curr\.width - BRACKET_COL_GAP;/);
    assert.match(ogSrc, /otherDotX >= col\.left - BRACKET_DOT_CLEARANCE/);
    assert.match(ogSrc, /const bracketPlate = useBrackets \? buildBracketPlate\(segments, tokens, synthesis\) : null;/);
    assert.match(ogSrc, /const content = bracketPlate \|\| buildWrappedPlate\(tokens, synthesis, sep, timelineOptions\);/);
  });

  it("worker/og.js renders all timeline tracks with scope labels and proportional segment alignment", () => {
    const ogSrc = readFileSync(join(__dirname, "og.js"), "utf8");
    assert.match(ogSrc, /function buildTimelineBar\(tokens, options = \{\}\)/);
    assert.match(ogSrc, /const tracks = buildTimelineTracks\(tokens, options\);/);
    assert.match(ogSrc, /\.\.\.tracks\.map\(\(track\) =>/);
    assert.match(ogSrc, /const showScopeLabels = isDual \|\| options\.scope === "cdn";/);
    assert.match(ogSrc, /showScopeLabels && track\.scope/);
    assert.match(ogSrc, /flexGrow:\s*Math\.max\(1,\s*seg\.widthPct \|\| 0\)/);
    assert.doesNotMatch(ogSrc, /justifyContent:\s*"space-between",\s*width:\s*barWidth/);
    const surrogateRes = analyzeForMeta("max-age=600", "surrogate-control");
    assert.deepEqual(surrogateRes.timelineOptions, { scope: "cdn", headerName: "surrogate-control" });
    assert.equal(surrogateRes.delimiter, ", ");
    const cspRes = analyzeForMeta("default-src 'self'", "csp");
    assert.equal(cspRes.delimiter, "; ");
    assert.equal(cspRes.timelineOptions, null);
  });

  it("worker/index.js enforces canonical redirects, security headers, path precedence, Object.hasOwn guards, and safe /og.png", () => {
    const workerSrc = readFileSync(join(__dirname, "index.js"), "utf8");
    assert.match(workerSrc, /url\.pathname\.replace\(\/\\\/\+\$\/, ""\)\.toLowerCase\(\)/);
    assert.match(workerSrc, /status: 301/);
    assert.match(workerSrc, /X-Content-Type-Options.*nosniff/);
    assert.match(workerSrc, /Referrer-Policy.*strict-origin-when-cross-origin/);
    assert.match(workerSrc, /X-Frame-Options.*DENY/);
    assert.match(workerSrc, /const headerName = pathHeader \|\| paramHeader \|\| "cache-control"/);
    assert.match(workerSrc, /status: 400/);
    assert.match(workerSrc, /redactHeaderValue\(/);
    assert.match(workerSrc, /Object\.hasOwn\(PATH_TO_HEADER,\s*normPath\)/);
    assert.equal((workerSrc.match(/Object\.hasOwn\(HEADER_DEFAULTS,\s*headerName\)/g) || []).length, 2);
    assert.doesNotMatch(workerSrc, /HEADER_DEFAULTS\[headerName\] \|\| DEFAULT_HEADER/);
  });
});

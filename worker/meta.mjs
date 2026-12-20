import app from "../app.js";
import { canonicalHeaderName } from "../lib/http-parser.mjs";
import {
  DEFAULT_SET_COOKIE,
  parseSetCookieHeader,
  markSetCookieDiagnostics,
  synthesizeSetCookie,
} from "../lib/set-cookie.mjs";
import { analyzeCompanionHeader } from "../lib/companions.mjs";
import { redactHeaderValue } from "../lib/redact.mjs";

const { DEFAULT_HEADER, parseHeader, markDiagnostics, synthesize } = app;

export const ORIGIN = "https://headers.rviscomi.dev";
export const MAX_HEADER_INPUT_LEN = 512;

export const HEADER_ALIASES = Object.freeze({
  "csp": "content-security-policy",
  "hsts": "strict-transport-security",
});

export const PATH_TO_HEADER = Object.freeze({
  "/cache-control": "cache-control",
  "/set-cookie": "set-cookie",
  "/cookie": "set-cookie",
  "/csp": "content-security-policy",
  "/hsts": "strict-transport-security",
});

export const HEADER_DEFAULTS = Object.freeze({
  "cache-control": DEFAULT_HEADER,
  "set-cookie": DEFAULT_SET_COOKIE,
  "cookie": DEFAULT_SET_COOKIE,
  "content-security-policy": "default-src 'self'; script-src 'self' 'report-sample'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'",
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "permissions-policy": "camera=(), microphone=(), geolocation=(self)",
  "referrer-policy": "strict-origin-when-cross-origin",
});

export function resolveHeaderName(rawHeaderName) {
  const lower = clampInput(rawHeaderName).toLowerCase();
  if (!lower) return "cache-control";
  return Object.hasOwn(HEADER_ALIASES, lower) ? HEADER_ALIASES[lower] : lower;
}

export function clampInput(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_HEADER_INPUT_LEN);
}

export function truncate(str, max) {
  if (!str || str.length <= max) return str;
  return str.slice(0, max - 1).trimEnd() + "\u2026";
}

export function analyzeForMeta(rawValue, headerName = "cache-control") {
  const lower = resolveHeaderName(headerName);
  const canonical = canonicalHeaderName(lower);
  const safeValue = redactHeaderValue(lower, rawValue).value;

  if (
    lower === "cache-control" ||
    lower === "cdn-cache-control" ||
    lower === "cloudflare-cdn-cache-control" ||
    lower === "surrogate-control"
  ) {
    const ccOptions = {
      scope: lower === "cache-control" ? "all" : "cdn",
      headerName: lower,
    };
    const { segments, tokens } = parseHeader(safeValue, ccOptions);
    markDiagnostics(tokens, ccOptions);
    const synthesis = synthesize(tokens, ccOptions);
    return { canonical, safeValue, segments, tokens, synthesis };
  }

  if (lower === "set-cookie") {
    const { segments, tokens } = parseSetCookieHeader(safeValue);
    const diag = markSetCookieDiagnostics(tokens, safeValue);
    const synthesis = synthesizeSetCookie(tokens, diag);
    return { canonical, safeValue, segments, tokens, synthesis };
  }

  const res = analyzeCompanionHeader(canonical, safeValue);
  return { canonical, safeValue, segments: res.segments, tokens: res.tokens, synthesis: res.synthesis };
}

export function buildMetaForHeader(rawValue, headerName = "cache-control") {
  const lower = resolveHeaderName(headerName);
  const { canonical, safeValue, synthesis } = analyzeForMeta(rawValue, lower);

  const titleHeader = truncate(safeValue, 58);
  const title = titleHeader ? `${canonical}: ${titleHeader}` : canonical;
  const description = truncate(synthesis.summary, 180);
  const encoded = encodeURIComponent(safeValue);

  const pathMap = {
    "cache-control": "/cache-control",
    "set-cookie": "/set-cookie",
    "content-security-policy": "/csp",
    "strict-transport-security": "/hsts",
  };
  const routePath = Object.hasOwn(pathMap, lower) ? pathMap[lower] : "/";
  const hParam = lower === "cache-control" ? "" : `h=${encodeURIComponent(lower)}&`;

  const pageUrl = routePath === "/" && lower !== "cache-control"
    ? `${ORIGIN}/?h=${encodeURIComponent(lower)}&v=${encoded}`
    : `${ORIGIN}${routePath}?v=${encoded}`;
  const imageUrl = `${ORIGIN}/og.png?${hParam}v=${encoded}`;
  const altPrefix = safeValue
    ? `Diagram breaking down ${canonical}: ${safeValue}.`
    : `Diagram breaking down ${canonical}.`;
  const imageAlt = truncate(`${altPrefix} ${synthesis.summary}`.trim(), 220);

  return { title, description, pageUrl, imageUrl, imageAlt };
}

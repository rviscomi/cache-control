/**
 * Pure HTTP routing and response orchestration for the Cloudflare Worker.
 * Decoupled from Cloudflare globals (env.ASSETS, HTMLRewriter, caches.default)
 * behind explicit adapter functions so Node tests exercise the real interface.
 *
 * @module worker/router
 */

import { DEFAULT_HEADER } from "../lib/cache-control.mjs";
import {
  ORIGIN,
  PATH_TO_HEADER,
  HEADER_DEFAULTS,
  clampInput,
  resolveHeaderName,
  buildMetaForHeader,
} from "./meta.mjs";
import { redactHeaderValue } from "../lib/redact.mjs";

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export const INLINE_BOOTSTRAP_HASH = "sha256-+vbf7TAP4kQMkKupaIfq8UrgoNlFhf8I2HD8SSPX0Uw=";

export const DOCUMENT_CSP = [
  "default-src 'self'",
  `script-src 'self' '${INLINE_BOOTSTRAP_HASH}' 'report-sample'`,
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "require-trusted-types-for 'script'",
  "trusted-types popover-polyfill sw-script",
].join("; ");

export const DOCUMENT_CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

export function addSecurityHeaders(headers, { isDocument = false, corp = "same-origin" } = {}) {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  headers.set("Cross-Origin-Resource-Policy", corp);
  if (isDocument) {
    headers.set("Content-Security-Policy", DOCUMENT_CSP);
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
  }
  return headers;
}

export function resolveRequestHeaderName(rawParamHeader, rawValue) {
  if (!rawParamHeader) return "";
  if (!rawValue && rawParamHeader.toLowerCase() === "cookie") {
    return "set-cookie";
  }
  return resolveHeaderName(rawParamHeader);
}

/**
 * Create a Fetch handler bound to runtime adapters.
 *
 * @param {{
 *   fetchAsset: (request: Request) => Promise<Response>,
 *   renderOgPng: (value: string, headerName: string) => Promise<Uint8Array>,
 *   rewriteHtml: (response: Response, meta: any) => Response,
 *   cache?: { match: (key: Request) => Promise<Response | undefined>, put: (key: Request, res: Response) => Promise<void> },
 * }} adapters
 */
export function createWorkerHandler({ fetchAsset, renderOgPng, rewriteHtml, cache }) {
  async function handleOgImage(request, ctx, url) {
    const rawParamHeader = clampInput(url.searchParams.get("h"));
    const rawValue = clampInput(url.searchParams.get("v"));
    const headerName = resolveRequestHeaderName(rawParamHeader, rawValue) || "cache-control";

    if (rawParamHeader && !HEADER_NAME_RE.test(headerName)) {
      return new Response("Invalid header name", {
        status: 400,
        headers: addSecurityHeaders(new Headers({ "Content-Type": "text/plain; charset=utf-8" })),
      });
    }

    // Default Cache-Control header or empty param -> serve pre-rendered static og-image.png
    if (headerName === "cache-control" && (!rawValue || rawValue === DEFAULT_HEADER)) {
      const staticReq = new Request(new URL("/og-image.png", url.origin), { method: "GET" });
      const staticRes = await fetchAsset(staticReq);
      const headers = addSecurityHeaders(new Headers(staticRes.headers), { corp: "cross-origin" });
      headers.set("Content-Type", "image/png");
      headers.set("Cache-Control", "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400");
      return new Response(staticRes.body, { status: staticRes.status, headers });
    }

    const defaultVal = Object.hasOwn(HEADER_DEFAULTS, headerName) ? HEADER_DEFAULTS[headerName] : "";
    const effectiveVal = redactHeaderValue(headerName, rawValue || defaultVal).value;
    const cacheKey = new Request(
      `${ORIGIN}/og.png?h=${encodeURIComponent(headerName)}&v=${encodeURIComponent(effectiveVal)}`,
      { method: "GET" }
    );

    if (cache) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = addSecurityHeaders(new Headers(cached.headers), { corp: "cross-origin" });
        return new Response(cached.body, { status: cached.status, headers });
      }
    }

    const png = await renderOgPng(effectiveVal, headerName);
    const headers = addSecurityHeaders(new Headers({
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
    }), { corp: "cross-origin" });
    const response = new Response(png, { status: 200, headers });

    if (cache) {
      const putPromise = cache.put(cacheKey, response.clone());
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }
    return response;
  }

  return async function handleRequest(request, ctx = {}) {
    try {
      const url = new URL(request.url);
      const normPath = url.pathname.replace(/\/+$/, "").toLowerCase() || "/";

      if (normPath === "/og.png") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return new Response("Method Not Allowed", {
            status: 405,
            headers: addSecurityHeaders(new Headers({ "Content-Type": "text/plain; charset=utf-8" })),
          });
        }
        return await handleOgImage(request, ctx, url);
      }

      const pathHeader = Object.hasOwn(PATH_TO_HEADER, normPath) ? PATH_TO_HEADER[normPath] : undefined;
      if (pathHeader && url.pathname !== normPath) {
        const redirectUrl = new URL(url.toString());
        redirectUrl.pathname = normPath;
        return new Response(null, {
          status: 301,
          headers: addSecurityHeaders(new Headers({ Location: redirectUrl.toString() })),
        });
      }

      if (normPath === "/" || normPath === "/index.html" || pathHeader) {
        const assetReq = pathHeader
          ? new Request(new URL("/", url.origin), request)
          : request;
        const assetRes = await fetchAsset(assetReq);

        const rawParamHeader = clampInput(url.searchParams.get("h"));
        const rawValue = clampInput(url.searchParams.get("v"));
        const paramHeader = resolveRequestHeaderName(rawParamHeader, rawValue);
        const headerName = pathHeader || paramHeader || "cache-control";

        if (headerName === "cache-control" && (!rawValue || rawValue === DEFAULT_HEADER)) {
          const headers = addSecurityHeaders(new Headers(assetRes.headers), { isDocument: true });
          headers.set("Cache-Control", DOCUMENT_CACHE_CONTROL);
          return new Response(assetRes.body, { status: assetRes.status, headers });
        }

        const defaultVal = Object.hasOwn(HEADER_DEFAULTS, headerName)
          ? HEADER_DEFAULTS[headerName]
          : (headerName === "cache-control" ? DEFAULT_HEADER : "");
        const effectiveVal = rawValue || defaultVal;
        const meta = buildMetaForHeader(effectiveVal, headerName);
        const rewritten = rewriteHtml(assetRes, meta);
        const headers = addSecurityHeaders(new Headers(rewritten.headers), { isDocument: true });
        headers.set("Cache-Control", DOCUMENT_CACHE_CONTROL);
        return new Response(rewritten.body, {
          status: rewritten.status,
          headers,
        });
      }

      return await fetchAsset(request);
    } catch (err) {
      console.error(JSON.stringify({ event: "worker_error", message: String(err?.message || err) }));
      return new Response("Internal Server Error", { status: 500 });
    }
  };
}

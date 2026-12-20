import app from "../app.js";
import {
  ORIGIN,
  PATH_TO_HEADER,
  HEADER_DEFAULTS,
  clampInput,
  resolveHeaderName,
  buildMetaForHeader,
} from "./meta.mjs";
import { redactHeaderValue } from "../lib/redact.mjs";
import { renderOgPng } from "./og.js";

const { DEFAULT_HEADER } = app;
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function addSecurityHeaders(headers) {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  return headers;
}

function resolveRequestHeaderName(rawParamHeader, rawValue) {
  if (!rawParamHeader) return "";
  if (!rawValue && rawParamHeader.toLowerCase() === "cookie") {
    return "set-cookie";
  }
  return resolveHeaderName(rawParamHeader);
}

function rewriteHtmlMeta(response, meta) {
  return new HTMLRewriter()
    .on("title", {
      element(el) {
        el.setInnerContent(meta.title);
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        el.setAttribute("href", meta.pageUrl);
      },
    })
    .on("meta", {
      element(el) {
        const name = el.getAttribute("name");
        const prop = el.getAttribute("property");
        if (name === "description" || prop === "og:description" || name === "twitter:description") {
          el.setAttribute("content", meta.description);
        } else if (prop === "og:title" || name === "twitter:title") {
          el.setAttribute("content", meta.title);
        } else if (prop === "og:url") {
          el.setAttribute("content", meta.pageUrl);
        } else if (prop === "og:image" || name === "twitter:image") {
          el.setAttribute("content", meta.imageUrl);
        } else if (prop === "og:image:alt" || name === "twitter:image:alt") {
          el.setAttribute("content", meta.imageAlt);
        }
      },
    })
    .transform(response);
}

async function handleOgImage(request, env, ctx, url) {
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
    const staticRes = await env.ASSETS.fetch(staticReq);
    const headers = addSecurityHeaders(new Headers(staticRes.headers));
    headers.set("Content-Type", "image/png");
    headers.set("Cache-Control", "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400");
    return new Response(staticRes.body, { status: staticRes.status, headers });
  }

  const defaultVal = Object.hasOwn(HEADER_DEFAULTS, headerName) ? HEADER_DEFAULTS[headerName] : "";
  const effectiveVal = redactHeaderValue(
    headerName,
    rawValue || defaultVal
  ).value;
  const cache = caches.default;
  const cacheKey = new Request(
    `${ORIGIN}/og.png?h=${encodeURIComponent(headerName)}&v=${encodeURIComponent(effectiveVal)}`,
    { method: "GET" }
  );
  const cached = await cache.match(cacheKey);
  if (cached) {
    const headers = addSecurityHeaders(new Headers(cached.headers));
    return new Response(cached.body, { status: cached.status, headers });
  }

  const png = await renderOgPng(effectiveVal, headerName);
  const headers = addSecurityHeaders(new Headers({
    "Content-Type": "image/png",
    "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
  }));
  const response = new Response(png, { status: 200, headers });

  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export default {
  async fetch(request, env, ctx) {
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
        return await handleOgImage(request, env, ctx, url);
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
        const assetRes = await env.ASSETS.fetch(assetReq);

        const rawParamHeader = clampInput(url.searchParams.get("h"));
        const rawValue = clampInput(url.searchParams.get("v"));
        const paramHeader = resolveRequestHeaderName(rawParamHeader, rawValue);
        const headerName = pathHeader || paramHeader || "cache-control";

        if (headerName === "cache-control" && (!rawValue || rawValue === DEFAULT_HEADER)) {
          const headers = addSecurityHeaders(new Headers(assetRes.headers));
          return new Response(assetRes.body, { status: assetRes.status, headers });
        }

        const defaultVal = Object.hasOwn(HEADER_DEFAULTS, headerName)
          ? HEADER_DEFAULTS[headerName]
          : (headerName === "cache-control" ? DEFAULT_HEADER : "");
        const effectiveVal = rawValue || defaultVal;
        const meta = buildMetaForHeader(effectiveVal, headerName);
        const rewritten = rewriteHtmlMeta(assetRes, meta);
        const headers = addSecurityHeaders(new Headers(rewritten.headers));
        headers.set("Cache-Control", "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400");
        return new Response(rewritten.body, {
          status: rewritten.status,
          headers,
        });
      }

      return await env.ASSETS.fetch(request);
    } catch (err) {
      console.error(JSON.stringify({ event: "worker_error", message: String(err?.message || err) }));
      return new Response("Internal Server Error", { status: 500 });
    }
  },
};

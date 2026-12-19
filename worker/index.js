import app from "../app.js";
import {
  ORIGIN,
  PATH_TO_HEADER,
  HEADER_DEFAULTS,
  clampInput,
  buildMetaForHeader,
} from "./meta.mjs";
import { renderOgPng } from "./og.js";

const { DEFAULT_HEADER } = app;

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
  const headerName = clampInput(url.searchParams.get("h")).toLowerCase() || "cache-control";
  const rawValue = clampInput(url.searchParams.get("v"));

  // Default Cache-Control header or empty param -> serve pre-rendered static og-image.png
  if (headerName === "cache-control" && (!rawValue || rawValue === DEFAULT_HEADER)) {
    const staticReq = new Request(new URL("/og-image.png", url.origin), { method: "GET" });
    const staticRes = await env.ASSETS.fetch(staticReq);
    const headers = new Headers(staticRes.headers);
    headers.set("Content-Type", "image/png");
    headers.set("Cache-Control", "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400");
    return new Response(staticRes.body, { status: staticRes.status, headers });
  }

  const effectiveVal = rawValue || HEADER_DEFAULTS[headerName] || "";
  const cache = caches.default;
  const cacheKey = new Request(
    `${ORIGIN}/og.png?h=${encodeURIComponent(headerName)}&v=${encodeURIComponent(effectiveVal)}`,
    { method: "GET" }
  );
  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  const png = await renderOgPng(effectiveVal, headerName);
  const response = new Response(png, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
    },
  });

  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const normPath = url.pathname.replace(/\/+$/, "") || "/";

      if (normPath === "/og.png") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return new Response("Method Not Allowed", { status: 405 });
        }
        return await handleOgImage(request, env, ctx, url);
      }

      const pathHeader = PATH_TO_HEADER[normPath];
      if (normPath === "/" || normPath === "/index.html" || pathHeader) {
        const assetReq = pathHeader
          ? new Request(new URL("/", url.origin), request)
          : request;
        const assetRes = await env.ASSETS.fetch(assetReq);

        const paramHeader = clampInput(url.searchParams.get("h")).toLowerCase();
        const headerName = paramHeader || pathHeader || "cache-control";
        const rawValue = clampInput(url.searchParams.get("v"));

        if (headerName === "cache-control" && (!rawValue || rawValue === DEFAULT_HEADER)) {
          return assetRes;
        }

        const effectiveVal = rawValue || HEADER_DEFAULTS[headerName] || DEFAULT_HEADER;
        const meta = buildMetaForHeader(effectiveVal, headerName);
        const rewritten = rewriteHtmlMeta(assetRes, meta);
        const headers = new Headers(rewritten.headers);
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

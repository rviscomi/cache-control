import app from "../app.js";
import { ORIGIN, clampInput, buildMetaForHeader } from "./meta.mjs";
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
  const rawValue = clampInput(url.searchParams.get("v"));

  // Default header or empty param -> serve pre-rendered static og-image.png
  if (!rawValue || rawValue === DEFAULT_HEADER) {
    const staticReq = new Request(new URL("/og-image.png", url.origin), { method: "GET" });
    const staticRes = await env.ASSETS.fetch(staticReq);
    const headers = new Headers(staticRes.headers);
    headers.set("Content-Type", "image/png");
    headers.set("Cache-Control", "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400");
    return new Response(staticRes.body, { status: staticRes.status, headers });
  }

  // Edge cache lookup keyed on normalized query
  const cache = caches.default;
  const cacheKey = new Request(`${ORIGIN}/og.png?v=${encodeURIComponent(rawValue)}`, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  const png = await renderOgPng(rawValue);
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

      if (url.pathname === "/og.png") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return new Response("Method Not Allowed", { status: 405 });
        }
        return await handleOgImage(request, env, ctx, url);
      }

      if (url.pathname === "/" || url.pathname === "/index.html") {
        const assetRes = await env.ASSETS.fetch(request);
        const rawValue = clampInput(url.searchParams.get("v"));
        if (!rawValue || rawValue === DEFAULT_HEADER) {
          return assetRes;
        }
        const meta = buildMetaForHeader(rawValue);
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

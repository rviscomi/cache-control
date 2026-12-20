import { createWorkerHandler } from "./router.mjs";
import { renderOgPng } from "./og.js";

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

export default {
  async fetch(request, env, ctx) {
    const handler = createWorkerHandler({
      fetchAsset: (req) => env.ASSETS.fetch(req),
      renderOgPng,
      rewriteHtml: rewriteHtmlMeta,
      cache: caches.default,
    });
    return handler(request, ctx);
  },
};

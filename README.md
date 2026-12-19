# Cache-Control

Paste any HTTP `Cache-Control` header to see what each directive does in plain English.

**[Try it live →](https://cache-control.rviscomi.dev/)**

## Features

- **The header is the diagram**: Click, type, or paste any `Cache-Control` header directly into the hero to see live color-coded syntax and aligned annotations (Reed-Kellogg brackets on desktop, dot-anchored vertical ledger on mobile and long headers).
- **Plain-English synthesis & diagnostics**: Translates RFC 9111 directives and durations (`max-age=31536000` → `1 year`) into real browser vs. CDN caching behavior, with wavy underlines and callouts for redundant, superseded, malformed, or unknown directives.
- **Relative caching lifecycle timeline**: Visualizes fresh, stale-while-revalidate, stale-if-error, and revalidation phases across browser and shared caches.
- **Shareable URLs & dynamic social cards**: Edits sync to `?v=...` for one-click link sharing (`Copy link`), and Cloudflare Workers rewrites Open Graph metadata and renders a matching `1200x630` preview image at `/og.png?v=...`.
- **Zero-dependency client**: Plain static HTML, CSS, and vanilla JS with light/dark mode, forced-colors support, and keyboard navigation (`Cmd/Ctrl+K` to edit).

## Local development

Run the full Cloudflare Worker (static assets + dynamic OG cards) locally:

```sh
npm install
npm run dev
```

For quick frontend-only static preview without the Worker:

```sh
python3 -m http.server 8000
```

## Deploy

Deploys static assets and the Worker to `cache-control.rviscomi.dev`:

```sh
npm run deploy
```

## Tests

Requires Node.js (uses the built-in `node:test` runner):

```sh
npm test
```

## Project files

- `index.html`: Page shell, pre-rendered default state, and Open Graph tags
- `styles.css`: Adaptive light/dark typography, semantic colors, and responsive layout
- `app.js`: RFC 9111 parser, diagnostics, plain-English synthesizer, SVG bracket layout, and live editor
- `app.test.js`: Parser, diagnostic, timeline, and synthesis unit tests
- `worker/index.js`: Cloudflare Worker handling `HTMLRewriter` social metadata and `/og.png` caching
- `worker/og.js`: Dynamic `1200x630` PNG renderer (Satori + resvg-wasm) with adaptive bracket/wrapped layouts
- `worker/meta.mjs` & `worker/meta.test.mjs`: Dynamic metadata builders and unit tests
- `wrangler.jsonc` & `.assetsignore`: Cloudflare Workers and Static Assets configuration

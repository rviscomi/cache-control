# Cache-Control

An ultra-minimal visual explainer for HTTP `Cache-Control` response headers.

**[Try it live →](https://rviscomi.github.io/cache-control/)**

## Features

- **The header is the diagram**: Click, type, or paste any `Cache-Control` header directly into the hero to see live color-coded syntax and aligned annotations (Reed-Kellogg brackets on desktop, dot-anchored vertical ledger on mobile and long headers).
- **Plain-English synthesis & diagnostics**: Translates RFC 9111 directives and durations (`max-age=31536000` → `1 year`) into real browser vs. CDN caching behavior, with wavy underlines and callouts for redundant, superseded, malformed, or unknown directives.
- **Relative caching lifecycle timeline**: Visualizes fresh, stale-while-revalidate, stale-if-error, and revalidation phases across browser and shared caches.
- **Shareable URLs**: Edits sync to `?cache-control=...` for one-click link sharing (`Copy link`), alongside curated presets and a real-world HTTP Archive randomizer.
- **Zero dependencies, zero build step**: Plain static HTML, CSS, and vanilla JS with light/dark mode, forced-colors support, and keyboard navigation (`Cmd/Ctrl+K` to edit).

## Local development

Serve the directory with any static HTTP server:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

## Tests

Requires Node.js (uses the built-in `node:test` runner):

```sh
npm test
```

## Project files

- `index.html` — Page shell and semantic markup
- `styles.css` — Adaptive light/dark typography, semantic colors, and responsive layout
- `app.js` — RFC 9111 parser, diagnostics, plain-English synthesizer, SVG bracket layout, and live editor
- `app.test.js` — Parser, diagnostic, and synthesis unit tests

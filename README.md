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

## Updating HTTP Archive stats

The contextual `Fact:` lines and the `Random` button's 100-entry `REAL_WORLD_BANK` are powered by HTTP Archive data stored in `data/archive-stats.json` and embedded into `lib/cache-control.mjs` and `index.html` (preserving the zero-build-step runtime).

### Local commands

Requires the `bq` CLI authenticated with access to BigQuery (`--project_id=httparchive` by default):

```sh
# Check if a newer HTTP Archive crawl is available (free)
npm run stats:check

# Validate SQL and print projected bytes/USD cost without writing (free)
npm run stats:dry-run

# Fetch the latest sample crawl (~1.1 GB, < $0.01) and update data/archive-stats.json, lib/cache-control.mjs, and index.html
npm run stats:update
```

By default, `scripts/update-archive-stats.mjs` queries `httparchive.sample_data.requests_10k` (10,000 random mobile root pages, ~1.1 GB per run). Pass `--source crawl --max-rank 100000 --dry-run` to estimate a larger slice of `httparchive.crawl.requests`.

### Automated monthly process

`.github/workflows/update-archive-stats.yml` runs on the 15th of each month (after the monthly HTTP Archive crawl publishes) and supports manual `workflow_dispatch` runs. When a new crawl date is detected, it runs a dry-run estimate, refreshes the stats, runs `npm test`, and opens a pull request for review.

To enable the workflow in GitHub:
1. Configure repository secrets `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT` for a service account with BigQuery Job User access.
2. Under **Settings > Actions > General > Workflow permissions**, enable **Allow GitHub Actions to create and approve pull requests**.
3. Optionally set repository variables `GCP_BILLING_PROJECT` (defaults to `httparchive`) and `BQ_MAX_BYTES_BILLED` (defaults to `2000000000` for `sample`).

## Project files

- `index.html`: Page shell, pre-rendered default state, and Open Graph tags
- `styles.css`: Adaptive light/dark typography, semantic colors, and responsive layout
- `lib/headers.mjs`: unified header registry (aliases, routes, defaults, presets, banks, roles) and analysis pipeline
- `lib/cache-control.mjs`: RFC 9111 parser, diagnostics, plain-English synthesizer, lifecycle timeline, and HTTP Archive facts
- `headers-app.mjs`: browser UI controller, SVG bracket layout, multi-header sheet, and live editor
- `app.test.js`: Parser, diagnostic, timeline, and synthesis unit tests
- `worker/index.js`: Cloudflare Worker handling `HTMLRewriter` social metadata and `/og.png` caching
- `worker/og.js`: Dynamic `1200x630` PNG renderer (Satori + resvg-wasm) with adaptive bracket/wrapped layouts
- `worker/meta.mjs` & `worker/meta.test.mjs`: Dynamic metadata builders and unit tests
- `wrangler.jsonc` & `.assetsignore`: Cloudflare Workers and Static Assets configuration
- `data/archive-stats.json`: Canonical snapshot of the current HTTP Archive stats
- `scripts/cache-control-stats.sql`: Parameterized BigQuery SQL query
- `scripts/update-archive-stats.mjs`: Updater script (`--check`, `--dry-run`, `--from-json`, `--source`)
- `.github/workflows/update-archive-stats.yml`: Monthly GitHub Actions PR workflow

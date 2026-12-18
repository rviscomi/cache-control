# Design System — Cache-Control Explainer

## Visual World

**Typographic Syntax Plate** — inspired by Reed–Kellogg sentence diagrams and Massimo Vignelli editorial monographs. The HTTP `Cache-Control` header string itself is the entire diagram: monumental, centered, live-editable, color-coded by directive semantics, and annotated directly underneath on an archival paper sheet with zero cards, zero shadows, and whisper-quiet chrome.

- **Approved Comp:** `.impeccable/mocks/comp-2.png` (seed key `9b62b487`)
- **Visitor Mode:** `read`

## Palette

Supports both light and dark color schemes via `color-scheme: light dark` and CSS `light-dark()`, plus `@media (prefers-contrast: more)` reinforcement. All readable text tokens meet WCAG AA (`≥4.5:1`, light and dark); `--ink-subtle` and `--rule` are reserved strictly for decorative punctuation, borders, and dividers.

| Token | Role | Light | Dark |
| --- | --- | --- | --- |
| `--bg` | Archival ground | `#fafaf4` | `#141412` |
| `--surface-elevated` | Floating popover surface (`#color-key`) | `#fafaf4` | `#1d1d1a` |
| `--ink` | Primary ink, titles, synthesis | `#141412` | `#f2f1eb` |
| `--ink-muted` | Secondary prose, notes, facts, ticks, chrome | `#656560` | `#a1a098` |
| `--ink-subtle` | Commas, colon, scrollbar thumb (decorative only) | `#8d8c85` | `#74736c` |
| `--rule` | 1px hairlines, button borders, synthesis divider | `#d8d7cf` | `#2f2f2b` |
| `--role-scope` | Visibility (`public`, `private`) | `#2c4488` | `#82a8f2` |
| `--role-freshness` | Freshness (`max-age`, `s-maxage`, `immutable`) | `#16654e` | `#6ec4a8` |
| `--role-stale` | Stale grace & warning underlines (`stale-while-revalidate`, `stale-if-error`) | `#8c5b14` | `#e4aa62` |
| `--role-revalidate` | Revalidation (`no-cache`, `must-revalidate`, `proxy-revalidate`) | `#6d3f7a` | `#d29ce0` |
| `--role-restrict` | Prohibition & error underlines (`no-store`, `no-transform`, error squiggles) | `#a32934` | `#ee8288` |
| `--role-unknown` | Request-only, legacy IE, invalid-value, or unknown directives | `#656560` | `#a1a098` |

## Typography

- **Display syntax & brand (`--font-mono`):** `JetBrains Mono` (400/500), `-0.02em` tracking, `tabular-nums`, smooth container-fitting via native `text-fit: shrink per-line-all 40%` (with JS `--text-fit-scale` fallback).
- **UI, annotations, synthesis & timeline (`--font-sans`):** `Hanken Grotesk` (400/500/600), `tabular-nums` for numeric durations formatted via `Temporal.Duration` + `Intl.DurationFormat`.

## Component Grammar & Responsive Behavior

- **Top Bar:** Monospace `Cache-Control:` reset link on left; hairline-bordered `Key` and `Copy link` icon buttons (`1px solid var(--rule)`, `6px` radius) on right.
- **Key Popover (`#color-key`):** Native `popover="auto"` implicitly anchored to `#key-btn` via `position-area: block-end span-inline-start` + `position-try-fallbacks`, documenting the 5 color roles plus amber wavy (warning) and vermilion wavy (error) underlines.
- **Copy Link (`#copy-link-btn`):** Declarative Invoker Command (`command="--copy-link" commandfor="header-input"`) with a `CommandEvent` fallback and an external `role="status"` confirmation bubble (`.copy-tip`) using `\u200B` for zero-shift VoiceOver repeat announcements.
- **Live Editable Header:** Top-anchored so typing never shifts vertical position; overlaid transparent `<textarea rows="1">` aligned 1:1 over the syntax layer; focus ring gated to keyboard modality (`data-focus-modality="keyboard"`).
- **Desktop Inline Brackets (`data-mode="brackets"`, ≥760px single-line ≤5 directives):** Live-measured inline SVG U-brackets (`1.25px` stroke) with stair-stepped vertical stems, orthogonal collision jogs, and `3.1px` terminal dots dropping to unboxed flush-left annotations.
- **Mobile / Wrapped / Long-Header Ledger (`data-mode="ledger"`):** Statelessly and reversibly switches below `760px` or when headers wrap/exceed 5 directives into color-underlined wrapping tokens paired with a dot-anchored vertical editorial ledger.
- **Synthesis Block:** Centered `44px × 1px` hairline rule above a plain-English summary (explaining both freshness and post-expiry behavior), an optional `Best for` resource-type / URL-strategy line for well-defined caching archetypes, and **at most one** secondary line: either an actionable `Note:` (with color-matched `<code>` directives) or a contextual `Fact:` from the Dec 2026 HTTP Archive crawl.
- **Lifecycle Timeline (`#timeline`):** Shown only when positive TTLs exist; hairline `3px` logarithmic segments (`Fresh`, `Stale grace`, `On error`, `Revalidate`), automatic dual `Browser` / `CDN` tracks when `s-maxage` differs from `max-age`, and bidirectional hover sync.
- **Footer:** Understated text-only presets (`Immutable`, `CDN + SWR`, `Private`, `No store`, `Legacy bloat`) + hairline divider + `Random` dice button (32-entry shuffled HTTP Archive bank), above a quiet `Built by Rick Viscomi` link (`rviscomi.dev`).

## Accessibility & Browser Surfaces

- Semantic `<header>`, `<main>`, `<footer>`, `<nav>`, `<ol>`, `<aside>`, and `<figure>` landmarks with `aria-live="polite"` and `role="status"` announcements.
- All readable text clears WCAG AA (`≥4.5:1`); `44px` touch targets on coarse pointers; consistent `2px solid var(--ink)` `:focus-visible` outlines.
- Calm `100ms` opacity transitions under `prefers-reduced-motion: reduce` (spatial transforms gated to `no-preference`); `@media (forced-colors: active)` support.

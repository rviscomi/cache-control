# Design System: HTTP Headers Explainer

## Visual World

**Typographic Syntax Plate**, inspired by Reed-Kellogg sentence diagrams and Massimo Vignelli editorial monographs. The HTTP header value itself (`Cache-Control`, `Set-Cookie`, `Content-Security-Policy`, `Strict-Transport-Security`, and companion response headers) is the entire diagram: monumental, centered, live-editable, color-coded by directive semantics, and annotated directly underneath on an archival paper sheet with zero cards, zero shadows, and whisper-quiet chrome.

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

- **Top Bar:** Monospace active header reset link on left paired with a subtle header switcher popover (`#header-switcher`); quiet editorial action toolbar (`role="toolbar"`) on right with borderless ghost controls (`Paste headers` or `Edit raw` in multi-header mode, and `Key`), a `1px` vertical hairline separator (`var(--rule)`), and a subtly framed `Copy link` action (`1px solid var(--rule)`, `6px` radius).
- **Multi-Header Response Sheet (`#response-sheet`):** Shown when inspecting a pasted `curl -I` or DevTools response block. Displays all related headers together on a vertical annotated response sheet (defaulting to `All` with a quiet group filter strip and `Exit` action, zero pagination or sibling pills). Short single-token headers render in a compact horizontal row while multi-directive headers show unboxed dot-anchored grids, live inline editing, and a solo-focus trigger. Cross-header conflicts and interplay notes sit quietly inline beneath the affected group with hover cross-highlighting of the interacting headers.
- **Key Popover (`#color-key`):** Native `popover="auto"` implicitly anchored to `#key-btn` via `position-area: block-end span-inline-start` + `position-try-fallbacks`, documenting the active header family's color roles plus amber dashed (warning) and vermilion wavy (error) underlines.
- **Copy Link (`#copy-link-btn`):** Declarative Invoker Command (`command="--copy-link" commandfor="header-input"`) with a `CommandEvent` fallback, automatic redaction for cookies and sensitive auth headers, and an external `role="status"` confirmation bubble (`.copy-tip`) using `\u200B` for zero-shift VoiceOver repeat announcements.
- **Live Editable Header:** Top-anchored so typing never shifts vertical position; `<div contenteditable="plaintext-only">` with inline color-coded token `<span>`s, custom undo/redo history, and native `:focus-visible` focus ring.
- **Desktop Inline Brackets (`data-mode="brackets"`, ≥760px single-line ≤5 directives):** Live-measured inline SVG U-brackets (`1.25px` stroke) with stair-stepped vertical stems, orthogonal collision jogs, and `3.1px` terminal dots dropping to unboxed flush-left annotations.
- **Mobile / Wrapped / Long-Header Ledger (`data-mode="ledger"`):** Statelessly and reversibly switches below `760px` or when headers wrap/exceed 5 directives into color-underlined wrapping tokens paired with a dot-anchored vertical editorial ledger.
- **Synthesis Block:** Centered `44px × 1px` hairline rule above a plain-English summary (explaining both freshness and post-expiry behavior), an optional `Best for` resource-type / URL-strategy line for well-defined caching archetypes, and **at most one** secondary line: either an actionable `Note:` (with color-matched `<code>` directives) or a contextual `Fact:` from the Dec 2026 HTTP Archive crawl.
- **Lifecycle Timeline (`#timeline`) & Cookie Matrix (`#cookie-matrix`):** Shown for `Cache-Control` headers with positive TTLs (`Fresh`, `Stale grace`, `On error`, `Revalidate`, dual `Browser` / `CDN` tracks when `s-maxage` differs from `max-age`) or `Set-Cookie` headers (access and delivery summary), with bidirectional hover sync.
- **Footer:** Understated text-only presets tailored to the active header family + hairline divider + `Random` dice button when an example bank exists, above a quiet `Built by Rick Viscomi` link (`rviscomi.dev`).

## Accessibility & Browser Surfaces

- Semantic `<header>`, `<main>`, `<footer>`, `<ol>`, `<aside>`, and `<figure>` landmarks with `aria-live="polite"` and `role="status"` announcements.
- All readable text clears WCAG AA (`≥4.5:1`); `44px` touch targets on coarse pointers; consistent `2px solid var(--ink)` `:focus-visible` outlines.
- Calm `100ms` opacity transitions under `prefers-reduced-motion: reduce` (spatial transforms gated to `no-preference`); `@media (forced-colors: active)` support.

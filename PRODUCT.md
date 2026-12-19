# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Plain static HTML, CSS, and vanilla JS for the client (zero runtime dependencies, zero frontend build step), hosted on Cloudflare Workers Static Assets with an edge Worker for dynamic Open Graph metadata and `/og.png` card rendering.

## Users

Web developers, performance engineers, and SRE/DevOps practitioners inspecting or configuring HTTP headers (`Cache-Control`, `Set-Cookie`, `Content-Security-Policy`, `Strict-Transport-Security`, and companion response headers), whether debugging a single header or a full `curl -I` block from DevTools and sharing a clear explanation with a teammate.

## Product Purpose

Provide an ultra-minimal, aesthetically beautiful visual explainer that demystifies HTTP headers and multi-header responses at a glance. The active header value is displayed as huge, centered, color-coded typography, with direct annotations and plain-English explanations underneath describing what each directive does and how related headers interact.

## Positioning

Instead of burying HTTP headers behind documentation tables or dense DevTools inspector panels, the header string itself is the entire diagram: live-editable right in the hero, color-coded by directive role, and directly annotated underneath with shareable, redacted URLs.

## Operating Context

Used as a fast standalone browser utility, often opened in a tab alongside Chrome DevTools, a terminal running `curl -I`, or linked directly in PR reviews, Slack threads, and web performance write-ups.

## Capabilities and Constraints

- Zero-dependency, plain static HTML/CSS/vanilla JS (no build step required).
- Hero displays the active HTTP header value (`Cache-Control`, `Set-Cookie`, `Content-Security-Policy`, `Strict-Transport-Security`, or companion headers) as huge centered text with color-coded parts.
- Direct annotations and plain-English explanations underneath each part describing its effect (including human-readable durations, cookie security attributes, and conflict/gotcha callouts when directives or headers interact).
- Interactive live editing directly in the hero, multi-header `curl -I` / DevTools block pasting with grouped navigation and cross-header interplay checks, curated presets, browser history support, and URL state syncing (`/cache-control`, `/set-cookie`, `/csp`, `/hsts`, `?h=&v=`, and `#b=` blocks) with automatic secret redaction for share links.
- Handles RFC 9111 caching directives, RFC 6265bis cookies, CSP/HSTS policies, and companion headers (`Vary`, `Age`, `ETag`, CORS, etc.) gracefully, including unknown or malformed directives.

## Product Principles

- **The header is the diagram**: Every visual element exists to illuminate the header string; chrome stays whisper-quiet.
- **Color encodes meaning, never decoration**: Each color maps consistently to a semantic role within the active header family (visibility/storage, freshness lifetime, revalidation, stale tolerance, security/restrictions, warnings/conflicts).
- **Plain-English truth over RFC jargon**: Translate seconds into human time (`31536000` → `1 year`) and explain real browser vs. CDN/shared-cache and cookie behavior accurately.
- **Instant shareability and zero friction**: Editing updates annotations in real time, redacts sensitive cookie and auth values on share, and syncs cleanly to the URL with Back/Forward history.

## Accessibility & Inclusion

- Semantic HTML landmarks, keyboard-navigable presets and directive inspection, WCAG AA contrast (≥4.5:1 normal text, ≥3:1 large text and UI boundaries), and never relying on color alone to convey meaning.
- Respects `prefers-color-scheme` and `prefers-reduced-motion`.

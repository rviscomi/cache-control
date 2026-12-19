# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Plain static HTML, CSS, and vanilla JS for the client (zero runtime dependencies, zero frontend build step), hosted on Cloudflare Workers Static Assets with an edge Worker for dynamic Open Graph metadata and `/og.png` card rendering.

## Users

Web developers, performance engineers, and SRE/DevOps practitioners inspecting or configuring HTTP `Cache-Control` response headers, whether debugging a header from DevTools/`curl` or sharing a clear explanation with a teammate.

## Product Purpose

Provide an ultra-minimal, aesthetically beautiful visual explainer that demystifies any HTTP `Cache-Control` header value at a glance. The header value is displayed as huge, centered, color-coded typography, with direct annotations and plain-English explanations underneath describing what each directive does and how the combined directives interact.

## Positioning

Instead of burying `Cache-Control` behind documentation tables or dense DevTools inspector panels, the header string itself is the entire diagram: live-editable right in the hero, color-coded by directive role, and directly annotated underneath with shareable URLs.

## Operating Context

Used as a fast standalone browser utility, often opened in a tab alongside Chrome DevTools, a terminal running `curl -I`, or linked directly in PR reviews, Slack threads, and web performance write-ups.

## Capabilities and Constraints

- Zero-dependency, plain static HTML/CSS/vanilla JS (no build step required).
- Hero displays the `Cache-Control` header value as huge centered text with color-coded parts.
- Direct annotations and plain-English explanations underneath each part describing its effect (including human-readable durations for `max-age`, `s-maxage`, `stale-while-revalidate`, `stale-if-error`, etc., and conflict/gotcha callouts when directives interact or contradict each other).
- Interactive live editing directly in the hero (click/type or paste any `Cache-Control` header value), curated real-world presets, and URL state syncing (`?v=...`) for instant sharing with dynamic Open Graph cards.
- Handles RFC 9111 response (and common request/extension) directives gracefully, including unknown or malformed directives.

## Product Principles

- **The header is the diagram**: Every visual element exists to illuminate the `Cache-Control` string; chrome stays whisper-quiet.
- **Color encodes meaning, never decoration**: Each color maps consistently to a caching role (visibility/storage, freshness lifetime, revalidation, stale tolerance, warnings/conflicts).
- **Plain-English truth over RFC jargon**: Translate seconds into human time (`31536000` → `1 year`) and explain real browser vs. CDN/shared-cache behavior accurately.
- **Instant shareability and zero friction**: Editing updates annotations in real time and syncs cleanly to the URL without page reloads.

## Accessibility & Inclusion

- Semantic HTML landmarks, keyboard-navigable presets and directive inspection, WCAG AA contrast (≥4.5:1 normal text, ≥3:1 large text and UI boundaries), and never relying on color alone to convey meaning.
- Respects `prefers-color-scheme` and `prefers-reduced-motion`.

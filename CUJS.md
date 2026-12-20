# Core User Journeys (CUJs)

This document defines the Core User Journeys and the device/preference QA matrix for the HTTP Headers Explainer (`cache-control`).

## Device and Viewport Configurations

| ID | Profile | Viewport | Input / DPR | Purpose |
| --- | --- | --- | --- | --- |
| `D1` | Desktop Wide | `1440x900` | Pointer (mouse), DPR 2 | Full bracket SVG diagram mode, horizontal timeline, full toolbar labels |
| `D2` | Breakpoint Boundary | `760x900` / `759x900` | Pointer / Touch | Verifies clean transition between bracket mode (`>=760px`) and stacked mode (`<=759px`) |
| `D3` | Mobile Portrait | `390x844` | Touch (`isMobile: true`), DPR 3 | Compact mobile topbar (`<=520px`), stacked annotations, touch target sizing, no horizontal overflow |
| `D4` | Small Mobile | `360x640` | Touch (`isMobile: true`), DPR 2 | Narrow viewport stress test for long tokens, popovers, dialogs, and filter bars |

## User Preference Configurations

| ID | Preference | Emulation / Media Feature | What to Verify |
| --- | --- | --- | --- |
| `P1` | Light theme | `prefers-color-scheme: light` | Default light palette, legible token colors, WCAG AA contrast, visible borders/dividers |
| `P2` | Dark theme | `prefers-color-scheme: dark` | Dark palette surface hierarchy, readable semantic token roles, crisp SVG brackets and underlines |
| `P3` | Reduced motion | `prefers-reduced-motion: reduce` | Transitions/animations suppressed (dice roll, popovers, copy feedback, bracket reveals) without breaking state updates |
| `P4` | Forced colors / High contrast | `forced-colors: active` and `prefers-contrast: more` | System colors preserve focus rings, active preset states, borders, underlines, and semantic clarity without relying on color alone |

---

## Core User Journeys

### CUJ-1: First-Load and Default Cache-Control Exploration
- **Entry points**: `/` and `/cache-control`
- **User goal**: Immediately understand the default `Cache-Control` header (`public, max-age=3600, stale-while-revalidate=86400`) without friction.
- **Steps**:
  1. Navigate to `/` (and `/cache-control`).
  2. Verify the hero displays color-coded tokens matching the default header with no layout flicker or broken brackets.
  3. On desktop (`>=760px`), verify SVG bracket connectors align from each hero token to its annotation card; on mobile (`<=759px`), verify stacked annotation cards render cleanly without horizontal overflow.
  4. Verify synthesis summary, use-case guidance, HTTP Archive fact (with color-coded inline directive and link), and proportional lifecycle timeline.
  5. Hover or focus a directive annotation or timeline segment and verify bidirectional cross-highlighting with the corresponding hero token.

### CUJ-2: Live Editing, Diagnostics, and Error Recovery
- **Entry points**: `#header-input` on any header route
- **User goal**: Edit or paste a custom header directly in the hero and get immediate plain-English diagnostics for warnings and errors.
- **Steps**:
  1. Focus `#header-input` and replace the value with a header containing redundant/conflicting directives (e.g., `no-cache, no-store, must-revalidate`).
  2. Verify amber dashed warning underlines appear on superseded/redundant directives, a color-coded synthesis note explains the conflict, and the URL updates with `?v=`.
  3. Enter an invalid/malformed directive (e.g., `max-age=abc, foo-bar`).
  4. Verify vermilion wavy error underlines appear, `aria-invalid="true"` is set on `#header-input`, and plain-English error explanations render.
  5. Paste a full header line with its name prefix (e.g., `Cache-Control: public, max-age=600`) and verify the prefix is handled cleanly.
  6. Clear the input completely and verify the empty-state prompt renders gracefully without console errors.

### CUJ-3: Presets, Random Explorer, and Browser History Navigation
- **Entry points**: Footer `.presets` and `#random-btn`
- **User goal**: Compare common header patterns, discover real-world headers, and step backward/forward through visited states.
- **Steps**:
  1. Click each preset (`Immutable`, `CDN + SWR`, `Private`, `No store`, `Legacy bloat`).
  2. Verify `aria-pressed="true"` moves to the active preset, annotations/synthesis/timeline update accurately (e.g., `Private` shows browser-only / CDN bypass track; `No store` hides the timeline).
  3. Click `Random` multiple times and verify a new real-world header loads each time with valid annotations and URL sync.
  4. Use browser Back and Forward navigation and confirm header value, active preset, annotations, and URL stay in sync.

### CUJ-4: Header Family Switching and Direct Route Deep Links
- **Entry points**: `#header-switcher-btn` popover and direct URLs (`/set-cookie`, `/cookie`, `/csp`, `/hsts`, `/?h=permissions-policy`, `/?h=referrer-policy`, canonical redirects like `/CSP/`)
- **User goal**: Inspect different HTTP header families with tailored semantics, presets, color keys, and visual summaries.
- **Steps**:
  1. Open `#header-switcher` via `#header-switcher-btn` and switch to `Set-Cookie`.
  2. Verify brand title updates to `Set-Cookie:`, the Cookie access and delivery matrix (`#cookie-matrix`) appears while `#timeline` hides, and presets update to cookie presets.
  3. Open Color Key (`#key-btn` -> `#color-key`) and verify the role legend updates to match the active header family.
  4. Switch to `Content-Security-Policy` (`/csp`), `Strict-Transport-Security` (`/hsts`), `Permissions-Policy`, and `Referrer-Policy`.
  5. Load `/csp`, `/hsts`, `/set-cookie`, and `/CSP/` directly to verify Worker SSR meta rewriting, canonical 301 redirects, and initial client hydration.

### CUJ-5: Multi-Header Response Paste, Group Filtering, and Cross-Header Interplay
- **Entry points**: `#raw-btn` ("Paste headers" dialog), `#header-switcher` ("Multi-header response"), and `#b=` URL hash
- **User goal**: Paste a full `curl -I` or DevTools response block, filter header groups, inspect individual headers, and spot cross-header issues.
- **Steps**:
  1. Click `#raw-btn` to open `#raw-dialog`.
  2. Submit empty or non-header text and verify inline validation error (`#raw-dialog-error`) without closing the dialog.
  3. Click `Load example` (or paste a multi-header `curl -I` block with Caching, Cookies, Security, and CORS headers) and submit `Inspect headers`.
  4. Verify `#response-sheet` displays grouped headers, group filter buttons (`#group-filters`) filter visible groups, and clicking different header rows updates the main explainer.
  5. Verify cross-header interplay warnings/notes render with color-coded directive names (e.g., `Age` vs `Cache-Control`, `Set-Cookie` + public caching, `CORS` + `Vary`).
  6. Reload the page with the `#b=` URL hash and verify the multi-header block restores cleanly.
  7. Click `Exit` (`#multi-exit-btn`) and verify return to single-header mode.

### CUJ-6: Shareable Links, Secret Redaction, and Open Graph Cards
- **Entry points**: `.copy-button` (`button[command="--copy-link"]`) and `/og.png`
- **User goal**: Copy a clean, safe shareable URL without leaking sensitive tokens, and get accurate social preview cards.
- **Steps**:
  1. On `Set-Cookie` with a realistic secret token (e.g., `__Host-sid=a1b2c3d4e5f6a7b8c9d0; Path=/; Secure; HttpOnly; SameSite=Lax`), click `Copy link`.
  2. Verify confirmation feedback appears (`Copied` / redacted notice) and the copied URL redacts the secret value.
  3. Verify `/og.png` returns HTTP 200 `image/png` for default, `Set-Cookie` (redacted), and `CSP` queries, and HTTP 400 for invalid header names.

### CUJ-7: Keyboard Navigation, Top-Layer Overlays, and Accessibility
- **Entry points**: Full page via keyboard
- **User goal**: Complete all primary workflows using only the keyboard, with clear focus indicators and accessible semantics.
- **Steps**:
  1. Tab from page start to verify the `Skip to main content` link becomes visible on focus and jumps to `#main`.
  2. Navigate the topbar toolbar with keyboard (Tab / Arrow keys), open and close `#header-switcher` and `#color-key` with `Enter`/`Space` and `Escape`, and verify focus returns cleanly to the trigger button.
  3. Open `#raw-dialog` via keyboard, press `Escape` to dismiss, and verify focus restores to `#raw-btn`.
  4. Check zero console errors, zero failed network requests, zero horizontal page overflow, and readable contrast across all device and preference configurations.

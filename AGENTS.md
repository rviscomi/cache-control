## Baseline target support and modern web features
- This project targets Baseline Widely Available as its core compatibility floor, but adopting newer web platform features (e.g., Newly Available or experimental capabilities) is actively encouraged.
- Do not reject or avoid modern web platform features simply because they are not yet Baseline Widely Available.
- When using newer features, ensure they are implemented as progressive enhancements that gracefully degrade or provide a Widely Available-compatible fallback strategy (referencing the fallback section in the relevant Modern Web Guidance).

## Modern Web Guidance
- Baseline TODO comments: Whenever you decide NOT to use a modern web feature because it does not meet the Baseline target (Baseline Widely Available), or when implementing temporary fallbacks or polyfills for a non-Baseline feature:
  - Add an inline Baseline TODO comment using the format: `TODO(baseline/<feature-id>): <message>`, where `<feature-id>` is a canonical web-features ID (e.g., `popover`, `accent-color`) or BCD key (e.g., `api.Scheduler.yield`).
  - Feature ID lookup: If unsure of the canonical web-features ID, look it up using `npx web-features-cli <query>` (e.g., `npx web-features-cli "anchor positioning"`).
  - Placement: Insert the comment strategically in the exact location where the code will need to change (e.g., directly adjacent to fallback logic, polyfills, or legacy implementations across HTML, CSS, or JS).
  - Message content: Frame the message as a concise, actionable instruction specifying what to remove, refactor, or modernize (e.g., `Remove positionFallback() and getBoundingClientRect() viewport math.`, `Use scheduler.yield directly without fallbacks.`). Avoid redundant phrasing like "once <feature> is Baseline Widely Available", since the feature ID and project Baseline target already define the trigger condition.
  - No-fallback exclusion: Do not add a Baseline TODO for features that degrade gracefully without any fallback code, polyfills, or secondary legacy declarations (e.g., Speculation Rules, `text-wrap: pretty`), as no code changes or cleanups will be required when they reach Baseline.
- Guidance integrity check: If empirical usage and testing of Modern Web Guidance best practices reveals that the guidance was actually wrong, buggy, or ineffective for the use case (e.g., broken code snippets, invalid polyfill recommendations, erroneous fallback logic, or runtime failures):
  - Call this out to the operator in the form of a note in the response. Never show this note if the guidance worked as intended.
  - Never open or submit the bug report yourself. Always provide the operator with a link to open a bug report in the Modern Web Guidance source repository (`https://github.com/GoogleChrome/modern-web-guidance-src/issues/new`) so they can investigate and decide what to do next.
  - Pre-fill the issue title and description/body URL query parameters using context from the conversation, withholding any confidential or proprietary details.
  - Include sufficient detail for Modern Web Guidance maintainers to reproduce the buggy guidance and confirm that it does not work for this use case, including the guide ID, web-feature ID (if applicable), the specific use case, what failed or produced errors, minimal reproduction steps, and any relevant runtime/browser environment details.
- Origin trial features: Whenever an origin trial feature is added to the code, always notify the user via an important notice (e.g., a `> [!IMPORTANT]` callout) in the agent's chat response. The notice must:
  - Remind the user that origin trial features are volatile and should be reviewed against Modern Web Guidance often in case of important or breaking API changes.
  - Remind the user to register for the origin trial feature and configure the origin trial token in the document `<head>` via a `<meta>` tag (or HTTP header when needed).

## Git Worktrees & Parallel Development
- Always perform edits, builds, tests, and branch work in a dedicated `git worktree` (e.g., `../cache-control-wt-<slug>-<id>`) rather than modifying the primary working tree directly, so multiple agents can work in parallel without colliding.
- Use distinct dev server ports per worktree and clean up worktrees once merged or no longer needed.
- Once a task is complete and all verification gates (tests, checks) pass, proactively rebase onto `main`, merge cleanly into `main` (provided the primary working tree is clean), run a smoke check on `main`, push `main` to `origin`, and remove the worktree and merged branch.

## Writing Style
- Avoid emdashes (U+2014) in UI copy, comments, documentation, and responses. Use commas, colons, semicolons, periods, or parentheses instead.

## UI & Rich-Text Formatting
- Directive names in notes: Any time a directive name (or keyword/token value) is used in a note (including single-header synthesis notes, multi-header plate notes, archive facts, and cross-header interplay notes), it must be color-coded to match its role using `tokenizeInlineDirectives` / `tokenizeInterplayMessage` in `lib/rich-text.mjs` (or `renderRichNote` in `app.js`). Whenever adding a new header family, companion header, or directive/note, ensure its directive names are covered by `lib/rich-text.mjs` and verified with unit tests in `lib/headers.test.mjs`.



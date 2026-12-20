import {
  HEADER_ALIASES,
  PATH_TO_HEADER,
  HEADER_TO_PATH,
  HEADER_DEFAULTS,
  resolveHeaderName as resolveCanonicalHeaderName,
  analyzeHeader,
} from "../lib/headers.mjs";

export const ORIGIN = "https://headers.rviscomi.dev";
export const MAX_HEADER_INPUT_LEN = 512;

export { HEADER_ALIASES, PATH_TO_HEADER, HEADER_DEFAULTS };

export function clampInput(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_HEADER_INPUT_LEN);
}

export function resolveHeaderName(rawHeaderName) {
  return resolveCanonicalHeaderName(clampInput(rawHeaderName));
}

export function truncate(str, max) {
  if (!str || str.length <= max) return str;
  return str.slice(0, max - 1).trimEnd() + "\u2026";
}

export function analyzeForMeta(rawValue, headerName = "cache-control") {
  const lower = resolveHeaderName(headerName);
  const res = analyzeHeader(lower, rawValue, { redact: true });
  return {
    canonical: res.canonical,
    safeValue: res.value,
    delimiter: res.delimiter,
    segments: res.segments,
    tokens: res.tokens,
    synthesis: res.synthesis,
    timeline: res.timeline,
    timelineOptions: res.timelineOptions,
  };
}

export function buildMetaForHeader(rawValue, headerName = "cache-control") {
  const lower = resolveHeaderName(headerName);
  const { canonical, safeValue, synthesis } = analyzeForMeta(rawValue, lower);

  const titleHeader = truncate(safeValue, 58);
  const title = titleHeader ? `${canonical}: ${titleHeader}` : canonical;
  const description = truncate(synthesis.summary, 180);
  const encoded = encodeURIComponent(safeValue);

  const routePath = Object.hasOwn(HEADER_TO_PATH, lower) ? HEADER_TO_PATH[lower] : "/";
  const hParam = lower === "cache-control" ? "" : `h=${encodeURIComponent(lower)}&`;

  const pageUrl = routePath === "/" && lower !== "cache-control"
    ? `${ORIGIN}/?h=${encodeURIComponent(lower)}&v=${encoded}`
    : `${ORIGIN}${routePath}?v=${encoded}`;
  const imageUrl = `${ORIGIN}/og.png?${hParam}v=${encoded}`;
  const altPrefix = safeValue
    ? `Diagram breaking down ${canonical}: ${safeValue}.`
    : `Diagram breaking down ${canonical}.`;
  const imageAlt = truncate(`${altPrefix} ${synthesis.summary}`.trim(), 220);

  return { title, description, pageUrl, imageUrl, imageAlt };
}

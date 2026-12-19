import app from "../app.js";

const { parseHeader, markDiagnostics, synthesize } = app;

export const ORIGIN = "https://cache-control.rviscomi.dev";
export const MAX_HEADER_INPUT_LEN = 512;

export function clampInput(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_HEADER_INPUT_LEN);
}

export function truncate(str, max) {
  if (!str || str.length <= max) return str;
  return str.slice(0, max - 1).trimEnd() + "\u2026";
}

export function buildMetaForHeader(rawValue) {
  const { tokens } = parseHeader(rawValue);
  markDiagnostics(tokens);
  const synthesis = synthesize(tokens);

  const titleHeader = truncate(rawValue, 58);
  const title = `Cache-Control: ${titleHeader}`;
  const description = truncate(synthesis.summary, 180);
  const encoded = encodeURIComponent(rawValue);
  const pageUrl = `${ORIGIN}/?v=${encoded}`;
  const imageUrl = `${ORIGIN}/og.png?v=${encoded}`;
  const imageAlt = truncate(
    `Diagram breaking down Cache-Control: ${rawValue}. ${synthesis.summary}`,
    220
  );

  return { title, description, pageUrl, imageUrl, imageAlt };
}

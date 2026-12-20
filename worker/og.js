import satori from "@cf-wasm/satori";
import { Resvg } from "@cf-wasm/resvg";
import jbMono400 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff";
import jbMono500 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff";
import hanken400 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-400-normal.woff";
import hanken500 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-500-normal.woff";
import hanken600 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-600-normal.woff";
import { analyzeForMeta, resolveHeaderName } from "./meta.mjs";
import { buildTimelineTracks } from "../lib/cache-control.mjs";
import { tokenizeInlineDirectives } from "../lib/rich-text.mjs";

const COLORS = {
  bg: "#141412",
  ink: "#f2f1eb",
  inkMuted: "#a1a098",
  inkSubtle: "#74736c",
  rule: "#2f2f2b",
  scope: "#82a8f2",
  freshness: "#6ec4a8",
  stale: "#e4aa62",
  revalidate: "#d29ce0",
  restrict: "#ee8288",
  unknown: "#a1a098",
  warn: "#e4aa62",
  error: "#ee8288",
};

const STAGE_WIDTH = 1060; // 1200 - 2 * 70px padding
const MAX_DISPLAY_CHARS = 165;
const MAX_DISPLAY_TOKENS = 8;

const FONTS = [
  { name: "JetBrains Mono", data: jbMono400, weight: 400, style: "normal" },
  { name: "JetBrains Mono", data: jbMono500, weight: 500, style: "normal" },
  { name: "Hanken Grotesk", data: hanken400, weight: 400, style: "normal" },
  { name: "Hanken Grotesk", data: hanken500, weight: 500, style: "normal" },
  { name: "Hanken Grotesk", data: hanken600, weight: 600, style: "normal" },
];

function h(type, props, ...children) {
  const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
  return {
    type,
    props: {
      ...(props || {}),
      children: flat.length === 0 ? undefined : flat.length === 1 ? flat[0] : flat,
    },
  };
}

function roleColor(role) {
  return COLORS[role] || COLORS.unknown;
}

function isErrorToken(tok) {
  return Boolean(tok.invalid || tok.diagnostic === "error");
}

function isWarningToken(tok) {
  return Boolean(tok.warn || tok.diagnostic === "warning");
}

function truncateText(text, maxChars) {
  if (!text || text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars - 1).trimEnd();
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > maxChars * 0.65 ? cut.slice(0, lastSpace) : cut) + "\u2026";
}

function truncateNote(text, maxChars) {
  if (!text || text.length <= maxChars) return text;
  const firstSentence = text.split(/(?<=\.)\s+/)[0];
  if (firstSentence && firstSentence.length <= maxChars) return firstSentence;
  return truncateText(text, maxChars);
}

function resolveNoteFamily(lowerHeader) {
  if (lowerHeader === "set-cookie") return "set-cookie";
  if (lowerHeader === "strict-transport-security") return "hsts";
  if (
    lowerHeader === "content-security-policy" ||
    lowerHeader === "content-security-policy-report-only"
  ) {
    return "csp";
  }
  if (
    lowerHeader === "cache-control" ||
    lowerHeader === "cdn-cache-control" ||
    lowerHeader === "cloudflare-cdn-cache-control" ||
    lowerHeader === "surrogate-control"
  ) {
    return "cache-control";
  }
  return "other";
}

function buildNoteElement(noteText, tokens, synthesis, { marginTop = 18, fontSize = 17, maxChars = 130, maxWidth = 860 } = {}) {
  const truncated = truncateNote(noteText, maxChars);
  const parts = tokenizeInlineDirectives(truncated, {
    family: synthesis?._noteFamily || "other",
    headerName: synthesis?._noteHeaderName || "",
    tokens,
  });
  const children = [];
  for (const part of parts) {
    if (part.type === "directive") {
      children.push(
        h(
          "span",
          {
            style: {
              fontFamily: "JetBrains Mono",
              fontWeight: 500,
              fontSize: Math.max(13, fontSize - 1.5),
              color: roleColor(part.role),
              whiteSpace: "pre",
            },
          },
          part.text
        )
      );
    } else {
      const chunks = part.text.match(/\S+\s*|\s+/g) || [part.text];
      for (const chunk of chunks) {
        children.push(h("span", { style: { whiteSpace: "pre" } }, chunk));
      }
    }
  }
  return h(
    "div",
    {
      style: {
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "baseline",
        marginTop,
        fontFamily: "Hanken Grotesk",
        fontWeight: 400,
        fontSize,
        lineHeight: 1.4,
        color: COLORS.inkMuted,
        maxWidth,
        textAlign: "center",
      },
    },
    ...children
  );
}

function buildDisplayText(segments) {
  return segments.map((s) => s.text).join("");
}

const BRACKET_COL_GAP = 24;
const BRACKET_MIN_COL_WIDTH = 200;
const BRACKET_DOT_CLEARANCE = 10;

function estimateBracketColumnHeight(token, width) {
  const titleText = truncateText(token.title || "", 34);
  const bodyText = truncateText(token.body || token.detail || "", 74);
  const titleLines = Math.max(1, Math.ceil((titleText.length * 10.8) / Math.max(width, 1)));
  const bodyLines = bodyText ? Math.max(1, Math.ceil((bodyText.length * 8.2) / Math.max(width, 1))) : 0;
  return Math.ceil(titleLines * 27 + (bodyLines ? 5 + bodyLines * 23 : 0));
}

function buildBracketPlate(segments, tokens, synthesis) {
  const fullText = buildDisplayText(segments);
  const totalChars = fullText.length;
  const charRatio = 0.585; // JetBrains Mono 0.6em advance - 0.02em tracking
  const fontSize = Math.min(50, Math.max(32, Math.floor((STAGE_WIDTH - 16) / Math.max(totalChars * charRatio, 1))));
  const charStep = fontSize * charRatio;
  const lineWidth = totalChars * charStep;
  const lineLeft = (STAGE_WIDTH - lineWidth) / 2;

  // Map each token's character offset in the display string
  let cursor = 0;
  const tokenSpans = [];
  for (const seg of segments) {
    if (seg.type === "token") {
      tokenSpans.push({
        token: seg.token,
        start: cursor,
        end: cursor + seg.text.length,
      });
    }
    cursor += seg.text.length;
  }

  const baseColWidth = tokens.length === 1 ? 520 : tokens.length === 2 ? 360 : 280;
  const maxTotalWidth = STAGE_WIDTH - BRACKET_COL_GAP * Math.max(0, tokens.length - 1);
  const maxAllowedColWidth = Math.floor(maxTotalWidth / Math.max(1, tokens.length));
  const colWidth = Math.min(baseColWidth, maxAllowedColWidth);
  if (colWidth < BRACKET_MIN_COL_WIDTH) {
    return null;
  }

  const yTop = 0;
  const yBar = 11;
  const dotYs = tokens.length === 1 ? [54] : tokens.length === 2 ? [50, 78] : [50, 78, 106];
  const svgHeight = dotYs[dotYs.length - 1] + 10;

  const svgChildren = [];
  const rawCols = tokenSpans.map(({ token, start, end }, i) => {
    const x1 = Math.round((lineLeft + start * charStep) * 2) / 2 + 1;
    const x2 = Math.round((lineLeft + end * charStep) * 2) / 2 - 1;
    const midX = Math.round(((x1 + x2) / 2) * 2) / 2;
    const color = roleColor(token.role);
    const yDot = dotYs[i];

    svgChildren.push(
      h("path", {
        d: `M ${x1} ${yTop} L ${x1} ${yBar} L ${x2} ${yBar} L ${x2} ${yTop} M ${midX} ${yBar} L ${midX} ${yDot}`,
        fill: "none",
        stroke: color,
        strokeWidth: 1.75,
        strokeLinecap: "square",
        strokeLinejoin: "miter",
      }),
      h("circle", {
        cx: midX,
        cy: yDot,
        r: 4,
        fill: color,
      })
    );

    const width = colWidth;
    const idealLeft = tokens.length === 1
      ? midX - width / 2
      : i === 0
        ? Math.min(x1, midX - 4)
        : midX - 4;

    return {
      token,
      midX,
      yDot,
      width,
      left: Math.max(0, Math.min(STAGE_WIDTH - width, idealLeft)),
      estHeight: estimateBracketColumnHeight(token, width),
      centered: tokens.length === 1,
    };
  });

  // Forward pass: push overlapping columns rightward
  for (let i = 1; i < rawCols.length; i++) {
    const prev = rawCols[i - 1];
    const curr = rawCols[i];
    const minLeft = prev.left + prev.width + BRACKET_COL_GAP;
    if (curr.left < minLeft) {
      curr.left = minLeft;
    }
  }

  // Backward pass: clamp from right edge and push left to resolve overlaps
  if (rawCols.length > 0) {
    const last = rawCols[rawCols.length - 1];
    if (last.left + last.width > STAGE_WIDTH) {
      last.left = STAGE_WIDTH - last.width;
    }
    for (let i = rawCols.length - 2; i >= 0; i--) {
      const curr = rawCols[i];
      const next = rawCols[i + 1];
      const maxLeft = next.left - curr.width - BRACKET_COL_GAP;
      if (curr.left > maxLeft) {
        curr.left = maxLeft;
      }
    }
  }

  // Verify bounds, non-overlap, and zero stem/dot intrusions into adjacent columns
  for (let i = 0; i < rawCols.length; i++) {
    const col = rawCols[i];
    if (col.left < 0 || col.left + col.width > STAGE_WIDTH) {
      return null;
    }
    if (i > 0) {
      const prev = rawCols[i - 1];
      if (col.left < prev.left + prev.width + 12) {
        return null;
      }
    }
    for (let j = 0; j < rawCols.length; j++) {
      if (i === j) continue;
      const otherDotX = rawCols[j].midX;
      if (otherDotX >= col.left - BRACKET_DOT_CLEARANCE && otherDotX <= col.left + col.width + BRACKET_DOT_CLEARANCE) {
        return null;
      }
    }
  }

  const maxColBottom = rawCols.reduce(
    (max, col) => Math.max(max, col.yDot + 14 + col.estHeight + 8),
    dotYs[dotYs.length - 1] + 102
  );
  // Fall back to wrapped layout if estimated column heights would overflow the 630px card
  const maxAllowedColBottom = synthesis.note ? 250 : 290;
  if (maxColBottom > maxAllowedColBottom) {
    return null;
  }
  const stageHeight = maxColBottom;

  return h(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: "100%",
        marginTop: 18,
      },
    },
    // Monumental single-line header
    h(
      "div",
      {
        style: {
          display: "flex",
          justifyContent: "center",
          alignItems: "baseline",
          width: "100%",
          fontFamily: "JetBrains Mono",
          fontWeight: 400,
          fontSize,
          lineHeight: 1.25,
          letterSpacing: "-0.02em",
          whiteSpace: "pre",
        },
      },
      ...segments.map((seg) => {
        if (seg.type !== "token") {
          return h("span", { style: { color: COLORS.inkSubtle } }, seg.text);
        }
        const tok = seg.token;
        const color = roleColor(tok.role);
        const borderBottom = isErrorToken(tok)
          ? `2.5px solid ${COLORS.error}`
          : isWarningToken(tok)
            ? `2.5px dashed ${COLORS.warn}`
            : "none";
        return h("span", { style: { color, borderBottom, paddingBottom: borderBottom === "none" ? 0 : 2 } }, seg.text);
      })
    ),
    // Brackets + annotations stage
    h(
      "div",
      {
        style: {
          position: "relative",
          display: "flex",
          width: STAGE_WIDTH,
          height: stageHeight,
          marginTop: 10,
        },
      },
      h(
        "svg",
        {
          width: STAGE_WIDTH,
          height: svgHeight,
          viewBox: `0 0 ${STAGE_WIDTH} ${svgHeight}`,
          style: { position: "absolute", top: 0, left: 0 },
        },
        ...svgChildren
      ),
      ...rawCols.map((col) =>
        h(
          "div",
          {
            style: {
              position: "absolute",
              left: Math.round(col.left),
              top: col.yDot + 14,
              width: col.width,
              display: "flex",
              flexDirection: "column",
              alignItems: col.centered ? "center" : "flex-start",
              textAlign: col.centered ? "center" : "left",
            },
          },
          h(
            "div",
            {
              style: {
                fontFamily: "Hanken Grotesk",
                fontWeight: 600,
                fontSize: 21,
                lineHeight: 1.25,
                letterSpacing: "-0.01em",
                color: COLORS.ink,
                marginBottom: 5,
              },
            },
            truncateText(col.token.title, 34)
          ),
          h(
            "div",
            {
              style: {
                fontFamily: "Hanken Grotesk",
                fontWeight: 400,
                fontSize: 16,
                lineHeight: 1.4,
                color: COLORS.inkMuted,
              },
            },
            truncateText(col.token.body || col.token.detail || "", 74)
          )
        )
      )
    ),
    // Hairline + synthesis
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          marginTop: 8,
        },
      },
      h("div", { style: { width: 52, height: 1, background: COLORS.rule, marginBottom: 20 } }),
      h(
        "div",
        {
          style: {
            fontFamily: "Hanken Grotesk",
            fontWeight: 400,
            fontSize: 21,
            lineHeight: 1.4,
            color: COLORS.ink,
            maxWidth: 760,
            textAlign: "center",
          },
        },
        truncateText(synthesis.summary, 140)
      ),
      synthesis.note
        ? buildNoteElement(synthesis.note, tokens, synthesis, {
            marginTop: 10,
            fontSize: 15.5,
            maxChars: 120,
            maxWidth: 800,
          })
        : null
    )
  );
}

function formatSegmentLabel(label, segPx, fontSize) {
  if (!label || segPx < 48) return "";
  const maxChars = Math.max(6, Math.floor((segPx - 4) / (fontSize * 0.56)));
  return truncateText(label, maxChars);
}

function buildTimelineBar(tokens, options = {}) {
  const tracks = buildTimelineTracks(tokens, options);
  if (!tracks || tracks.length === 0) return null;
  const isDual = tracks.length > 1;
  const showScopeLabels = isDual || options.scope === "cdn";
  const barWidth = 860;
  const labelFontSize = isDual ? 12.5 : 13.5;
  const kindColors = {
    fresh: COLORS.freshness,
    stale: COLORS.stale,
    error: COLORS.stale,
    revalidate: COLORS.revalidate,
    bypass: COLORS.inkSubtle,
  };

  return {
    isDual,
    element: h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          marginTop: isDual ? 18 : 24,
          width: barWidth,
          gap: isDual ? 12 : 0,
        },
      },
      ...tracks.map((track) => {
        const segGap = 3;
        const usableWidth = Math.max(1, barWidth - segGap * Math.max(0, track.segments.length - 1));
        return h(
          "div",
          {
            style: {
              display: "flex",
              flexDirection: "column",
              width: barWidth,
            },
          },
          showScopeLabels && track.scope
            ? h(
                "div",
                {
                  style: {
                    fontFamily: "Hanken Grotesk",
                    fontWeight: 500,
                    fontSize: 12,
                    lineHeight: 1.2,
                    letterSpacing: "0.02em",
                    color: COLORS.inkMuted,
                    marginBottom: 4,
                  },
                },
                track.scope
              )
            : null,
          h(
            "div",
            {
              style: {
                display: "flex",
                width: barWidth,
                height: 4,
                gap: segGap,
              },
            },
            ...track.segments.map((seg) =>
              h("div", {
                style: {
                  flexGrow: Math.max(1, seg.widthPct || 0),
                  flexShrink: 1,
                  flexBasis: 0,
                  height: 4,
                  background: kindColors[seg.kind] || COLORS.inkMuted,
                  borderRadius: 2,
                },
              })
            )
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                width: barWidth,
                gap: segGap,
                marginTop: isDual ? 5 : 8,
                fontFamily: "Hanken Grotesk",
                fontWeight: 400,
                fontSize: labelFontSize,
                lineHeight: 1.25,
                color: COLORS.inkMuted,
              },
            },
            ...track.segments.map((seg) => {
              const segPx = usableWidth * ((seg.widthPct || 0) / 100);
              const text = formatSegmentLabel(seg.label, segPx, labelFontSize);
              return h(
                "div",
                {
                  style: {
                    flexGrow: Math.max(1, seg.widthPct || 0),
                    flexShrink: 1,
                    flexBasis: 0,
                    minWidth: 0,
                    overflow: "hidden",
                    whiteSpace: "nowrap",
                  },
                },
                text
              );
            })
          )
        );
      })
    ),
  };
}

function buildWrappedPlate(tokens, synthesis, sep = ", ", timelineOptions = null) {
  const shown = [];
  let charBudget = 0;
  for (const tok of tokens) {
    if (shown.length >= MAX_DISPLAY_TOKENS) break;
    if (shown.length > 0 && charBudget + tok.raw.length + 2 > MAX_DISPLAY_CHARS) break;
    shown.push(tok);
    charBudget += tok.raw.length + 2;
  }
  const hiddenCount = tokens.length - shown.length;

  const syntaxFontSize = charBudget <= 90 ? 31 : charBudget <= 135 ? 27 : 23;
  const summaryFontSize = synthesis.summary.length <= 105 ? 27 : 23;

  const timeline = !synthesis.note && timelineOptions
    ? buildTimelineBar(tokens, timelineOptions)
    : null;
  const isDualTimeline = Boolean(timeline?.isDual);

  const secondary = synthesis.note
    ? buildNoteElement(synthesis.note, tokens, synthesis)
    : timeline?.element || null;

  return h(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        width: "100%",
        flexGrow: 1,
        paddingTop: isDualTimeline ? 6 : 12,
        paddingBottom: isDualTimeline ? 6 : 12,
      },
    },
    // Wrapped color-coded header tokens
    h(
      "div",
      {
        style: {
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "baseline",
          rowGap: 14,
          maxWidth: 1020,
          fontFamily: "JetBrains Mono",
          fontWeight: 400,
          fontSize: syntaxFontSize,
          lineHeight: 1.3,
          letterSpacing: "-0.02em",
        },
      },
      ...shown.map((tok, i) => {
        const color = roleColor(tok.role);
        const underline = isErrorToken(tok)
          ? `2.5px solid ${COLORS.error}`
          : isWarningToken(tok)
            ? `2.5px dashed ${COLORS.warn}`
            : `2px solid ${color}66`;
        const hasMore = i < shown.length - 1 || hiddenCount > 0;
        return h(
          "div",
          { style: { display: "flex", alignItems: "baseline", whiteSpace: "pre" } },
          h(
            "span",
            {
              style: {
                color,
                borderBottom: underline,
                paddingBottom: 3,
              },
            },
            truncateText(tok.raw, 42)
          ),
          hasMore ? h("span", { style: { color: COLORS.inkSubtle } }, sep) : null
        );
      }),
      hiddenCount > 0
        ? h(
            "span",
            {
              style: {
                color: COLORS.inkMuted,
                fontFamily: "Hanken Grotesk",
                fontWeight: 500,
                fontSize: Math.max(18, syntaxFontSize - 6),
                paddingLeft: 4,
              },
            },
            `+${hiddenCount} more`
          )
        : null
    ),
    // Hairline
    h("div", {
      style: {
        width: 52,
        height: 1,
        background: COLORS.rule,
        marginTop: isDualTimeline ? 28 : 34,
        marginBottom: isDualTimeline ? 20 : 26,
      },
    }),
    // Hero plain-English synthesis
    h(
      "div",
      {
        style: {
          fontFamily: "Hanken Grotesk",
          fontWeight: 500,
          fontSize: summaryFontSize,
          lineHeight: 1.38,
          letterSpacing: "-0.01em",
          color: COLORS.ink,
          maxWidth: 900,
          textAlign: "center",
        },
      },
      truncateText(synthesis.summary, 180)
    ),
    secondary
  );
}

export async function renderOgPng(rawHeader, headerName = "cache-control") {
  const lower = resolveHeaderName(headerName);
  const { canonical, delimiter: sep, segments, tokens, synthesis: rawSynthesis, timelineOptions } = analyzeForMeta(rawHeader, lower);
  const synthesis = {
    ...rawSynthesis,
    _noteFamily: resolveNoteFamily(lower),
    _noteHeaderName: lower,
  };

  const fullText = buildDisplayText(segments);
  const useBrackets = tokens.length >= 1 && tokens.length <= 3 && fullText.length <= 52;

  const bracketPlate = useBrackets ? buildBracketPlate(segments, tokens, synthesis) : null;
  const content = bracketPlate || buildWrappedPlate(tokens, synthesis, sep, timelineOptions);

  const tree = h(
    "div",
    {
      style: {
        width: 1200,
        height: 630,
        background: COLORS.bg,
        color: COLORS.ink,
        display: "flex",
        fontFamily: "Hanken Grotesk",
      },
    },
    h(
      "div",
      {
        style: {
          width: STAGE_WIDTH,
          height: 544,
          marginTop: 46,
          marginLeft: 70,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        },
      },
      // Top bar
      h(
        "div",
        {
          style: {
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            width: STAGE_WIDTH,
          },
        },
        h(
          "div",
          {
            style: {
              display: "flex",
              fontFamily: "JetBrains Mono",
              fontWeight: 500,
              fontSize: 22,
              letterSpacing: "-0.02em",
              color: COLORS.ink,
            },
          },
          canonical,
          h("span", { style: { color: COLORS.inkSubtle } }, ":")
        )
      ),
      content,
      // Footer URL
      h(
        "div",
        {
          style: {
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            width: STAGE_WIDTH,
            paddingTop: 6,
          },
        },
        h(
          "div",
          {
            style: {
              fontFamily: "JetBrains Mono",
              fontWeight: 400,
              fontSize: 14.5,
              letterSpacing: "-0.01em",
              color: COLORS.inkMuted,
            },
          },
          "headers.rviscomi.dev"
        )
      )
    )
  );

  const svg = await satori(tree, {
    width: 1200,
    height: 630,
    fonts: FONTS,
  });

  const resvg = await Resvg.async(svg, {
    fitTo: { mode: "width", value: 1200 },
  });
  return resvg.render().asPng();
}

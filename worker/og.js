import satori from "@cf-wasm/satori";
import { Resvg } from "@cf-wasm/resvg";
import jbMono400 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff";
import jbMono500 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff";
import hanken400 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-400-normal.woff";
import hanken500 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-500-normal.woff";
import hanken600 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-600-normal.woff";
import { analyzeForMeta } from "./meta.mjs";
import app from "../app.js";

const { buildTimelineTracks } = app;

const COLORS = {
  bg: "#141412",
  ink: "#f2f1eb",
  inkMuted: "#a1a098",
  inkSubtle: "#74736c",
  rule: "#3d3c37",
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
function buildDisplayText(segments) {
  return segments.map((s) => s.text).join("");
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

  const yTop = 0;
  const yBar = 11;
  const dotYs = tokens.length === 1 ? [54] : tokens.length === 2 ? [50, 78] : [50, 78, 106];
  const svgHeight = dotYs[dotYs.length - 1] + 10;

  const svgChildren = [];
  const rawCols = tokenSpans.map(({ token, start, end }, i) => {
    const x1 = Math.round((lineLeft + start * charStep) * 2) / 2 + 1;
    const x2 = Math.round((lineLeft + end * charStep) * 2) / 2 - 1;
    const midX = Math.round(((x1 + x2) / 2) * 2) / 2;
    const color = isErrorToken(token) ? COLORS.error : isWarningToken(token) ? COLORS.warn : roleColor(token.role);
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

    const width = tokens.length === 1 ? 520 : tokens.length === 2 ? 360 : 280;
    const idealLeft = tokens.length === 1
      ? midX - width / 2
      : i === 0
        ? Math.min(x1, midX - 4)
        : midX - 4;

    return {
      token,
      yDot,
      width,
      left: Math.max(0, Math.min(STAGE_WIDTH - width, idealLeft)),
      centered: tokens.length === 1,
    };
  });

  // Prevent horizontal collisions between adjacent columns
  for (let i = 1; i < rawCols.length; i++) {
    const prev = rawCols[i - 1];
    const curr = rawCols[i];
    const minLeft = prev.left + prev.width + 20;
    if (curr.left < minLeft) {
      curr.left = Math.min(STAGE_WIDTH - curr.width, minLeft);
    }
  }

  const stageHeight = dotYs[dotYs.length - 1] + 102;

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
          ? `2.5px dashed ${COLORS.error}`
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
      )
    )
  );
}

function buildTimelineBar(tokens) {
  const tracks = buildTimelineTracks(tokens);
  if (!tracks || tracks.length === 0) return null;
  const track = tracks[0];
  const barWidth = 680;
  const kindColors = {
    fresh: COLORS.freshness,
    stale: COLORS.stale,
    error: COLORS.stale,
    revalidate: COLORS.revalidate,
  };

  return h(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        marginTop: 26,
        width: barWidth,
      },
    },
    h(
      "div",
      {
        style: {
          display: "flex",
          width: barWidth,
          height: 4,
          gap: 3,
        },
      },
      ...track.segments.map((seg) =>
        h("div", {
          style: {
            width: `${seg.widthPct}%`,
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
          justifyContent: "space-between",
          width: barWidth,
          marginTop: 10,
          fontFamily: "Hanken Grotesk",
          fontWeight: 400,
          fontSize: 14,
          color: COLORS.inkMuted,
        },
      },
      ...track.segments.map((seg) => h("span", null, seg.label))
    )
  );
}

function buildWrappedPlate(tokens, synthesis, sep = ", ") {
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

  const secondary = synthesis.note
    ? h(
        "div",
        {
          style: {
            marginTop: 18,
            fontFamily: "Hanken Grotesk",
            fontWeight: 400,
            fontSize: 17,
            lineHeight: 1.4,
            color: COLORS.warn,
            maxWidth: 860,
            textAlign: "center",
          },
        },
        truncateNote(synthesis.note, 130)
      )
    : buildTimelineBar(tokens);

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
        paddingTop: 12,
        paddingBottom: 12,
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
          ? `2.5px dashed ${COLORS.error}`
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
    h("div", { style: { width: 52, height: 1, background: COLORS.rule, marginTop: 34, marginBottom: 26 } }),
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
  const { canonical, segments, tokens, synthesis } = analyzeForMeta(rawHeader, headerName);

  const fullText = buildDisplayText(segments);
  const useBrackets = tokens.length >= 1 && tokens.length <= 3 && fullText.length <= 52;

  const sep = ["set-cookie", "cookie", "content-security-policy", "content-security-policy-report-only", "strict-transport-security"].includes(String(headerName || "").toLowerCase())
    ? "; "
    : ", ";
  const content = useBrackets
    ? buildBracketPlate(segments, tokens, synthesis)
    : buildWrappedPlate(tokens, synthesis, sep);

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

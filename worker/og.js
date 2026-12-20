import satori from "@cf-wasm/satori";
import { Resvg } from "@cf-wasm/resvg";
import jbMono400 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff";
import jbMono500 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff";
import hanken400 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-400-normal.woff";
import hanken500 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-500-normal.woff";
import hanken600 from "@fontsource/hanken-grotesk/files/hanken-grotesk-latin-600-normal.woff";
import { buildOgTree } from "./og-layout.mjs";

const FONTS = [
  { name: "JetBrains Mono", data: jbMono400, weight: 400, style: "normal" },
  { name: "JetBrains Mono", data: jbMono500, weight: 500, style: "normal" },
  { name: "Hanken Grotesk", data: hanken400, weight: 400, style: "normal" },
  { name: "Hanken Grotesk", data: hanken500, weight: 500, style: "normal" },
  { name: "Hanken Grotesk", data: hanken600, weight: 600, style: "normal" },
];

export async function renderOgPng(rawHeader, headerName = "cache-control") {
  const { tree } = buildOgTree(rawHeader, headerName);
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

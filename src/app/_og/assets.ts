import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Shared by opengraph-image.tsx and apple-icon.tsx. Both render at build time with
// next/og (satori), which needs static TTF fonts (no woff2, no variable axes) and takes
// SVGs as data URIs. The fonts are static instances from Google Fonts (OFL):
// Fraunces 600 with SOFT 100 / WONK 1, and Figtree 500, matching brand/GUIDELINES.md §4.

export const brand = {
  canvas: "#FFF8EE",
  coral: "#FF6B4A",
  ink: "#2A2420",
  inkMuted: "#6E635A",
};

const root = process.cwd();

export async function svgDataUri(publicPath: string) {
  const svg = await readFile(join(root, "public", publicPath));
  return `data:image/svg+xml;base64,${svg.toString("base64")}`;
}

export async function ogFonts() {
  const [fraunces, figtree] = await Promise.all([
    readFile(join(root, "src/app/_og/Fraunces-SemiBold-Soft.ttf")),
    readFile(join(root, "src/app/_og/Figtree-Medium.ttf")),
  ]);
  return [
    { name: "Fraunces", data: fraunces, weight: 600 as const, style: "normal" as const },
    { name: "Figtree", data: figtree, weight: 500 as const, style: "normal" as const },
  ];
}

#!/usr/bin/env node
// WCAG 2.x contrast check for every color pairing the Buddy brand guide allows
// (and a few it forbids, so the "don't" rules are backed by numbers).
//
//   node brand/scripts/contrast.mjs          # human-readable table
//   node brand/scripts/contrast.mjs --md     # markdown table for GUIDELINES.md
//
// Exit code is 1 if any pairing marked "allowed" misses its threshold.
// Keep the palette here in sync with brand/tokens/buddy-theme.css.

import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const palette = {
  // Surfaces
  canvas: "#FFF8EE", // warm cream page background
  surface: "#FFFFFF", // cards, inputs, sheets
  sunken: "#F7EEE2", // Buddy chat bubble, soft panels (= neutral-100)

  // Ink & lines
  ink: "#2A2420", // body text, dark buttons (= neutral-900)
  inkMuted: "#6E635A", // secondary text (= neutral-500)
  inkSoft: "#756A61", // placeholders, loading text (= neutral-400); still 4.5:1 — it is text
  line: "#E8DED2", // hairline borders (= neutral-200), decorative
  lineStrong: "#998A7C", // input + chip borders (= neutral-300), must be 3:1

  // Brand accent
  coral: "#FF6B4A", // primary CTA fill, mascot body
  coralHover: "#FF5733",
  coralDeep: "#B8432A", // links, focus ring, accent text
  coralTint: "#FFE7DF", // selected chip, highlight wash

  // Friend-agent pastels (fills only, always with ink text)
  butter: "#FFD166",
  sky: "#8EC5FF",
  mint: "#9BE3BF",
  lilac: "#C9B6FF",
  butterTint: "#FFF3CC",
  skyTint: "#E2F0FF",
  mintTint: "#E1F6EB",
  lilacTint: "#EEE8FF",
  // Outlines for small pastel markers, which must reach 3:1 (UI)
  butterDeep: "#B07E00",
  skyDeep: "#3586D6",
  mintDeep: "#368E66",
  lilacDeep: "#8467DB",

  // Status (text on cream/white)
  success: "#2E7D4F",
  warning: "#A35A00",
  danger: "#C2362B",

  mocha: "#A47864", // decorative only
};

const p = palette;

// [foreground, background, kind, allowed?, note]
// kind: "text" needs 4.5, "large" needs 3 (24px+ or 19px bold), "ui" needs 3 (borders, icons, focus).
export const pairs = [
  ["ink", "canvas", "text", true, "Body text on the page"],
  ["ink", "surface", "text", true, "Body text on cards"],
  ["ink", "sunken", "text", true, "Buddy chat bubble"],
  ["inkMuted", "canvas", "text", true, "Secondary text on the page"],
  ["inkMuted", "surface", "text", true, "Secondary text on cards"],
  ["inkMuted", "sunken", "text", true, "Secondary text in Buddy bubble"],
  ["inkSoft", "canvas", "text", true, "Placeholder / loading text on page"],
  ["inkSoft", "surface", "text", true, "Placeholder in inputs"],
  ["inkSoft", "sunken", "text", true, "Loading text in Buddy bubble"],
  ["surface", "ink", "text", true, "White text on dark (ink) button / user bubble"],
  ["ink", "coral", "text", true, "Primary CTA label (coral button)"],
  ["surface", "coral", "text", false, "White on coral — DON'T"],
  ["surface", "coralDeep", "text", true, "White on deep coral (badge, small tag)"],
  ["coralDeep", "canvas", "text", true, "Links / accent text on page"],
  ["coralDeep", "surface", "text", true, "Links / accent text on cards"],
  ["coralDeep", "coralTint", "text", true, "Accent text on selected chip"],
  ["ink", "coralTint", "text", true, "Ink on selected chip"],
  ["coral", "canvas", "ui", false, "Coral as text/icon on cream — DON'T (decorative only)"],
  ["ink", "butter", "text", true, "Ink on butter"],
  ["ink", "sky", "text", true, "Ink on sky"],
  ["ink", "mint", "text", true, "Ink on mint"],
  ["ink", "lilac", "text", true, "Ink on lilac"],
  ["ink", "butterTint", "text", true, "Ink on butter tint"],
  ["ink", "skyTint", "text", true, "Ink on sky tint"],
  ["ink", "mintTint", "text", true, "Ink on mint tint"],
  ["ink", "lilacTint", "text", true, "Ink on lilac tint"],
  ["inkMuted", "mintTint", "text", true, "Muted on mint tint (calendar plan card)"],
  ["inkMuted", "lilacTint", "text", true, "Muted on lilac tint (suggested card)"],
  ["inkMuted", "butter", "text", false, "Muted on full pastel — DON'T"],
  ["inkMuted", "sky", "text", false, "Muted on full pastel — DON'T"],
  ["success", "canvas", "text", true, "Connected / success text"],
  ["success", "surface", "text", true, "Success text on card"],
  ["warning", "canvas", "text", true, "Needs reconnect"],
  ["warning", "surface", "text", true, "Warning text on card"],
  ["danger", "canvas", "text", true, "Error text"],
  ["danger", "surface", "text", true, "Error text on card"],
  ["lineStrong", "canvas", "ui", true, "Input/chip border on page"],
  ["lineStrong", "surface", "ui", true, "Input border inside a card"],
  ["coralDeep", "canvas", "ui", true, "Focus ring on page"],
  ["coralDeep", "surface", "ui", true, "Focus ring on card"],
  ["inkMuted", "line", "text", false, "Muted text on a line-colored fill — DON'T (use sunken)"],
  ["line", "canvas", "ui", false, "Hairline — decorative only, never a field border"],
  ["surface", "canvas", "ui", false, "White card on cream — needs a border or shadow"],
  ["mocha", "canvas", "text", false, "Mocha text — DON'T"],
  ["mint", "surface", "ui", false, "Pastel dot with no outline — DON'T (use the -deep outline)"],
  ...["butterDeep", "skyDeep", "mintDeep", "lilacDeep"].flatMap((deep) => [
    [deep, "surface", "ui", true, "Pastel marker outline on a card / calendar cell"],
    [deep, "sunken", "ui", true, "Pastel marker outline on a selected cell"],
    [deep, "canvas", "ui", true, "Pastel marker outline on the page"],
  ]),
];

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function ratio(a, b) {
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const need = { text: 4.5, large: 3, ui: 3 };

const rows = pairs.map(([fg, bg, kind, allowed, note]) => {
  const r = ratio(p[fg], p[bg]);
  const pass = r >= need[kind];
  return { fg, bg, kind, allowed, note, r, pass, ok: allowed ? pass : true };
});

// Run as a CLI only when executed directly (works with spaces/symlinks in the path).
function isEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // argv[1] isn't a file (e.g. `node -e`): we were imported, stay silent
  }
}
const isMain = isEntrypoint();
if (isMain) {
  const md = process.argv.includes("--md");
  if (md) {
    console.log("| Foreground | Background | Use | Ratio | Needs | Verdict |");
    console.log("|---|---|---|---|---|---|");
    for (const x of rows) {
      const verdict = x.allowed ? (x.pass ? "✅ allowed" : "❌ FAILS") : "🚫 don't";
      console.log(
        `| \`${x.fg}\` ${p[x.fg]} | \`${x.bg}\` ${p[x.bg]} | ${x.note} | ${x.r.toFixed(2)}:1 | ${need[x.kind]}:1 | ${verdict} |`,
      );
    }
  } else {
    for (const x of rows) {
      const flag = x.allowed ? (x.pass ? "PASS " : "FAIL!") : "DONT ";
      console.log(
        `${flag} ${x.r.toFixed(2).padStart(5)}:1 (need ${need[x.kind]}) ${x.fg.padEnd(10)} on ${x.bg.padEnd(10)} ${x.note}`,
      );
    }
  }
  const bad = rows.filter((x) => !x.ok);
  if (bad.length) {
    console.error(`\n${bad.length} allowed pairing(s) fail WCAG.`);
    process.exit(1);
  }
}

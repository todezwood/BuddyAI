#!/usr/bin/env node
// Generates every Buddy SVG in brand/assets from one set of shapes, so the
// mascot, logo and icons never drift apart.  Run: node brand/scripts/build-assets.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "assets");
fs.mkdirSync(out, { recursive: true });

const C = {
  ink: "#2A2420",
  coral: "#FF6B4A",
  blush: "#FFCBBB",
  cream: "#FFF8EE",
  butter: "#FFD166",
  sky: "#8EC5FF",
  mint: "#9BE3BF",
  lilac: "#C9B6FF",
};

// The blob: soft, a little lopsided, sits on a flat-ish bottom. 128×128 box.
const BLOB =
  "M66 14C95 13 116 36 114 67C112 97 90 116 62 114C33 112 14 95 14 65C14 34 37 15 66 14Z";

const shine = `<ellipse cx="40" cy="36" rx="9" ry="5.5" transform="rotate(-35 40 36)" fill="#FFFFFF" opacity="0.55"/>`;
const cheeks = `<ellipse cx="38" cy="76" rx="7" ry="4.5" fill="${C.blush}" opacity="0.9"/><ellipse cx="92" cy="76" rx="7" ry="4.5" fill="${C.blush}" opacity="0.9"/>`;

const faces = {
  // calm, default: dot eyes + small smile
  idle: `<ellipse cx="52" cy="62" rx="5" ry="7" fill="${C.ink}"/><ellipse cx="78" cy="62" rx="5" ry="7" fill="${C.ink}"/>
    <path d="M57 78Q65 85 73 78" fill="none" stroke="${C.ink}" stroke-width="4" stroke-linecap="round"/>`,
  // looking up, little "o", thought dots
  thinking: `<ellipse cx="55" cy="57" rx="5" ry="7" fill="${C.ink}"/><ellipse cx="81" cy="57" rx="5" ry="7" fill="${C.ink}"/>
    <ellipse cx="68" cy="81" rx="4" ry="4.5" fill="${C.ink}"/>
    <circle cx="106" cy="16" r="5" fill="${C.ink}"/><circle cx="117" cy="7" r="3.5" fill="${C.ink}"/><circle cx="124" cy="1.5" r="1.5" fill="${C.ink}"/>`,
  // wide eyes with sparkle, open grin, butter star
  found: `<circle cx="51" cy="60" r="7.5" fill="${C.ink}"/><circle cx="79" cy="60" r="7.5" fill="${C.ink}"/>
    <circle cx="53.5" cy="57" r="2.4" fill="#FFFFFF"/><circle cx="81.5" cy="57" r="2.4" fill="#FFFFFF"/>
    <path d="M54 76Q65 92 76 76Z" fill="${C.ink}" stroke="${C.ink}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M110 6l3.2 8.3 8.3 3.2-8.3 3.2-3.2 8.3-3.2-8.3-8.3-3.2 8.3-3.2z" fill="${C.butter}" stroke="${C.ink}" stroke-width="2" stroke-linejoin="round"/>`,
  // ^ ^ eyes, big smile, confetti
  happy: `<path d="M45 64Q51 55 57 64" fill="none" stroke="${C.ink}" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M73 64Q79 55 85 64" fill="none" stroke="${C.ink}" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M53 76Q65 90 77 76" fill="none" stroke="${C.ink}" stroke-width="4.5" stroke-linecap="round"/>
    <rect x="8" y="10" width="8" height="5" rx="1.5" transform="rotate(-25 12 12)" fill="${C.butter}"/>
    <rect x="108" y="20" width="8" height="5" rx="1.5" transform="rotate(30 112 22)" fill="${C.sky}"/>
    <circle cx="117" cy="104" r="3.5" fill="${C.mint}"/>
    <rect x="4" y="96" width="8" height="5" rx="1.5" transform="rotate(15 8 98)" fill="${C.lilac}"/>`,
};

function blob({ fill = C.coral, face = "idle", withCheeks = true, withShine = true } = {}) {
  return `<path d="${BLOB}" fill="${fill}"/>${withShine ? shine : ""}${withCheeks ? cheeks : ""}${faces[face]}`;
}

const svg = (vb, body, title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" role="img" aria-label="${title}"><title>${title}</title>${body}</svg>\n`;

const files = {};

// Mascot poses
for (const face of Object.keys(faces)) {
  files[`buddy-${face}.svg`] = svg("0 0 128 128", blob({ face }), `Buddy (${face})`);
}
// The mark = idle Buddy
files["buddy-mark.svg"] = svg("0 0 128 128", blob(), "Buddy");

// Friends' agents: same blob, their own pastel. Blush cheeks read on all four.
for (const name of ["butter", "sky", "mint", "lilac"]) {
  files[`friend-${name}.svg`] = svg("0 0 128 128", blob({ fill: C[name] }), `A friend's Buddy (${name})`);
}

// Wordmark: monoline, round-capped "buddy" drawn as strokes (no font needed).
const WORD = `<g fill="none" stroke="${C.ink}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round">
  <path d="M8 10V80"/><circle cx="28" cy="60" r="20"/>
  <path d="M70 40V62a18 18 0 0 0 36 0V40M106 40V80"/>
  <circle cx="148" cy="60" r="20"/><path d="M168 10V80"/>
  <circle cx="210" cy="60" r="20"/><path d="M230 10V80"/>
  <path d="M252 40V58a18 18 0 0 0 36 0V40M288 40V90Q288 110 268 110Q257 110 251 103"/>
</g>`;
files["buddy-wordmark.svg"] = svg("-6 4 306 118", WORD, "buddy");

// Lockup: mark + wordmark, baseline-aligned.
files["buddy-lockup.svg"] = svg(
  "0 0 460 128",
  `<g>${blob()}</g><g transform="translate(148 6) scale(0.98)">${WORD}</g>`,
  "Buddy",
);

// App icon / favicon source: Buddy on a cream squircle. Simplified face for 16–32px.
files["icon.svg"] = svg(
  "0 0 128 128",
  `<rect width="128" height="128" rx="30" fill="${C.cream}"/><g transform="translate(10 12) scale(0.84)">${blob({ withShine: false })}</g>`,
  "Buddy",
);
// Maskable / dark-background variant: coral field, cream Buddy silhouette with ink face.
files["icon-coral.svg"] = svg(
  "0 0 128 128",
  `<rect width="128" height="128" rx="30" fill="${C.coral}"/><g transform="translate(10 12) scale(0.84)">${blob({ fill: C.cream, withShine: false })}</g>`,
  "Buddy",
);

// Agent huddle: Buddy + a friend's Buddy leaning in (negotiation motif).
files["huddle.svg"] = svg(
  "0 0 236 140",
  `<g transform="translate(6 12) rotate(-6 64 64)">${blob({ face: "thinking" })}</g>
   <g transform="translate(104 12) rotate(6 64 64) scale(-1 1) translate(-128 0)">${blob({ fill: C.lilac, face: "thinking" })}</g>`,
  "Two Buddies working out a plan",
);

// Doodle underline for headlines (stretch it with preserveAspectRatio="none").
files["doodle-underline.svg"] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 16" preserveAspectRatio="none" aria-hidden="true"><path d="M3 10C40 4 80 3 118 6C146 8 170 11 197 7" fill="none" stroke="${C.coral}" stroke-width="5" stroke-linecap="round"/></svg>\n`;

for (const [name, body] of Object.entries(files)) {
  fs.writeFileSync(path.join(out, name), body);
}
console.log(`wrote ${Object.keys(files).length} files to ${path.relative(process.cwd(), out)}`);

// The preview page loads the same SVGs and the real theme from one script, so it
// works from file:// and as a published single-folder page.
const brandDir = path.join(out, "..");
const theme = fs.readFileSync(path.join(brandDir, "tokens", "buddy-theme.css"), "utf8");
const data = { svg: Object.fromEntries(Object.entries(files).map(([k, v]) => [k.replace(/\.svg$/, ""), v.trim()])), themeCss: theme };
fs.writeFileSync(
  path.join(brandDir, "preview", "brand-data.js"),
  `// GENERATED by brand/scripts/build-assets.mjs. Do not edit.\nwindow.BUDDY = ${JSON.stringify(data)};\n`,
);
console.log("wrote preview/brand-data.js");

// The app serves the mascot poses from public/buddy (used by src/app/_components/buddy-avatar.tsx).
const appPublic = path.join(brandDir, "..", "public", "buddy");
if (fs.existsSync(path.join(brandDir, "..", "public"))) {
  fs.mkdirSync(appPublic, { recursive: true });
  for (const pose of Object.keys(faces)) fs.writeFileSync(path.join(appPublic, `${pose}.svg`), files[`buddy-${pose}.svg`]);
  // The landing page uses the huddle and the headline doodle too.
  for (const name of ["huddle.svg", "doodle-underline.svg"]) fs.writeFileSync(path.join(appPublic, name), files[name]);
  console.log("wrote public/buddy/*.svg");
}

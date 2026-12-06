# Buddy brand

<img src="assets/buddy-lockup.svg" alt="Buddy" width="240">

**Warm cream, one confident coral, a friendly blob who does the legwork.**
Made for Gen Z and Millennials: easy on the eyes, easy to use, specific instead of hype-y.

- **Canvas** `#FFF8EE` cream · **Surface** `#FFFFFF` · **Ink** `#2A2420` · **Muted** `#6E635A`
- **Accent** coral `#FF6B4A` (ink text on it, always) · **Deep coral** `#B8432A` (links, focus)
- **Friends** butter `#FFD166` · sky `#8EC5FF` · mint `#9BE3BF` · lilac `#C9B6FF`
- **Type** Figtree (UI) + Fraunces Soft (headlines)
- **Shape** pills for controls, 24px cards, no hard corners
- **Voice** a thoughtful friend who has it handled: sentence case, specific, no slang

## What's here

| Path | What it is |
|---|---|
| [`GUIDELINES.md`](GUIDELINES.md) | The brand guide: logo and mascot, color (with measured contrast), type, shape, icons, motion, components, how to present the agent, accessibility |
| [`VOICE.md`](VOICE.md) | Voice and tone, the words we use, and a copy cookbook that rewrites real app strings |
| [`RESEARCH.md`](RESEARCH.md) | The Gen Z/Millennial research with sources, and what it changed |
| [`tokens/buddy-theme.css`](tokens/buddy-theme.css) | **Tailwind v4 drop-in theme** |
| [`tokens/class-map.md`](tokens/class-map.md) | Today's classes → brand tokens |
| [`assets/`](assets) | Logo, wordmark, app icon, mascot poses, friend blobs, huddle, doodle underline (SVG) |
| [`preview/index.html`](preview/index.html) | A visual tour of the whole system, styled by the real theme file. Open it in a browser with no build step, or see the [published preview](https://claude.ai/artifact/WFkMXdQFQJCgvWM1ze7par). Regenerate `preview/brand-data.js` with `build-assets.mjs` |
| [`scripts/contrast.mjs`](scripts/contrast.mjs) | WCAG check of every allowed color pairing (`node brand/scripts/contrast.mjs`) |
| [`scripts/build-assets.mjs`](scripts/build-assets.mjs) | Regenerates every SVG in `assets/` from one set of shapes |

## In the app

The brand is applied across `src/app`. The chat screen picks up the warm re-skin but still has to be moved to the semantic tokens.
- **Theme:** `src/app/globals.css` is a copy of `tokens/buddy-theme.css`. Edit the token file first, then copy it over.
- **Mascot:** `src/app/_components/buddy-avatar.tsx` renders the poses from `public/buddy/`. `scripts/build-assets.mjs` writes those files.
- **Friend colors:** `src/app/_components/friend-color.ts` gives each friend a stable pastel.

## Applying it to the app (original steps)

The theme should apply without touching a single component. This is verified at Tailwind-compile level only, so confirm it in the running app as the first check of that PR:

1. **Theme.** Replace the contents of `src/app/globals.css` with `brand/tokens/buddy-theme.css`. It keeps `@import "tailwindcss"`, aliases `bg-background`, and warms up every `neutral-*` class.
2. **Fonts.** In `src/app/layout.tsx`, swap Geist for:
   ```tsx
   import { Figtree, Fraunces } from "next/font/google";
   const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });
   const fraunces = Fraunces({ subsets: ["latin"], variable: "--font-fraunces", axes: ["SOFT", "WONK", "opsz"] });
   // <html lang="en" className={`${figtree.variable} ${fraunces.variable} h-full antialiased`}>
   ```
3. **Icon.** Copy `brand/assets/icon.svg` to `src/app/icon.svg` and delete `src/app/favicon.ico`.
4. **The coral moment.** Change the shared `primaryButton` (`_components/app-shell.tsx`) and the landing sign-in button to `bg-accent text-on-accent hover:bg-accent-hover font-semibold`. This single change is what makes the app feel like Buddy.
5. Then, as files are touched, migrate them with [`class-map.md`](tokens/class-map.md) and the voice cookbook.

> ⚠️ The theme is **light-only on purpose**. It binds Tailwind's `dark:` variant to a `.dark` class so OS dark mode can't paint dark panels over the cream. Keep that line until there's a real dark theme.

## Changing the brand

- **Colors:** edit `tokens/buddy-theme.css` **and** the palette in `scripts/contrast.mjs`, then run `node brand/scripts/contrast.mjs`. It exits 1 if an allowed pairing fails.
- **Mascot and logo:** edit `scripts/build-assets.mjs`, then run `node brand/scripts/build-assets.mjs`.

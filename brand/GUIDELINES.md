# Buddy brand guidelines

> **Buddy is the friend who always knows what's on and quietly sorts out the plan.**
> The look is a warm cream page, plenty of white space, one confident coral, and a small blob who does the legwork.

This guide covers how Buddy looks, moves and presents its agent. Copy and tone live in [VOICE.md](VOICE.md). The research behind each choice is in [RESEARCH.md](RESEARCH.md). The code is in [`tokens/buddy-theme.css`](tokens/buddy-theme.css).

---

## 1. Who we're for and what we stand for

**Audience:** Gen Z and Millennials (about 18–40) who want to see their friends more and hate the group-chat logistics. They're fluent in apps, allergic to corporate polish, and tired of loud feeds.

**Promise:** your Buddy finds things you'll love, checks with your friends' Buddies, finds a time and gets it on the calendar. You just say yes.

**Brand values**

| Value | Means | Doesn't mean |
|---|---|---|
| **Warm** | Cream, soft corners, a friendly face, kind words | Saccharine, babyish, exclamation marks everywhere |
| **Easy** | One clear next step per screen. Buddy does the work | Hidden options, or making people configure things |
| **Specific** | "Fri 7pm, 3 of 4 can make it" | "Exciting plans await!" |
| **Trustworthy** | Says what it did and what it needs. Privacy in plain words | Pretending to be a human. Overclaiming |
| **Playful, in small doses** | A wiggle, a sticker, a doodle underline | Confetti on every tap, memes, slang |

**Personality in one line:** a thoughtful friend who has it handled. Not a hype account and not a butler.

---

## 2. Logo & mascot

### The Buddy blob
Buddy is a soft, slightly lopsided coral blob with dot eyes, blush cheeks and a small smile. It is the logo, the app icon and the chat avatar. It is **abstract on purpose**: friendly without pretending to be a person (see §9).

| File | Use |
|---|---|
| `assets/buddy-mark.svg` | The logo mark (idle Buddy) |
| `assets/buddy-wordmark.svg` | The "buddy" wordmark: monoline, round-capped, drawn as strokes, so no font is needed |
| `assets/buddy-lockup.svg` | Mark and wordmark together. The default logo |
| `assets/icon.svg` | App icon and favicon source: Buddy on a cream squircle |
| `assets/icon-coral.svg` | Icon on a coral field, for dark backgrounds and maskable icons |
| `assets/buddy-{idle,thinking,found,happy}.svg` | Agent states (below) |
| `assets/friend-{butter,sky,mint,lilac}.svg` | Friends' Buddies |
| `assets/huddle.svg` | Two Buddies working out a plan (negotiation motif) |
| `assets/doodle-underline.svg` | Hand-drawn coral underline for display headlines |

All assets come from `scripts/build-assets.mjs`. Edit shapes or colors there, not in the SVGs.

### Poses = agent states
| Pose | When |
|---|---|
| **idle** | Default avatar, empty states, the greeting |
| **thinking** (eyes up, thought dots) | Buddy is searching, checking calendars or talking to other Buddies. Pair it with a status line ("Checking Luma for this weekend…") |
| **found** (wide eyes, sparkle) | Results arrived: event cards, a time that works |
| **happy** (^ ^ eyes, confetti) | A plan is confirmed, a friend said yes, onboarding is done |

### Friends' Buddies
Every connected friend's agent is **the same blob in their own pastel** (butter, sky, mint or lilac), assigned when they connect and stable from then on. Coral belongs only to *your* Buddy. In chat and plan views, color tells you whose agent is speaking.

### Wordmark rules
- The wordmark is lowercase **buddy**. In running text the product is always **Buddy**, capitalised.
- **Clear space:** at least the blob's eye-to-eye distance (about ⅕ of the mark's height) on every side.
- **Minimum size:** mark 20px, lockup 96px wide. Below 20px use `icon.svg`.
- **Colors:** an ink wordmark with a coral mark on cream or white. On coral or dark backgrounds, use `icon-coral.svg` or a cream wordmark.
- **Don't:** recolor the blob outside the brand palette, add a mouth that shows teeth, give it limbs or a human face, stretch it, put a gradient on it, outline it, or set the wordmark in a font.

---

## 3. Color

The page is cream, cards are white, words are warm ink, and coral marks the one thing to do next. Pastels belong to friends.

### Core palette
| Role | Token (Tailwind) | Hex | Notes |
|---|---|---|---|
| Canvas | `bg-canvas` | `#FFF8EE` | Every page background. A warm cream, in the same spirit as Pantone's 2026 "Cloud Dancer" white |
| Surface | `bg-surface` | `#FFFFFF` | Cards, inputs, sheets. **Always add a border or `shadow-card`**, because white on cream is only 1.05:1 |
| Sunken | `bg-sunken` | `#F7EEE2` | Buddy's chat bubble, soft panels, notices |
| Ink | `text-ink` | `#2A2420` | Body text, headings, dark buttons, the user's chat bubble |
| Ink muted | `text-ink-muted` | `#6E635A` | Secondary text, meta lines, captions |
| Ink soft | `text-ink-soft` | `#756A61` | Placeholders and loading text. It still meets 4.5:1, because placeholder text is text |
| Line | `border-line` | `#E8DED2` | Card hairlines and dividers (decorative) |
| Line strong | `border-line-strong` | `#998A7C` | Input, chip and checkbox borders (3:1, WCAG 1.4.11) |
| **Accent (coral)** | `bg-accent` | `#FF6B4A` | **The** primary action and Buddy's body. Text on it is always ink (`text-on-accent`) |
| Accent hover | `bg-accent-hover` | `#FF5733` | Hover and pressed state of the coral button |
| Accent deep | `text-accent-deep` | `#B8432A` | Links, the focus ring, accent text, small white-text badges |
| Accent tint | `bg-accent-tint` | `#FFE7DF` | Selected chip, highlighted row, "new" wash |

### Friend pastels (fills only, always ink text)
| Name | Fill | Tint (large areas) | Deep (marker outline) |
|---|---|---|---|
| Butter | `bg-friend-butter` `#FFD166` | `bg-friend-butter-tint` `#FFF3CC` | `border-friend-butter-deep` `#B07E00` |
| Sky | `bg-friend-sky` `#8EC5FF` | `bg-friend-sky-tint` `#E2F0FF` | `border-friend-sky-deep` `#3586D6` |
| Mint | `bg-friend-mint` `#9BE3BF` | `bg-friend-mint-tint` `#E1F6EB` | `border-friend-mint-deep` `#368E66` |
| Lilac | `bg-friend-lilac` `#C9B6FF` | `bg-friend-lilac-tint` `#EEE8FF` | `border-friend-lilac-deep` `#8467DB` |

A pastel on its own is too faint to find (mint is 1.49:1 on white). Any **small marker** that carries meaning, such as a calendar dot or a status pip, gets a 1px outline in the matching **deep** shade. Each deep shade reaches 3:1 on surface, canvas and sunken. Deep shades are for outlines only, never text.

### Status
| Role | Token | Hex |
|---|---|---|
| Success / Connected / You're in | `text-success` | `#2E7D4F` |
| Warning / Needs reconnect | `text-warning` | `#A35A00` |
| Error | `text-danger` | `#C2362B` |

Always pair a status color with a word or icon ("Connected", "✓ Going"). Color alone never carries meaning.

### Warm neutrals replace Tailwind's grey
`buddy-theme.css` redefines `neutral-50…950` as warm browns, so existing `neutral-*` classes re-skin automatically: `neutral-900` = ink, `neutral-500` = ink muted, `neutral-200` = line, `neutral-300` = line strong, `neutral-100` = sunken. New code should prefer the semantic names above.

### Color proportions
About **70% cream, 20% white, 7% ink, 3% coral and pastels**. If a screen has more than one coral *button*, one of them is wrong.

### One primary button
- **Primary = coral fill + ink label** (`bg-accent text-on-accent`). One per screen, for the next step.
- **Secondary = ink outline** on cream or white (`border border-ink text-ink`).
- **Dark = ink fill + white label** (`bg-ink text-white`) for heavy confirmations inside sheets, such as "Buy tickets" handing off to a site. Use it sparingly.
- **Never white text on coral.** It's 2.8:1 and fails WCAG. Deep coral is for links and focus, not a second button style.

### Measured contrast
Generated by `node brand/scripts/contrast.mjs --md`. Re-run it after any color change.

| Foreground | Background | Use | Ratio | Needs | Verdict |
|---|---|---|---|---|---|
| `ink` #2A2420 | `canvas` #FFF8EE | Body text on the page | 14.52:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `surface` #FFFFFF | Body text on cards | 15.31:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `sunken` #F7EEE2 | Buddy chat bubble | 13.33:1 | 4.5:1 | ✅ allowed |
| `inkMuted` #6E635A | `canvas` #FFF8EE | Secondary text on the page | 5.54:1 | 4.5:1 | ✅ allowed |
| `inkMuted` #6E635A | `surface` #FFFFFF | Secondary text on cards | 5.84:1 | 4.5:1 | ✅ allowed |
| `inkMuted` #6E635A | `sunken` #F7EEE2 | Secondary text in Buddy bubble | 5.09:1 | 4.5:1 | ✅ allowed |
| `inkSoft` #756A61 | `canvas` #FFF8EE | Placeholder / loading text on page | 4.99:1 | 4.5:1 | ✅ allowed |
| `inkSoft` #756A61 | `surface` #FFFFFF | Placeholder in inputs | 5.26:1 | 4.5:1 | ✅ allowed |
| `inkSoft` #756A61 | `sunken` #F7EEE2 | Loading text in Buddy bubble | 4.58:1 | 4.5:1 | ✅ allowed |
| `surface` #FFFFFF | `ink` #2A2420 | White text on dark (ink) button / user bubble | 15.31:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `coral` #FF6B4A | Primary CTA label (coral button) | 5.43:1 | 4.5:1 | ✅ allowed |
| `surface` #FFFFFF | `coral` #FF6B4A | White on coral — DON'T | 2.82:1 | 4.5:1 | 🚫 don't |
| `surface` #FFFFFF | `coralDeep` #B8432A | White on deep coral (badge, small tag) | 5.42:1 | 4.5:1 | ✅ allowed |
| `coralDeep` #B8432A | `canvas` #FFF8EE | Links / accent text on page | 5.14:1 | 4.5:1 | ✅ allowed |
| `coralDeep` #B8432A | `surface` #FFFFFF | Links / accent text on cards | 5.42:1 | 4.5:1 | ✅ allowed |
| `coralDeep` #B8432A | `coralTint` #FFE7DF | Accent text on selected chip | 4.58:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `coralTint` #FFE7DF | Ink on selected chip | 12.94:1 | 4.5:1 | ✅ allowed |
| `coral` #FF6B4A | `canvas` #FFF8EE | Coral as text/icon on cream — DON'T (decorative only) | 2.67:1 | 3:1 | 🚫 don't |
| `ink` #2A2420 | `butter` #FFD166 | Ink on butter | 10.62:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `sky` #8EC5FF | Ink on sky | 8.44:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `mint` #9BE3BF | Ink on mint | 10.30:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `lilac` #C9B6FF | Ink on lilac | 8.47:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `butterTint` #FFF3CC | Ink on butter tint | 13.81:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `skyTint` #E2F0FF | Ink on sky tint | 13.23:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `mintTint` #E1F6EB | Ink on mint tint | 13.55:1 | 4.5:1 | ✅ allowed |
| `ink` #2A2420 | `lilacTint` #EEE8FF | Ink on lilac tint | 12.85:1 | 4.5:1 | ✅ allowed |
| `inkMuted` #6E635A | `mintTint` #E1F6EB | Muted on mint tint (calendar plan card) | 5.17:1 | 4.5:1 | ✅ allowed |
| `inkMuted` #6E635A | `lilacTint` #EEE8FF | Muted on lilac tint (suggested card) | 4.90:1 | 4.5:1 | ✅ allowed |
| `inkMuted` #6E635A | `butter` #FFD166 | Muted on full pastel — DON'T | 4.05:1 | 4.5:1 | 🚫 don't |
| `inkMuted` #6E635A | `sky` #8EC5FF | Muted on full pastel — DON'T | 3.22:1 | 4.5:1 | 🚫 don't |
| `success` #2E7D4F | `canvas` #FFF8EE | Connected / success text | 4.78:1 | 4.5:1 | ✅ allowed |
| `success` #2E7D4F | `surface` #FFFFFF | Success text on card | 5.05:1 | 4.5:1 | ✅ allowed |
| `warning` #A35A00 | `canvas` #FFF8EE | Needs reconnect | 4.95:1 | 4.5:1 | ✅ allowed |
| `warning` #A35A00 | `surface` #FFFFFF | Warning text on card | 5.22:1 | 4.5:1 | ✅ allowed |
| `danger` #C2362B | `canvas` #FFF8EE | Error text | 5.16:1 | 4.5:1 | ✅ allowed |
| `danger` #C2362B | `surface` #FFFFFF | Error text on card | 5.45:1 | 4.5:1 | ✅ allowed |
| `lineStrong` #998A7C | `canvas` #FFF8EE | Input/chip border on page | 3.17:1 | 3:1 | ✅ allowed |
| `lineStrong` #998A7C | `surface` #FFFFFF | Input border inside a card | 3.34:1 | 3:1 | ✅ allowed |
| `coralDeep` #B8432A | `canvas` #FFF8EE | Focus ring on page | 5.14:1 | 3:1 | ✅ allowed |
| `coralDeep` #B8432A | `surface` #FFFFFF | Focus ring on card | 5.42:1 | 3:1 | ✅ allowed |
| `inkMuted` #6E635A | `line` #E8DED2 | Muted text on a line-colored fill — DON'T (use sunken) | 4.40:1 | 4.5:1 | 🚫 don't |
| `line` #E8DED2 | `canvas` #FFF8EE | Hairline — decorative only, never a field border | 1.26:1 | 3:1 | 🚫 don't |
| `surface` #FFFFFF | `canvas` #FFF8EE | White card on cream — needs a border or shadow | 1.05:1 | 3:1 | 🚫 don't |
| `mocha` #A47864 | `canvas` #FFF8EE | Mocha text — DON'T | 3.65:1 | 4.5:1 | 🚫 don't |
| `mint` #9BE3BF | `surface` #FFFFFF | Pastel dot with no outline — DON'T (use the -deep outline) | 1.49:1 | 3:1 | 🚫 don't |
| `butterDeep` #B07E00 | `surface` #FFFFFF | Pastel marker outline on a card / calendar cell | 3.60:1 | 3:1 | ✅ allowed |
| `butterDeep` #B07E00 | `sunken` #F7EEE2 | Pastel marker outline on a selected cell | 3.14:1 | 3:1 | ✅ allowed |
| `butterDeep` #B07E00 | `canvas` #FFF8EE | Pastel marker outline on the page | 3.42:1 | 3:1 | ✅ allowed |
| `skyDeep` #3586D6 | `surface` #FFFFFF | Pastel marker outline on a card / calendar cell | 3.80:1 | 3:1 | ✅ allowed |
| `skyDeep` #3586D6 | `sunken` #F7EEE2 | Pastel marker outline on a selected cell | 3.30:1 | 3:1 | ✅ allowed |
| `skyDeep` #3586D6 | `canvas` #FFF8EE | Pastel marker outline on the page | 3.60:1 | 3:1 | ✅ allowed |
| `mintDeep` #368E66 | `surface` #FFFFFF | Pastel marker outline on a card / calendar cell | 4.02:1 | 3:1 | ✅ allowed |
| `mintDeep` #368E66 | `sunken` #F7EEE2 | Pastel marker outline on a selected cell | 3.50:1 | 3:1 | ✅ allowed |
| `mintDeep` #368E66 | `canvas` #FFF8EE | Pastel marker outline on the page | 3.82:1 | 3:1 | ✅ allowed |
| `lilacDeep` #8467DB | `surface` #FFFFFF | Pastel marker outline on a card / calendar cell | 4.25:1 | 3:1 | ✅ allowed |
| `lilacDeep` #8467DB | `sunken` #F7EEE2 | Pastel marker outline on a selected cell | 3.70:1 | 3:1 | ✅ allowed |
| `lilacDeep` #8467DB | `canvas` #FFF8EE | Pastel marker outline on the page | 4.03:1 | 3:1 | ✅ allowed |

Tailwind's own status colors still in the app also pass on cream: `green-700` 4.76, `red-600` 4.58, `amber-700` 4.76, `emerald-700` 5.20, `violet-700` 6.74.

**The rules the numbers give us:**
- On full-strength pastels, use **ink only**, because muted text fails. Use tints when a card needs secondary text.
- A small pastel marker needs its **deep** outline to be seen.

---

## 4. Typography

| Role | Font | Settings |
|---|---|---|
| UI and body | **Figtree** (Google Fonts, variable 300–900) | 400 body, 500 labels and emphasis, 600 buttons and card titles, 700 rarely |
| Display | **Fraunces** (Google Fonts, variable, axes `SOFT` `WONK` `opsz`) | 600, `SOFT 100`, `WONK 1`, `-0.02em` tracking. Class: `font-display-soft` |

Figtree is geometric, open and friendly without looking childish. Fraunces is a soft, slightly wonky serif that gives headlines a warm, human voice, much like Luma's use of Recoleta. **Fraunces is for headlines only**: page titles, the greeting, empty-state lines, a confirmed plan's name. Never use it for UI labels, buttons or body text.

### Scale (mobile first)
| Token | Size / line-height | Font | Use |
|---|---|---|---|
| Display | 40/44 (`text-4xl`), 48/52 at `sm:` | Fraunces 600 | Landing hero, "You're in." |
| Title | 30/36 (`text-3xl`) | Fraunces 600 | Page titles (Chat, Calendar, Profile) |
| Heading | 18/28 (`text-lg`) | Figtree 600 | Section headings, card titles |
| Body | 16/24 (`text-base`) | Figtree 400 | Chat messages, paragraphs |
| Small | 14/20 (`text-sm`) | Figtree 400/500 | Meta lines, chips, buttons, most UI |
| Tiny | 12/16 (`text-xs`) | Figtree 500 | Badges and timestamps only. Never below 12px |

- **Sentence case everywhere**: buttons, headings, tabs. Never ALL CAPS and no tracked-out eyebrows.
- Keep lines under about 65 characters. Use `text-wrap: balance` on titles.
- Use numerals for times, prices and counts ("Fri 7pm · $18 · 3 going"). Apply `tabular-nums` in lists of times.

### Loading the fonts (Next 16.5)
```tsx
// src/app/layout.tsx
import { Figtree, Fraunces } from "next/font/google";
const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });
const fraunces = Fraunces({ subsets: ["latin"], variable: "--font-fraunces", axes: ["SOFT", "WONK", "opsz"] });
// <html className={`${figtree.variable} ${fraunces.variable} h-full antialiased`}>
```

---

## 5. Shape, space & depth

- **Corners are round.** Controls (buttons, inputs, chips, avatars) use `rounded-full`. Cards and sheets use `rounded-card` (24px). Chat bubbles use `rounded-bubble` (20px) with one 6px "tail" corner (`rounded-tl-md` for Buddy, `rounded-tr-md` for you). Thumbnails use `rounded-xl`. Nothing is square.
- **Spacing**: a 4px base. Page `px-4`, `max-w-2xl` and centered. Card padding `p-4` or `p-5`. Gaps `gap-2` inside, `gap-3` between siblings, `gap-6` between sections. Leave generous air: when in doubt, add space, not lines.
- **Depth**: borders first, then shadow.
  - Cards: `bg-surface border border-line` **or** `shadow-card`, not both.
  - Popovers, sheets and the composer: `shadow-pop`.
  - Sticker accents (a selected event, a confirmed-plan ticket): `shadow-sticker`, a hard 2–3px ink offset, used at most once per screen.
- **Tap targets**: at least 44×44px. Buttons are `px-5 py-3`.

---

## 6. Iconography, emoji & imagery

- **Icons**: simple outline icons drawn in the same style as the current bottom nav. 24px grid, `currentColor`, round caps and joins, 1.5px stroke inactive and 2px active. If a library is added, use **Lucide** (it matches). Don't mix icon sets.
- **Emoji are labels, not jokes.** Use them to tag event types, one per card: 🎶 music, 🍜 food, 🎉 party, 🎨 art, 🏃 active, 🎬 film, ☕ chill, 🧑‍💻 tech. Never use a reaction emoji in Buddy's copy (no 😂, 😭 or 💀), because their meaning differs by generation.
- **Photos**: event covers and artist images as supplied, always `rounded-xl` with `object-cover`. Never add filters.
- **Illustration**: only the Buddy blobs plus small hand-drawn accents (the doodle underline, sparkles, tape). Keep it flat, with ink outlines no thicker than 2px. No stock illustrations of "diverse people high-fiving".

---

## 7. Motion

Motion shows that **Buddy is working** and that **something changed**. Nothing moves just to decorate.

| Token | Value | Use |
|---|---|---|
| `animate-blob-wiggle` | 1.6s × 3 (4.8s) | Buddy avatar when a step starts (searching, a tool call, asking another Buddy). Re-apply it on the next step; the status text carries progress in between |
| `animate-blob-breathe` | 3.2s, once | Idle avatar arriving on the greeting or an empty state (optional) |
| `animate-pop-in` | 320ms, `ease-squish` | New chat bubbles and result cards arriving |
| `ease-squish` | `cubic-bezier(.34,1.56,.64,1)` | Button press, chip select, RSVP |
| `ease-out-soft` | `cubic-bezier(.22,1,.36,1)` | Sheets, page transitions |

- **Button press**: `active:scale-[0.97]` with `transition-transform duration-150 ease-squish`.
- **Confirmation**: when a plan is booked, a one-time confetti burst in the four pastels plus the happy pose. Once, never on every tap.
- **Nothing loops forever.** Auto-playing motion stops within 5 seconds (WCAG 2.2.2, Pause, Stop, Hide). The animation tokens are finite on purpose.
- **Reduced motion**: `buddy-theme.css` turns off all animation under `prefers-reduced-motion`. Don't fight it.

---

## 8. Components

The class recipes below use semantic tokens. [`tokens/class-map.md`](tokens/class-map.md) maps today's classes to these.

**Buttons**
```html
<button class="rounded-full bg-accent px-5 py-3 text-sm font-semibold text-on-accent hover:bg-accent-hover active:scale-[0.97] transition disabled:opacity-40">Find me something</button>
<button class="rounded-full border border-ink px-5 py-3 text-sm font-semibold text-ink hover:bg-sunken">Not now</button>
```

**Input** (and the chat composer)
```html
<input class="w-full rounded-full border border-line-strong bg-surface px-4 py-3 text-base placeholder:text-ink-soft focus:border-accent-deep focus:outline-none" placeholder="Ask Buddy anything…">
```

**Chips**: interests and suggestions
- Default: `rounded-full border border-line-strong bg-surface px-3 py-1 text-sm`.
- Selected: `bg-accent-tint border-accent-deep text-ink`.
- Suggestion pills in chat use the default chip with a leading emoji label.

**Chat bubbles**
- **Buddy**: left-aligned, with a 28px Buddy avatar beside the first bubble of each turn. `rounded-bubble rounded-tl-md bg-sunken px-4 py-3 text-ink`.
- **You**: right-aligned. `rounded-bubble rounded-tr-md bg-ink px-4 py-3 text-white`.
- **Status line** (while working): a small `text-sm text-ink-muted` line next to the wiggling thinking avatar, saying what is happening in plain words: "Checking Luma for this weekend…", then "Asking Maya's Buddy about Friday…". Stream text as it's built, but tool progress always shows as a status line, not chat text.
- **Friend's Buddy** (in plan threads): same as Buddy's bubble but `bg-friend-{color}-tint` with their colored avatar and name ("Maya's Buddy").

**Event card** (result card)
- `rounded-card bg-surface border border-line p-3` with a 64–80px `rounded-xl` cover on the left.
- Then an emoji label and title (`font-semibold`).
- Then a meta line `text-sm text-ink-muted`: "Sat 8pm · The Chapel · $25".
- Then a "View on Luma ↗" link in `text-accent-deep`.
- Primary action (coral) only when it's the screen's main step.
- A "Buddy pick" sticker on the top match: `bg-friend-butter rounded-full px-2 text-xs font-semibold shadow-sticker rotate-[-4deg]`.

**Friend Card**
- `rounded-card bg-surface shadow-card p-5`, with the friend's pastel as a 6px top band or as the avatar ring.
- Third-person summary in body text, then interest chips.
- Privacy footnote in `text-xs text-ink-muted`: "This is all their Buddy shares."

**Ticket-stub plan card** (confirmed plan)
- A white card with a dashed `border-line-strong` divider and two half-circle notches cut at the divider (radial-gradient mask).
- Left: date block in Fraunces. Right: title, who's going (friend avatars in their pastels) and the location.
- Happy Buddy in the corner and `shadow-sticker`.

**Bottom nav**
- `bg-surface/90 backdrop-blur border-t border-line`.
- Active tab is `text-ink` with a 2px stroke and a 4px coral dot under the icon. Inactive is `text-ink-muted` at 1.5px.

**Notice / empty state**
- `rounded-card bg-sunken p-4 text-sm`.
- Empty states get the idle Buddy at 64px and one Fraunces line ("Nothing on the calendar yet."), then one sentence and one action.

**Calendar kinds** (matches `src/app/calendar/view.ts`)
- Google event: `bg-surface border-line`.
- Buddy plan: `bg-friend-mint-tint border-friend-mint` with a "Buddy plan" tag.
- Suggested: `bg-friend-lilac-tint border-dashed border-friend-lilac` with a "Suggested" tag.
- Phone dots (8px): plan is mint with a `friend-mint-deep` outline, Suggested is lilac tint with a `friend-lilac-deep` outline, and Google is `ink-muted`.
- Today: a filled coral circle with ink numerals.

---

## 9. Presenting the agent

Buddy is an AI agent, and people should never wonder about that.

1. **Always identifiable.** Buddy's messages carry the blob avatar. A friend's agent is always labeled "Maya's Buddy", never just "Maya". Anything an agent drafted for a human to send says so.
2. **Show the work, briefly.** Status lines say what's happening ("Checked 3 calendars → Fri 7pm works for everyone"). Results arrive as **cards** (events, time options, a plan) rather than walls of chat text.
3. **No flattery, no filler.** Skip "Great question!" and "Love that!". Buddy says what it found.
4. **Honest about limits.** "I can't buy tickets. Here's the link." The human always taps buy.
5. **Personality comes from the blob**, through its poses and motion, not from fake-human chatter.
6. **Privacy is visible.** Whenever information crosses to another agent, say what is shared ("Maya's Buddy only sees your Friend Card and when you're free").

---

## 10. Accessibility checklist

- [ ] Text meets 4.5:1, and UI borders, icons and focus meet 3:1. Run `scripts/contrast.mjs` after any color change.
- [ ] There is never white text on coral, and never muted text on full-strength pastels.
- [ ] Every interactive element shows the deep-coral `:focus-visible` ring (global in the theme).
- [ ] Tap targets are at least 44×44px. Inputs are 16px or larger so iOS doesn't zoom.
- [ ] Status is never shown by color alone (add a word or icon).
- [ ] Animations respect `prefers-reduced-motion` (global in the theme), and none auto-plays for more than 5s.
- [ ] Mascot images have `alt` ("Buddy") or `aria-hidden` when they're decorative beside a name.
- [ ] Light theme only for now: the theme binds `dark:` to a `.dark` class so OS dark mode doesn't paint dark panels on cream. A real dark theme ("Buddy at night") is future work.

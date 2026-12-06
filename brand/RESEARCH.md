# Research notes: designing for Gen Z & Millennials (Dec 2026)

This is the research behind the Buddy brand. Sources are linked inline.

> **Caveat:** hex values for Partiful, Luma, Headspace, Arc, Airbnb and BeReal come from third-party sites (Mobbin, Refero, Kombai and similar) and often conflict. Only Duolingo's Feather Green and Luma's use of Recoleta come from the brands' own guides.

## What the research changed in our brand

| Finding | Decision |
|---|---|
| Pantone's 2026 Color of the Year is **Cloud Dancer**, a soft white chosen as a reaction to overstimulation. 2025 was Mocha Mousse, a warm brown. | A warm cream canvas `#FFF8EE` with white cards. Mocha is kept as a decorative-only color. |
| Trend sources split between calm palettes and "dopamine-bright" handmade looks. | A calm base plus *small* bright moments: one coral and four pastel "stickers". |
| Lowercase reads warm to Gen Z but careless to some older readers. | **Sentence case** by default. Lowercase only in tiny playful spots. |
| "Best-friend voice" is everywhere. Imitating youth slang reads as mockery. Partiful's self-aware voice is its moat. | Be specific and calm, never use slang ([VOICE.md](VOICE.md)). |
| Emoji meanings differ by generation (😂 vs 😭). | Emoji only as event-type labels. |
| A bright coral is 2.8:1 with white text and fails WCAG. | Primary button = coral + **ink** text. Deep coral `#B8432A` for links and focus. |
| Pastels fail as text, and even muted text on them is borderline. | Pastels are fills only, with ink text. Tints for larger areas. |
| White on cream is about 1.05:1. | White cards always get a border or `shadow-card`. |
| Abstract avatars beat human-looking ones for AI. Show state with motion. Always label the agent. Cut flattery (NN/g, Shape of AI). | The blob mascot with state poses, "Maya's Buddy" labels, status lines and result cards. |
| Handmade, sticker and scrapbook styles signal "a human made this" when so much is AI-made. | Sticker badges, a ticket-stub plan card and doodle underlines, all in small doses. |
| Tailwind v4 best practice: raw tokens in `@theme`, semantic tokens in `@theme inline`, named by role. | `tokens/buddy-theme.css` is built that way. |

## 1. Visual trends 2025–2026

- **Color.** Pantone 2025 was Mocha Mousse, about #A47864 ([Dezeen](https://www.dezeen.com/2024/12/05/mocha-mousse-pantone-colour-of-the-year-2025/)). Pantone 2026 is **Cloud Dancer (11-4201)**, a "billowy white" picked as a reaction to overstimulation ([Pantone](https://www.pantone.com/articles/press-releases/pantone-announces-color-of-the-year-2026-cloud-dancer), [Dezeen](https://www.dezeen.com/2025/12/04/lofty-white-cloud-dancer-pantone-colour-of-the-year-2026/)). It is the first white pick since 1999 ([iHeart](https://alt987fm.iheart.com/content/2025-12-04-pantone-names-its-2026-color-of-the-year)). Trend writers are split between calmer tones ([Picsart](https://picsart.com/blog/design-trends-2026/)) and "dopamine-bright" handmade looks ([Pixlr](https://pixlr.com/blog/handmade-scrapbooked-and-dopamine-bright-the-design-trend-bringing-back-the-human-touch/)).
- **Typography.** Type with personality is a 2026 theme ([Adobe](https://www.adobe.com/express/learn/blog/graphic-design-trends-2026), [Screaming Frog](https://www.screamingfrog.co.uk/blog/design-trends-shaping-2026/)). Rounded fonts look childish at heavy weights, so stay at medium weights ([MadeGood](https://madegooddesigns.com/rounded-fonts/)).
- **Illustration and authenticity.** Naive, scrapbook and sticker styles read as human-made when so many visuals are AI-made ([DesignRush](https://www.designrush.com/best-designs/print/trends/naive-design-trend-2026), [Creative Bloq](https://www.creativebloq.com/design/why-its-time-to-embrace-imperfect-design), [Shopify](https://www.shopify.com/blog/graphic-design-trends), [daisyUI trends](https://trends.daisyui.com/playful-illustrated-ui/)). Retro deliberately avoids a "gamified, teen-targeted feel" ([TechCrunch](https://techcrunch.com/2023/07/07/retro-is-a-deeply-personal-photo-journaling-app-for-close-friends/)).

## 2. Tone of voice

- **Lowercase** "instils warmth" while uppercase "reads as competence" ([Creative Bloq](https://www.creativebloq.com/design/fonts-typography/whats-driving-the-lowercase-aesthetic-trend)). A linguist reads it as calm conversation ([Upworthy](https://www.upworthy.com/gen-z-calls-capital-letters-too-intense-a-linguist-thinks-theyre-right/)). Some older readers see it as careless ([GenHQ](https://genhq.com/why-gen-z-is-skipping-capital-letters-and-what-it-means-for-communication-across-generations/)).
- **Cringe.** Brands copying youth slang come across as mocking it. Specificity and creativity work better ([Inside Retail](https://insideretail.asia/2025/03/12/how-brands-can-connect-with-gen-z-without-sounding-cringe/)).
- **Partiful.** Its humorous, self-aware voice is credited as its main edge with Gen Z ([NBC](https://www.nbcnewyork.com/news/business/money-report/meet-partiful-the-gen-z-party-planning-staple-thats-taking-on-apple/6231135/), [NoGood](https://nogood.io/blog/partiful-marketing-strategy/)).
- **Emoji.** In a UCLA study, Gen X used 😂 for laughter in 55% of answers and Gen Z used 😭 in 42% ([UCLA](https://languagedlife.ucla.edu/tag/humor/), [Axios](https://www.axios.com/2025/08/09/smiley-emoji-gen-z)). Slang emoji go stale fast ([Spectator](https://spectator.com/article/changing-emoji-trends-society/?edition=us)).

## 3. Comparable products

| Product | Palette (unofficial unless noted) | Type | What we took |
|---|---|---|---|
| Partiful | Dark violet #2F0E6A, lavender, neon accents ([Mobbin](https://mobbin.com/colors/brand/partiful)) | Playful grotesk | Voice is the moat. We didn't take its dark, loud palette |
| Luma | Mostly black, white and gray. Gradient on the logo ([Refero](https://styles.refero.design/style/325ab18a-72a5-4ff3-8823-eed4d8bceef0)) | **Recoleta** (official, [style guide](https://luma.com/style-guide/text)) | A soft serif for headlines. Our equivalent is Fraunces |
| Howbout | Teal, user-chosen colors ([App Store](https://apps.apple.com/us/app/id1477248221)) | — | Per-person colors become our friend pastels |
| Headspace | Orange around #F47D31, cream #FFF8EC, ink #2D2C2B ([Kombai](https://kombai.com/examples/design-systems/headspace-kombai)) | Apercu | **Closest analog**: cream, a warm accent and blob characters |
| Duolingo | Feather Green #58CC02 ([official](https://design.duolingo.com/identity/color)) | Feather Bold, DIN Rounded | A mascot built from simple shapes, which drives the palette |
| Airbnb | Rausch #FF385C, ink #222 | Cereal ([AIGA](https://eyeondesign.aiga.org/airbnbs-new-typeface-is-a-case-study-in-unified-accessible-design/)) | Warm accent and lots of white space |
| Arc | Cream #FFFCEC with royal blue ([open-design](https://open-design.ai/systems/arc/)) | Marlin | Cream with one bold accent works |
| Notion | Monochrome | — | Loose hand-drawn illustration ([BUCK](https://buck.co/work/notion-faces)) |
| Geneva | Green, blue, daisy | Expansive | Stickers that echo the UI ([Sanctuary Computer](https://www.sanctuary.computer/work/geneva)) |
| BeReal | Black, white, yellow ([Mobbin](https://mobbin.com/colors/brand/bereal)) | — | Rawness. Not our direction |
| Timeleft | — | — | Copy that lowers the pressure ("This is how strangers become friends") ([site](https://timeleft.com/)) |

## 4. Fonts considered

- **Figtree**, chosen for UI. Geometric and approachable, built for apps ([Google Fonts](https://fonts.google.com/specimen/Figtree/about)).
- **Fraunces**, chosen for display. Variable "soft, wonky" serif with `SOFT`, `WONK` and `opsz` axes ([Google Design](https://design.google/library/wonky-goofy-fraunces-typeface/)). In the same space as Luma's Recoleta.
- Not chosen:
  - Nunito: fully rounded, and drifts childish.
  - General Sans and Satoshi: Fontshare licenses need checking ([Fontshare](https://www.fontshare.com/)).
  - Bricolage Grotesque: party energy, but very widely used right now.
- Both chosen fonts are in Next 16.5's bundled `next/font/google` data, so they're self-hosted at build with no request to Google at runtime.

## 5. Accessibility on cream

- WCAG wants 4.5:1 for body text, and 3:1 for large text and UI components ([W3C](https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum), [WebAIM](https://webaim.org/articles/contrast/)).
- Pastels and mocha fail as text. White on coral fails. Cream-on-white edges are invisible. Our measured numbers are in [GUIDELINES.md §3](GUIDELINES.md#measured-contrast).

## 6. Tokens & brand-guide conventions

- Two token layers in Tailwind v4, raw in `@theme` and semantic in `@theme inline`, named by role ([Tailwind docs](https://tailwindcss.com/docs/theme), [camoa guide](https://camoa.github.io/dev-guides/design-systems/tailwind-tokens/tailwind-v4-token-architecture)).
- We deliberately **don't** use `--*: initial`, because the app and other branches still use the default `green`, `red`, `amber`, `emerald` and `violet` colors.
- A brand guide typically covers mission, logo, color, type, voice, imagery, motion and accessibility ([Shopify](https://www.shopify.com/blog/brand-guidelines), [Frontify](https://www.frontify.com/en/new-dimension-of-brand-guidelines)). For an AI product we added an agent persona section and a copy cookbook.

## 7. Presenting an AI agent

- Prefer abstract brand shapes over realistic faces. Use motion and glow for state. Label the AI ([Shape of AI](https://www.shapeof.ai/patterns/avatar)).
- Don't over-humanise. Cut flattery and filler. Describe what's happening ([NN/g](https://nngroup.com/articles/humanizing-ai)). Make agents identifiable ([Salesforce](https://www.salesforce.com/blog/ai-agent-design/)). NN/g allows a light persona for relational products, and Buddy is one.
- A secondary summary of a CHI 2025 paper argues that word-by-word streaming can work as an engagement pattern. We couldn't verify the original. Buddy keeps streaming as shipped and adds **status lines plus result cards** so tool work stays legible.

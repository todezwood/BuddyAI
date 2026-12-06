# Class map: today's classes → Buddy tokens

**Step 1 (no component edits):** swap in `buddy-theme.css` and the fonts. The warm `neutral-*` override re-skins everything below automatically, and `dark:` classes stop firing.

**Step 2 (as you touch files):** move to the semantic names so intent is explicit. Delete the `dark:` classes as you go; the theme is light-only.

| Today (main) | Becomes | Notes |
|---|---|---|
| `bg-background` | `bg-canvas` | `bg-background` still works (aliased) |
| `text-neutral-900` | `text-ink` | |
| `text-neutral-500`, `text-neutral-600` | `text-ink-muted` | 42 uses of 500 |
| `text-neutral-400` (loading bubble) | `text-ink-soft` | Loading and placeholder text (4.5:1) |
| `border-neutral-200`, `divide-neutral-200` | `border-line`, `divide-line` | Cards and dividers |
| `border-neutral-300` (inputs, chips) | `border-line-strong` | |
| `focus:border-neutral-900` | `focus:border-accent-deep` | The global `:focus-visible` ring also applies |
| `bg-neutral-100` (Buddy bubble, soft panels) | `bg-sunken` | |
| `bg-neutral-200`, `hover:bg-neutral-200` | `bg-line`, `hover:bg-sunken` | Today only avatar placeholders. Never put muted text on `bg-line` (4.4:1); use `bg-sunken` |
| `bg-neutral-900 text-white hover:bg-neutral-700` **primary button** (`primaryButton` in `_components/app-shell.tsx`, `button` in `music/page.tsx`, landing sign-in) | `bg-accent text-on-accent hover:bg-accent-hover font-semibold` | **The one change that makes it feel like Buddy.** Keep ink for the user's chat bubble |
| `bg-neutral-900 text-white` (user chat bubble) | `bg-ink text-white` | |
| `rounded-2xl` (cards) | `rounded-card` | 16px → 24px |
| `rounded-2xl rounded-tl-sm` / `rounded-tr-sm` (bubbles) | `rounded-bubble rounded-tl-md` / `rounded-tr-md` | |
| `text-green-700` (Connected, success) | `text-success` | |
| `text-red-600` (errors) | `text-danger` | |
| `text-amber-700` (Needs reconnect, calendar branch) | `text-warning` | |
| `underline` links | `text-accent-deep underline underline-offset-2` | |
| `bg-white/90 backdrop-blur` (bottom nav) | `bg-surface/90 backdrop-blur border-t border-line` | |
| `text-3xl font-semibold tracking-tight` (page titles) | `font-display-soft text-3xl font-semibold` | |
| `text-4xl font-semibold tracking-tight` (landing "Buddy") | The lockup SVG + `font-display-soft text-4xl` headline | |
| Any `dark:*` | delete | Inert under the theme |

## Calendar branch (`feat/calendar-profile`, `src/app/calendar/view.ts` `KIND_STYLES`)

| Kind | Today | Becomes |
|---|---|---|
| google | neutral | `bg-surface border-line` |
| plan | `bg-emerald-50/60 border-emerald-300`, chip `bg-emerald-100` | `bg-friend-mint-tint border-friend-mint`, chip `bg-friend-mint` |
| suggested | violet, dashed | `bg-friend-lilac-tint border-dashed border-friend-lilac`, chip `bg-friend-lilac` |
| today marker | filled dark circle | `bg-accent text-on-accent` |

## App icon

Copy `brand/assets/icon.svg` to `src/app/icon.svg` and delete `src/app/favicon.ico`. Next 16.5 serves `app/icon.svg` automatically (`docs/app/api-reference/file-conventions/metadata/app-icons.md`).

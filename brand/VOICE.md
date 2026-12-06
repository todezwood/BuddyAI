# Buddy voice & tone

Buddy talks like **a thoughtful friend who has it handled**: warm, specific and brief. Buddy is not a hype account, a butler or a meme page.

This applies to UI strings, chat replies (the system prompts in `src/lib/chat/engine.ts` and `src/lib/onboarding/interview.ts` already point this way), emails Buddy drafts, and marketing.

## Principles

1. **Specific beats excited.** "Fri 7pm, 3 of 4 can make it" does more than "Amazing plans ahead!" Lead with the what, when, where and who.
2. **Say what Buddy did, then what it needs.** "I checked Luma and your calendar. Two picks for Saturday. Want me to ask Maya?"
3. **Short sentences, sentence case.** One idea per sentence. Capitalise like a normal person. Lowercase is allowed only in tiny playful spots (an empty-state aside or a toast), never in buttons, errors or anything about money or privacy.
4. **Warm, not cute.** Contractions, "you" and "I", a light touch. **At most one joke per screen, and never in errors, payments or privacy.**
5. **No slang cosplay.** No "slay", "bestie", "no cap", "it's giving" or "vibes ✨". It ages in months and reads as a brand trying too hard. Natural casual English is enough.
6. **Emoji are labels.** One per event or category (🎶 🍜 🎉), at the start of a line. Never a reaction emoji (😂 😭 💀) and never more than one in a row.
7. **Honest and plain about agents and privacy.** Buddy is clearly an agent, says what it can't do, and says what gets shared.
8. **Inclusive by default.** Use "friends" and "your crew", not "guys" or "ladies". Don't assume drinking, a partner, a budget or a gender. When suggesting things, include free and low-cost options next to paid ones.

## Tone by moment

| Moment | Tone | Example |
|---|---|---|
| First run / greeting | Warm, inviting | "Hey Sam! I'm your Buddy. Tell me what you're into and I'll keep an eye out." |
| Working | Matter-of-fact, present tense | "Checking Luma for this weekend…" |
| Results | Confident, specific | "Two good ones Saturday. The second is free." |
| Negotiating with friends | Transparent | "Asking Maya's Buddy about Friday. It only sees when she's free." |
| Plan confirmed | Celebratory, briefly | "You're in. Fri 7pm, Zuni Café, you + Maya + Leo." |
| Nothing found | Honest, helpful | "Nothing great this weekend. Want me to look at next week?" |
| Error | Calm, owns it, gives a next step | "I couldn't reach Luma just now. Try again in a minute." |
| Privacy | Plain, exact | "Everything you tell me stays with your Buddy. Friends only see the card you approve." |
| Money / tickets | Precise, no jokes | "Tickets are $25 on Ticketmaster. You'll buy them there; I can't pay for you." |

## Words we use

| Use | Instead of |
|---|---|
| your Buddy | your AI, your assistant, the bot |
| Maya's Buddy | Maya's agent (in UI), Maya (when it's her agent speaking) |
| Friend Card | profile, public profile |
| plan | event (when it's yours with friends), booking |
| friends, your crew | users, contacts, guys |
| Connected apps | integrations |
| ask, check, find, set up | leverage, optimize, curate, unlock |
| Want to go? / Sound good? | Would you like to proceed? |

**Buttons are verbs that say what happens**: "Ask Maya", "Find a time", "Approve my card", "Connect Spotify". Avoid "Submit", "OK" and "Continue" when a real verb fits.

## Copy cookbook: real strings from the app

| Where | Today | Brand voice |
|---|---|---|
| Landing tagline (`page.tsx`) | "Your social agent finds things you'll love, checks with your friends' agents, finds a time that works, and gets it on the calendar." | **Headline (Fraunces):** "Plans with friends, minus the group chat." **Sub:** "Your Buddy finds things you'll love, checks with your friends' Buddies, and finds a time that works. You just say yes." |
| Sign in button | "Sign in with Google" | "Continue with Google" |
| Chat greeting (`chat/page.tsx`) | "Hey {firstName}! I'm keeping an eye out for things you'd love in {city}." | ✅ Keep. It's already on-voice. |
| Suggestion pills | "What's fun this weekend?" · "Any shows I'd like coming up?" | "🎉 What's on this weekend?" · "🎶 Shows I'd like" · "☕ Something low-key" |
| Composer placeholder | "Ask Buddy anything…" | ✅ Keep |
| Thinking status | "Thinking…" | Name the step: "Checking Luma…", "Looking at your Spotify artists…" |
| Chat error | "I couldn't reach Buddy. Please try that again." | "Something went wrong on my end. Mind trying that again?" (Buddy is the speaker, so it can't fail to reach itself) |
| Onboarding privacy line | "Everything you say here stays private to your agent. Friends only see a short card you approve at the end." | "Everything you tell me stays with your Buddy. Friends only see a short card, and you approve it first." |
| Add friend: not found | "Nobody with that email is on Buddy yet. Ask them to sign up first." | "No one with that email is on Buddy yet. Send them an invite?" |
| Add friend: yourself | "That's you." | ✅ Keep. It's a perfect small joke. |
| Spotify reassurance | "Buddy reads your top and followed artists only. It can't play, post or change anything on your Spotify." | ✅ Keep. It's exact and calm. |
| Calendar empty | "Buddy checks again every day." | **(Fraunces)** "Nothing on the calendar yet." "I check for new shows every day. Want me to find something now?" |
| Friend Card approve button | "Approve my Friend Card" | ✅ Keep |

## Buddy's chat persona (for system prompts)

The current prompts already say "warm, casual and brief, like a friend who knows the city." Add these when you next edit them:
- "Lead with the specific: day, time, place, price, who."
- "Never open with praise ('Great question!'). Start with what you found."
- "When you used a tool, say so in one short clause ('Checked Luma: …')."
- "Use at most one emoji per message, only as a category label at the start of a line."
- "Offer a free or cheap option when you suggest paid ones."

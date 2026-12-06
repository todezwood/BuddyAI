import { describe, expect, it } from "vitest";
import { claudeDecider } from "./decide-claude";
import { FriendPickSchema, ScreenSchema } from "./schemas";
import { card, profile } from "./test-helpers";

// Calls the real Claude API once per decision, to check the structured-output schemas and
// prompts work end to end. Skipped unless LIVE_AGENTS is set, e.g.:
//   LIVE_AGENTS=1 node --env-file=.env.local ./node_modules/vitest/vitest.mjs run src/lib/agents/live.test.ts

const plan = {
  kind: "flexible" as const,
  title: "Ramen crawl",
  activity: "Ramen crawl",
  durationMinutes: 120,
  event: null,
};

describe.skipIf(!process.env.LIVE_AGENTS)("live agent decisions", () => {
  it("picks friends from cards only, using the short ids it was given", async () => {
    const pick = FriendPickSchema.parse(
      await claudeDecider.pickFriends({
        plan,
        organizerName: "Alex",
        namedIds: null,
        friends: [
          { id: "f0", name: "Jordan", card: card({ summary: "Lives for ramen and izakayas." }) },
          { id: "f1", name: "Sam", card: card({ summary: "Strictly a theater person.", interests: [{ category: "arts", tag: "theater", level: "high" }], notInto: ["ramen", "food crawls"] }) },
        ],
      }),
    );
    expect(pick.invite.map((i) => i.friendId)).toContain("f0");
    expect(pick.invite.map((i) => i.friendId)).not.toContain("f1");
  });

  it("screens an invite privately and labels every free slot", async () => {
    const screen = ScreenSchema.parse(
      await claudeDecider.screen({
        userName: "Jordan",
        profile: profile({ interests: [{ category: "food", likes: ["ramen"], specifics: [], enthusiasm: "high" }] }),
        plan,
        organizerName: "Alex",
        organizerCard: card(),
        slots: [
          { slotId: "0", when: "Thu, Dec 10, 7:00 PM", verdict: "free" },
          { slotId: "1", when: "Sat, Dec 12, 7:00 PM", verdict: "away" },
        ],
        calendarNotes: [],
      }),
    );
    expect(screen.interested).toBe(true);
    const free = screen.slots.find((s) => s.slotId === "0");
    expect(free).toBeDefined();
    expect(free!.pref).not.toBe("no");
  });

  it("writes an invite note from one friend's card", async () => {
    const why = await claudeDecider.writeWhy({ plan, organizerName: "Alex", friend: { name: "Jordan", card: card({ summary: "Lives for ramen and izakayas." }) } });
    expect(why.length).toBeGreaterThan(10);
  });

  it("writes a short plain-text chat line", async () => {
    const text = await claudeDecider.writeNotice({
      userName: "Jordan",
      profile: null,
      kind: "suggestion",
      plan,
      when: "Thu, Dec 10, 7:00 PM",
      others: ["Alex", "Sam"],
      isOrganizer: false,
      organizerName: "Alex",
      calendarChecked: true,
    });
    expect(text.length).toBeGreaterThan(10);
    expect(text).not.toMatch(/\*\*|^#/);
  });
});

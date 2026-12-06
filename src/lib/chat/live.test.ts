import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { saveFullProfile } from "@/lib/profile/store";
import { runChatRound } from "./engine";
import { appendChatTurns, getChatHistory } from "./store";
import type { ChatFrame } from "./types";

// Calls the real Claude API (a few cents), so it only runs when asked:
//   LIVE_CHAT=1 node --env-file=.env.local ./node_modules/vitest/vitest.mjs run src/lib/chat/live.test.ts
// Checks that the API accepts Buddy's tools and per-turn context message, and that a
// conversation read back from Postgres still matches Claude's earlier thinking exactly.
describe.skipIf(!process.env.LIVE_CHAT)("live chat round", () => {
  it("runs two rounds, the second on history read back from the database", { timeout: 180_000 }, async () => {
    const db = await createTestDb();
    const [row] = await db.insert(schema.users).values({ email: "live@example.com", name: "Alex" }).returning();
    const user = { id: row.id, name: "Alex", city: "San Francisco, CA" };
    await saveFullProfile(db, user.id, {
      basics: {
        city: "San Francisco, CA",
        neighborhood: null,
        budgetPerEventUsd: 40,
        maxTravelMinutes: 30,
        preferredGroupSize: null,
        weeknights: true,
        weekends: true,
        availabilityNotes: null,
      },
      interests: [{ category: "music", likes: ["techno"], specifics: [], enthusiasm: "high" }],
      travelWishlist: [],
      dietary: [],
      dislikes: [],
      hardNos: [],
      keepPrivate: [],
      notes: null,
    });

    for (const text of ["Anything techno this Saturday night?", "Thanks! What about Sunday afternoon?"]) {
      const frames: ChatFrame[] = [];
      const history = await getChatHistory(db, user.id);
      const result = await runChatRound({
        db,
        user,
        history,
        text,
        signal: new AbortController().signal,
        emit: (frame) => frames.push(frame),
        // Fail loudly if the stored history no longer matches Claude's earlier thinking.
        onThinkingMismatch: "error",
      });
      const reply = frames.flatMap((f) => (f.type === "text" ? [f.text] : [])).join("");
      console.log(`\n> ${text}\n${frames.filter((f) => f.type === "status").map((f) => f.text).join("\n")}\n${reply}`);
      expect(result.kind).toBe("ok");
      if (result.kind === "ok") await appendChatTurns(db, user.id, result.turns);
    }
  });
});

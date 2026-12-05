"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { log, logError } from "@/lib/log";
import { searchLumaEvents, type LumaEvent } from "@/lib/luma/mcp";
import { LumaReconnectNeeded, revokeLumaToken } from "@/lib/luma/oauth";
import { deleteLumaConnection, getLumaConnection } from "@/lib/luma/store";

export async function disconnectLuma() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const conn = await getLumaConnection(db, user.id);
  if (conn) {
    await revokeLumaToken(conn.refreshToken ?? conn.accessToken);
    await deleteLumaConnection(db, user.id);
    log("luma", "disconnected", { user: user.id });
  }
  redirect("/luma");
}

export type SearchState = {
  message: string | null;
  resolvedLocation: string | null;
  events: LumaEvent[];
};

// A manual check that the connection works. The agent's own discovery runs elsewhere.
export async function trySearch(_prev: SearchState, formData: FormData): Promise<SearchState> {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const query = String(formData.get("query") ?? "").trim();
  if (!query) return { message: "Type something to search for.", resolvedLocation: null, events: [] };

  try {
    const found = await searchLumaEvents(db, user.id, { query: query.slice(0, 200), location: user.city });
    return {
      message: found.events.length ? null : `Nothing on Luma for "${query}" near ${user.city} right now.`,
      ...found,
    };
  } catch (error) {
    if (error instanceof LumaReconnectNeeded) {
      return { message: "Luma access expired. Click Reconnect above to connect it again.", resolvedLocation: null, events: [] };
    }
    logError("luma", "test search failed", error, { user: user.id });
    return { message: "Couldn't reach Luma just now. Please try again.", resolvedLocation: null, events: [] };
  }
}

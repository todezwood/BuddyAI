import "server-only";
import type { Db } from "@/lib/db";
import { fetchMusicTaste, SpotifyNotAllowlisted, SpotifyReconnectNeeded } from "@/lib/spotify";
import { getUpcomingMusicEvents } from "@/lib/events/store";
import { MUSIC_WINDOW_DAYS, refreshCityMusicEvents } from "@/lib/events/ingest";
import { matchArtistEvents, type ArtistEventMatch } from "./match";
import type { TasteArtist } from "./taste";
import { logError } from "@/lib/log";
import {
  deleteSpotifyConnectionIfCurrent,
  getMusicTaste,
  getSpotifyConnection,
  saveMusicTaste,
  updateSpotifyRefreshToken,
} from "./store";

const DAY = 24 * 60 * 60 * 1000;

export type TasteState =
  | { status: "not_connected" }
  | { status: "reconnect" }
  | { status: "not_allowlisted" }
  | { status: "ok"; taste: { artists: TasteArtist[]; fetchedAt: Date } };

// Returns the user's Spotify artists, re-reading Spotify at most once a day.
export async function loadMusicTaste(
  db: Db,
  userId: string,
  { force = false, retried = false } = {},
): Promise<TasteState> {
  const connection = await getSpotifyConnection(db, userId);
  if (!connection) return { status: "not_connected" };

  const cached = await getMusicTaste(db, userId);
  if (cached && !force && Date.now() - cached.fetchedAt.getTime() < DAY) {
    return { status: "ok", taste: cached };
  }

  try {
    const { artists, refreshToken } = await fetchMusicTaste(connection.refreshToken);
    // Disconnect may have run while Spotify was answering. Only the connection that started
    // this read may save its result, or a disconnected account would get its artists back.
    const current = await getSpotifyConnection(db, userId);
    if (!current || current.connectedAt.getTime() !== connection.connectedAt.getTime()) {
      if (!current) return { status: "not_connected" };
      // The user reconnected: read with the new connection (once), never return these artists.
      if (!retried) return loadMusicTaste(db, userId, { force, retried: true });
      const latest = await getMusicTaste(db, userId);
      return latest ? { status: "ok", taste: latest } : { status: "not_connected" };
    }
    if (refreshToken !== connection.refreshToken) {
      await updateSpotifyRefreshToken(db, userId, connection.connectedAt, refreshToken);
    }
    await saveMusicTaste(db, userId, artists);
    return { status: "ok", taste: { artists, fetchedAt: new Date() } };
  } catch (error) {
    if (error instanceof SpotifyReconnectNeeded) {
      // Forget only the connection and token Spotify rejected. If the user reconnected, or a
      // parallel refresh saved a rotated token, keep that and read again with it (once).
      if (await deleteSpotifyConnectionIfCurrent(db, userId, connection.connectedAt, connection.refreshToken)) {
        return { status: "reconnect" };
      }
      if (!retried) return loadMusicTaste(db, userId, { force, retried: true });
      return cached ? { status: "ok", taste: cached } : { status: "reconnect" };
    }
    if (error instanceof SpotifyNotAllowlisted) return { status: "not_allowlisted" };
    // Spotify hiccup: keep showing yesterday's artists if we have them.
    logError("music", "refreshing Spotify taste failed", error, { user: userId });
    if (cached) return { status: "ok", taste: cached };
    throw error;
  }
}

// Shows in the user's city by artists they listen to, best match first. This is the
// function the discovery agent's "find events by my artists" tool should call.
export async function findArtistEvents(db: Db, userId: string, city: string) {
  const taste = await getMusicTaste(db, userId);
  if (!taste?.artists.length) return { matches: [] as ArtistEventMatch[], sources: [] };
  const sources = await refreshCityMusicEvents(db, city);
  const now = new Date();
  const events = await getUpcomingMusicEvents(db, now, new Date(now.getTime() + MUSIC_WINDOW_DAYS * DAY));
  return { matches: matchArtistEvents(taste.artists, events), sources };
}

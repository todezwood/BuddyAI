// Checks TICKETMASTER_API_KEY against the live Discovery API and prints a short summary.
// Run in the Replit Shell (Secrets are already in the environment):
//   npm run check:ticketmaster
// It never prints the key, and it doesn't touch the database.
import { fetchTicketmasterMusic, normalizeTicketmasterEvent, TM_CITIES } from "../src/lib/events/ticketmaster";

async function main() {
  const apiKey = process.env.TICKETMASTER_API_KEY?.trim();
  if (!apiKey) {
    console.log("TICKETMASTER_API_KEY is not set. Add it under Secrets, then open a new Shell tab.");
    process.exit(1);
  }
  const from = new Date();
  const to = new Date(from.getTime() + 45 * 24 * 60 * 60 * 1000);
  const raw = await fetchTicketmasterMusic({ apiKey, ...TM_CITIES["san francisco"], from, to });
  const shows = raw.map((e) => normalizeTicketmasterEvent(e)).filter((e) => e !== null);
  const statuses = new Map<string, number>();
  for (const e of raw) statuses.set(e.dates?.status?.code ?? "none", (statuses.get(e.dates?.status?.code ?? "none") ?? 0) + 1);

  console.log(`Key works. ${raw.length} Ticketmaster music events near SF in the next 45 days; ${shows.length} usable.`);
  console.log(`With a lineup: ${shows.filter((s) => s.lineup.length).length}. Statuses: ${[...statuses].map(([k, v]) => `${k} ${v}`).join(", ")}`);
  for (const s of shows.slice(0, 5)) {
    console.log(`- ${s.startAt.slice(0, 10)}  ${s.lineup.join(", ") || s.title}  @ ${s.venue ?? "?"}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

// Shared by server code and client components, so no server-only imports.

// Where an event's tickets are sold, read from its link. Only so Buddy can answer "where's this
// from?"; cards never show it. Hosts match exactly or as a subdomain ("link.dice.fm"), so
// "dice.fm.example.com" is nobody. Affiliate links hide the seller, so they're left unnamed.
const TICKET_SITES: Record<string, string> = {
  "dice.fm": "DICE",
  "ticketmaster.com": "Ticketmaster",
  "livenation.com": "Live Nation",
  "ticketweb.com": "TicketWeb",
  "axs.com": "AXS",
  "eventbrite.com": "Eventbrite",
  "tixr.com": "Tixr",
  "seetickets.us": "See Tickets",
  "seetickets.com": "See Tickets",
  "seeticketsusa.us": "See Tickets",
  "etix.com": "Etix",
  "seatgeek.com": "SeatGeek",
};

export function ticketSite(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [site, name] of Object.entries(TICKET_SITES)) if (host === site || host.endsWith(`.${site}`)) return name;
  return null;
}

// JamBase's terms ask for this wording, linked to its site, wherever its data is shown.
export const JAMBASE_CREDIT = "Concert data by JamBase";
export const JAMBASE_URL = "https://www.jambase.com";

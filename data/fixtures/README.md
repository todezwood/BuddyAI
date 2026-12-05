# Fixtures

`luma-sf.json` holds real public San Francisco events returned by Luma's `search_events`
on 2026-12-05 (queries: EDM, fashion, dinner, art, concert, wine tasting), already
normalized to `NormalizedEvent` (`src/lib/events/types.ts`). Personal fields such as
guest status were stripped.

Luma has no documented public API for searching events (its REST API only lists events
on calendars you manage). Discovery reads these fixtures until live search is wired up.

`ra-sf.json` holds the first page of real Resident Advisor listings for area 218 (San
Francisco/Oakland) from `ra.co/graphql` on 2026-12-05, trimmed to 16 events and kept in RA's
raw shape so the normalizer is tested against what RA actually returns. Test-only.
Ticketmaster and Spotify test data is synthetic and lives inline in the tests.

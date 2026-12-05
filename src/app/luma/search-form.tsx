"use client";

import { useActionState } from "react";
import { trySearch, type SearchState } from "./actions";

const initial: SearchState = { message: null, resolvedLocation: null, events: [] };

function formatPrice(cents: number) {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

function formatWhen(iso: string, timezone: string | null | undefined) {
  return new Date(iso).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone ?? undefined,
  });
}

export function SearchForm() {
  const [state, action, pending] = useActionState(trySearch, initial);

  return (
    <section className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-2">
        <label htmlFor="luma-query" className="font-medium">
          Try a Luma search
        </label>
        <div className="flex gap-2">
          <input
            id="luma-query"
            name="query"
            required
            maxLength={200}
            placeholder="e.g. techno, ramen, art opening"
            className="min-w-0 flex-1 rounded-full border border-neutral-300 bg-transparent px-4 py-2.5 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:focus:border-white"
          />
          <button
            disabled={pending}
            className="rounded-full bg-neutral-900 px-5 py-2.5 text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
          >
            {pending ? "Searching…" : "Search"}
          </button>
        </div>
      </form>
      {state.message ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{state.message}</p> : null}
      {state.events.length ? (
        <ul className="flex flex-col gap-3">
          {state.events.map((event) => {
            const price = event.ticket_info?.is_free
              ? "Free"
              : event.ticket_info?.price
                ? `from ${formatPrice(event.ticket_info.price.cents)}`
                : null;
            const place = event.geo_address_info?.sublocality ?? event.geo_address_info?.short_address;
            return (
              <li
                key={event.api_id}
                className="flex gap-4 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800"
              >
                {event.cover_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={event.cover_url} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
                ) : null}
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-medium">{event.name}</p>
                  <p className="text-sm text-neutral-500">
                    {[formatWhen(event.start_at, event.timezone), place, price].filter(Boolean).join(" · ")}
                  </p>
                  <a href={event.url} target="_blank" rel="noreferrer" className="w-fit text-sm underline">
                    {event.ticket_info?.is_sold_out ? "Sold out" : "View on Luma"} ↗
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

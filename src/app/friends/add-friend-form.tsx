"use client";

import { useActionState } from "react";
import { addFriend } from "./actions";

export function AddFriendForm() {
  const [state, action, pending] = useActionState(addFriend, { message: null, ok: false });

  return (
    <form action={action} className="flex flex-col gap-2">
      <label htmlFor="friend-email" className="font-medium">
        Add a friend
      </label>
      <div className="flex gap-2">
        <input
          id="friend-email"
          name="email"
          type="email"
          required
          placeholder="Their Google email"
          className="flex-1 rounded-full border border-neutral-300 bg-transparent px-4 py-2.5 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:focus:border-white"
        />
        <button
          disabled={pending}
          className="rounded-full px-5 py-2.5 bg-accent font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40"
        >
          {pending ? "Sending…" : "Send request"}
        </button>
      </div>
      {state.message ? (
        <p className={`text-sm ${state.ok ? "text-green-700 dark:text-green-400" : "text-red-600"}`}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  {
    href: "/chat",
    label: "Chat",
    match: ["/chat"],
    icon: (
      <path d="M4 5h16v11H8l-4 4V5z" strokeLinejoin="round" />
    ),
  },
  {
    href: "/calendar",
    label: "Calendar",
    match: ["/calendar"],
    icon: (
      <>
        <rect x="3.5" y="5" width="17" height="15" rx="2" />
        <path d="M3.5 10h17M8 3v4M16 3v4" strokeLinecap="round" />
      </>
    ),
  },
  {
    href: "/profile",
    label: "Profile",
    match: ["/profile", "/friends"],
    icon: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6" strokeLinecap="round" />
      </>
    ),
  },
];

export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface/90 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <ul className="mx-auto flex max-w-2xl">
        {TABS.map((tab) => {
          const active = tab.match.some((p) => pathname === p || pathname.startsWith(`${p}/`));
          return (
            <li key={tab.href} className="flex-1">
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-1 pt-3 pb-2 text-xs ${
                  active ? "font-semibold text-ink" : "text-ink-muted hover:text-ink"
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-6 w-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={active ? 2 : 1.5}
                  aria-hidden
                >
                  {tab.icon}
                </svg>
                {tab.label}
                <span
                  aria-hidden
                  className={`h-1 w-1 rounded-full ${active ? "bg-accent" : "bg-transparent"}`}
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

import type { Metadata } from "next";
import { Figtree, Fraunces } from "next/font/google";
import "./globals.css";

// Brand fonts (brand/GUIDELINES.md §4): Figtree for UI, soft Fraunces for headlines.
const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
});

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  axes: ["SOFT", "WONK", "opsz"],
});

// Link previews (iMessage, Slack, WhatsApp…) need absolute image URLs. This metadata is
// baked in at build time, and APP_URL may not be set during Replit's build step, so the
// fallback is the production origin rather than localhost.
const siteUrl = process.env.APP_URL || "https://buddy-ai-toddezwood.replit.app";
const title = "Buddy: plans with friends, minus the group chat";
const description =
  "Your Buddy finds things you'll love, checks with your friends' Buddies, and finds a time that works. You just say yes.";

// The share image and iPhone icon come from opengraph-image.tsx and apple-icon.tsx.
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Buddy",
  description,
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Buddy",
    title,
    description,
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${figtree.variable} ${fraunces.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

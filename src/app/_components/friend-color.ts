// Each friend's Buddy gets one of the brand pastels (brand/GUIDELINES.md §2),
// derived from their id so it never changes between visits. Coral is reserved
// for the signed-in user's own Buddy.
const PASTELS = [
  { fill: "bg-friend-butter", tint: "bg-friend-butter-tint", ring: "ring-friend-butter" },
  { fill: "bg-friend-sky", tint: "bg-friend-sky-tint", ring: "ring-friend-sky" },
  { fill: "bg-friend-mint", tint: "bg-friend-mint-tint", ring: "ring-friend-mint" },
  { fill: "bg-friend-lilac", tint: "bg-friend-lilac-tint", ring: "ring-friend-lilac" },
] as const;

export type FriendColor = (typeof PASTELS)[number];

export function friendColor(id: string): FriendColor {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PASTELS[h % PASTELS.length];
}

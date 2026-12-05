export type NormalizedEvent = {
  source: "luma" | "partiful" | "manual";
  externalId: string;
  title: string;
  url: string;
  startAt: string;
  endAt: string | null;
  timezone: string | null;
  venue: string | null;
  neighborhood: string | null;
  // null = unknown, 0 = free
  priceCents: number | null;
  soldOut: boolean;
  coverUrl: string | null;
  tags: string[];
};

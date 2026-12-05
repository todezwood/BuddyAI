import { connection } from "next/server";
import { lumaClientMetadata } from "@/lib/luma/oauth";

// Buddy's client_id for Luma is this document's own URL. Luma fetches it during sign-in.
// connection() keeps it from being prerendered at build time, when APP_URL may not be set.
export async function GET() {
  await connection();
  return Response.json(lumaClientMetadata(), {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}

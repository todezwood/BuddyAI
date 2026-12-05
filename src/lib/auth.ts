import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "./db";
import { getSession } from "./session";

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  pictureUrl: string | null;
  city: string;
  calendarConnected: boolean;
};

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const { userId } = await getSession();
  if (!userId) return null;
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    pictureUrl: user.pictureUrl,
    city: user.city,
    calendarConnected: Boolean(user.googleRefreshToken),
  };
}

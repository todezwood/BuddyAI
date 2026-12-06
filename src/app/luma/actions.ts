"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { log } from "@/lib/log";
import { revokeLumaToken } from "@/lib/luma/oauth";
import { deleteLumaConnection, getLumaConnection } from "@/lib/luma/store";

export async function disconnectLuma() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const conn = await getLumaConnection(db, user.id);
  if (conn) {
    await revokeLumaToken(conn.refreshToken ?? conn.accessToken);
    await deleteLumaConnection(db, user.id);
    log("luma", "disconnected", { user: user.id });
  }
  redirect("/luma");
}

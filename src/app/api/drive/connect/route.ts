import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/session";
import { isSuperAdmin } from "@/lib/access";
import { driveAuthUrl } from "@/lib/drive";
import { appOrigin } from "@/lib/app-origin";

/** Lleva al superadministrador a Google para autorizar el uso de Drive (archivos adjuntos). */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) return new Response("Solo un superadministrador puede conectar Google Drive.", { status: 403 });
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set("drive_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/drive", maxAge: 600 });
  const hint = new URL(req.url).searchParams.get("cuenta") ?? undefined;
  return Response.redirect(driveAuthUrl(appOrigin(req), state, hint), 302);
}

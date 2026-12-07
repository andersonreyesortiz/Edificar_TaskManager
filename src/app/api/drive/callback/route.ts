import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/session";
import { isSuperAdmin } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { completeDriveConnection } from "@/lib/drive";
import { appOrigin } from "@/lib/app-origin";

export async function GET(req: Request) {
  const origin = appOrigin(req);
  const back = (q: string) => Response.redirect(`${origin}/team?drive=${q}`, 302);
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user)) return new Response("Solo un superadministrador puede conectar Google Drive.", { status: 403 });

  const url = new URL(req.url);
  const jar = await cookies();
  const expected = jar.get("drive_oauth_state")?.value;
  jar.delete({ name: "drive_oauth_state", path: "/api/drive" });
  if (url.searchParams.get("error")) return back("cancelado");
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) return back("error");

  try {
    const email = await completeDriveConnection(origin, code);
    await prisma.activity.create({
      data: { userId: user.id, action: "drive.connected", detail: `conectó Google Drive (${email}) para guardar archivos adjuntos` },
    });
    return back("ok");
  } catch (e) {
    console.error("drive callback", e);
    return Response.redirect(`${origin}/team?drive=error&msg=${encodeURIComponent(e instanceof Error ? e.message : "Error")}`, 302);
  }
}

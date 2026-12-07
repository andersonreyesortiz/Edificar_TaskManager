import { getCurrentUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canAccessBoard } from "@/lib/access";
import { downloadFile } from "@/lib/drive";

export const maxDuration = 300;

const SAFE_INLINE = /^(image\/(png|jpeg|gif|webp)|application\/pdf|video\/(mp4|webm)|audio\/\w+|text\/plain)$/;

/** Descarga (o muestra) un archivo adjunto, solo a quien puede ver la tarea. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Inicia sesión para ver este archivo.", { status: 401 });
  const { id } = await params;
  const a = await prisma.taskAttachment.findUnique({ where: { id }, include: { task: { select: { boardId: true } } } });
  if (!a || !(await canAccessBoard(user, a.task.boardId))) return new Response("Archivo no encontrado.", { status: 404 });
  try {
    const file = await downloadFile(a.driveFileId);
    // Solo se abren en el navegador tipos seguros; el resto (HTML, SVG, etc.) siempre se descarga.
    const inline = new URL(req.url).searchParams.has("ver") && SAFE_INLINE.test(a.mimeType);
    const ascii = a.name.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "'");
    return new Response(file.body, {
      headers: {
        "Content-Type": a.mimeType || "application/octet-stream",
        ...(file.headers.get("content-length") ? { "Content-Length": file.headers.get("content-length")! } : {}),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "No se pudo descargar el archivo.", { status: 502 });
  }
}

"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { assertTaskProgress, boardLevel, isSuperAdmin } from "@/lib/access";
import { boardFolder, disconnectDrive, getFile, MAX_ATTACHMENT_BYTES, setRootFolder, startUpload, trashFile } from "@/lib/drive";

const sizeLabel = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

async function logAttachment(userId: string, action: string, detail: string, task: { id: string; boardId: string; title: string }) {
  const board = await prisma.board.findUnique({ where: { id: task.boardId }, select: { name: true } });
  await prisma.activity.create({
    data: { userId, action, detail, boardId: task.boardId, taskId: task.id, boardName: board?.name ?? null, taskTitle: task.title },
  });
}

/**
 * Paso 1 de la subida: revisa permisos y abre la subida en Drive.
 * Pueden adjuntar: editores del tablero y responsables de la tarea.
 */
export async function beginAttachmentUpload(taskId: string, file: { name: string; mimeType: string; size: number }) {
  try {
    const user = await requireUser();
    const task = await assertTaskProgress(user, taskId);
    const name = file.name.trim().slice(0, 200) || "archivo";
    if (!(file.size > 0)) return { error: "El archivo está vacío." };
    if (file.size > MAX_ATTACHMENT_BYTES) return { error: `El archivo pesa ${sizeLabel(file.size)}; el máximo es ${sizeLabel(MAX_ATTACHMENT_BYTES)}.` };
    const h = await headers();
    const origin = h.get("origin");
    if (!origin) return { error: "No se pudo identificar el origen de la subida." };
    const board = await prisma.board.findUniqueOrThrow({ where: { id: task.boardId }, select: { name: true } });
    const folderId = await boardFolder(task.boardId, board.name);
    const uploadUrl = await startUpload({ folderId, name, mimeType: file.mimeType || "application/octet-stream", size: file.size, origin, taskId });
    return { uploadUrl };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo iniciar la subida." };
  }
}

/** Paso 2: el navegador ya subió el archivo a Drive; se verifica y se registra en la tarea. */
export async function finishAttachmentUpload(taskId: string, driveFileId: string) {
  try {
    const user = await requireUser();
    const task = await assertTaskProgress(user, taskId);
    const f = await getFile(driveFileId);
    // Solo se aceptan archivos que la app subió para esta misma tarea.
    if (f.appProperties?.edificarTaskId !== taskId || f.trashed) return { error: "El archivo no corresponde a esta tarea." };
    const size = Number(f.size ?? 0);
    await prisma.taskAttachment.upsert({
      where: { driveFileId: f.id },
      create: { taskId, driveFileId: f.id, name: f.name, mimeType: f.mimeType, size, uploadedById: user.id },
      update: {},
    });
    await logAttachment(user.id, "task.attachment.added", `adjuntó «${f.name}» (${sizeLabel(size)}) a «${task.title}»`, task);
    revalidatePath(`/boards/${task.boardId}`);
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo registrar el archivo." };
  }
}

/** Quitar un adjunto: quien lo subió, o editores/dueños del tablero. El archivo va a la papelera de Drive. */
export async function deleteAttachment(id: string) {
  try {
    const user = await requireUser();
    const a = await prisma.taskAttachment.findUniqueOrThrow({ where: { id }, include: { task: { select: { id: true, boardId: true, title: true } } } });
    const level = await boardLevel(user, a.task.boardId);
    const canEdit = level === "manage" || level === "edit";
    if (!canEdit && !(a.uploadedById === user.id && level)) return { error: "No tienes permiso para quitar este archivo." };
    await trashFile(a.driveFileId);
    await prisma.taskAttachment.delete({ where: { id } });
    await logAttachment(user.id, "task.attachment.removed", `quitó el archivo «${a.name}» de «${a.task.title}»`, a.task);
    revalidatePath(`/boards/${a.task.boardId}`);
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo quitar el archivo." };
  }
}

export async function disconnectDriveAction() {
  const user = await requireUser();
  if (!isSuperAdmin(user)) throw new Error("Solo un superadministrador puede hacer esto.");
  await disconnectDrive();
  await prisma.activity.create({ data: { userId: user.id, action: "drive.disconnected", detail: "desconectó Google Drive (archivos adjuntos)" } });
  revalidatePath("/team");
}

export async function setDriveFolderAction(_prev: { error?: string; ok?: string } | null, form: FormData) {
  try {
    const user = await requireUser();
    if (!isSuperAdmin(user)) return { error: "Solo un superadministrador puede hacer esto." };
    const label = await setRootFolder(String(form.get("folder") ?? ""));
    await prisma.activity.create({ data: { userId: user.id, action: "drive.folder", detail: `eligió la carpeta de Drive para adjuntos: ${label}` } });
    revalidatePath("/team");
    return { ok: `Los adjuntos se guardarán en ${label}.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo usar esa carpeta." };
  }
}

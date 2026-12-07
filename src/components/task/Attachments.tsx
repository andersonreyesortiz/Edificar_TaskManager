"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileText, FileImage, FileSpreadsheet, FileArchive, File as FileIcon, Paperclip, Trash2, Download, Loader2 } from "lucide-react";
import { beginAttachmentUpload, deleteAttachment, finishAttachmentUpload } from "@/lib/attachment-actions";

export type AttachmentItem = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: string;
  uploadedBy: string;
  canDelete: boolean;
};

const sizeLabel = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function iconFor(mime: string, name: string) {
  if (mime.startsWith("image/")) return FileImage;
  if (/sheet|excel|csv/.test(mime) || /\.(xlsx?|csv)$/i.test(name)) return FileSpreadsheet;
  if (/pdf|word|text|document/.test(mime)) return FileText;
  if (/zip|rar|7z|compressed/.test(mime)) return FileArchive;
  return FileIcon;
}

const VIEWABLE = /^(image\/(png|jpeg|gif|webp)|application\/pdf|video\/(mp4|webm)|audio\/\w+|text\/plain)$/;

/** Sube un archivo directo a Google Drive con la dirección que dio el servidor, mostrando el avance. */
function putToDrive(url: string, file: File, onProgress: (pct: number) => void) {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve((JSON.parse(xhr.responseText) as { id: string }).id);
        } catch {
          reject(new Error("Respuesta inesperada de Google Drive."));
        }
      } else reject(new Error(`Google Drive rechazó la subida (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Se perdió la conexión durante la subida."));
    xhr.send(file);
  });
}

export function Attachments({
  taskId,
  items,
  canUpload,
  driveReady,
}: {
  taskId: string;
  items: AttachmentItem[];
  canUpload: boolean;
  driveReady: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<{ key: string; name: string; pct: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [, start] = useTransition();

  async function upload(files: FileList | File[]) {
    setError(null);
    for (const file of Array.from(files)) {
      const key = `${file.name}-${file.size}-${Date.now()}`;
      setUploads((u) => [...u, { key, name: file.name, pct: 0 }]);
      try {
        const begin = await beginAttachmentUpload(taskId, { name: file.name, mimeType: file.type, size: file.size });
        if ("error" in begin) throw new Error(begin.error);
        const fileId = await putToDrive(begin.uploadUrl!, file, (pct) =>
          setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct } : x))),
        );
        const done = await finishAttachmentUpload(taskId, fileId);
        if ("error" in done) throw new Error(done.error);
      } catch (e) {
        setError(`${file.name}: ${e instanceof Error ? e.message : "no se pudo subir"}`);
      } finally {
        setUploads((u) => u.filter((x) => x.key !== key));
      }
    }
    router.refresh();
  }

  function remove(item: AttachmentItem) {
    if (!confirmRemove(item.name)) return;
    start(async () => {
      const r = await deleteAttachment(item.id);
      if ("error" in r) setError(r.error ?? null);
      router.refresh();
    });
  }

  const showZone = canUpload && driveReady;

  return (
    <div
      onDragOver={(e) => {
        if (!showZone) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!showZone) return;
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
      }}
      className={dragging ? "rounded-lg ring-2 ring-[#00A0E3] ring-offset-2" : undefined}
    >
      {items.length > 0 && (
        <ul className="mb-2 divide-y divide-line rounded-lg border border-line">
          {items.map((a) => {
            const Icon = iconFor(a.mimeType, a.name);
            const viewable = VIEWABLE.test(a.mimeType);
            return (
              <li key={a.id} className="group flex items-center gap-3 px-3 py-2 text-sm">
                <Icon size={18} className="shrink-0 text-[#00A0E3]" />
                <div className="min-w-0 flex-1">
                  <a
                    href={`/api/attachments/${a.id}${viewable ? "?ver" : ""}`}
                    target={viewable ? "_blank" : undefined}
                    rel="noopener"
                    className="block truncate font-medium hover:underline"
                    title={a.name}
                  >
                    {a.name}
                  </a>
                  <p className="truncate text-xs text-muted">
                    {sizeLabel(a.size)} · {a.uploadedBy} · {a.createdAt}
                  </p>
                </div>
                <a href={`/api/attachments/${a.id}`} className="rounded p-1 text-muted hover:bg-canvas hover:text-ink" title="Descargar">
                  <Download size={15} />
                </a>
                {a.canDelete && (
                  <button onClick={() => remove(a)} className="rounded p-1 text-muted opacity-0 hover:bg-canvas hover:text-red-600 group-hover:opacity-100" title="Quitar archivo">
                    <Trash2 size={15} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {uploads.map((u) => (
        <div key={u.key} className="mb-2 flex items-center gap-2 text-xs text-muted">
          <Loader2 size={14} className="animate-spin" />
          <span className="truncate">{u.name}</span>
          <span className="ml-auto">{u.pct}%</span>
        </div>
      ))}

      {showZone ? (
        <>
          <button type="button" onClick={() => input.current?.click()} className="btn-ghost inline-flex items-center gap-1.5 text-sm">
            <Paperclip size={14} /> Adjuntar archivos
          </button>
          <span className="ml-2 text-xs text-muted">o arrástralos aquí · máx. 100 MB</span>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void upload(e.target.files);
              e.target.value = "";
            }}
          />
        </>
      ) : (
        items.length === 0 && (
          <p className="text-sm text-muted">
            {driveReady ? "Sin archivos adjuntos." : "Sin archivos adjuntos. (Un superadministrador debe conectar Google Drive y elegir la carpeta en Equipo para poder adjuntar.)"}
          </p>
        )
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}

function confirmRemove(name: string) {
  return window.confirm(`¿Quitar «${name}» de la tarea? El archivo se mueve a la papelera de Google Drive.`);
}

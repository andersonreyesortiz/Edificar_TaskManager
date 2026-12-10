"use client";

import { useState, useTransition } from "react";
import { Copy } from "lucide-react";
import clsx from "clsx";
import { Modal } from "@/components/Modal";
import { duplicateBoard } from "@/lib/actions";

/** Botón «Duplicar tablero» con sus opciones (como en monday: solo estructura o estructura y tareas). */
export function DuplicateBoardButton({ boardId, boardName }: { boardId: string; boardName: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(`Copia de ${boardName}`);
  const [mode, setMode] = useState<"structure" | "all">("all");
  const [keepPeople, setKeepPeople] = useState(true);
  const [keepMembers, setKeepMembers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () =>
    start(async () => {
      setError(null);
      const res = await duplicateBoard(boardId, { name, mode, keepPeople, keepMembers });
      if (res?.error) setError(res.error);
    });

  return (
    <>
      <button
        onClick={() => {
          setName(`Copia de ${boardName}`);
          setError(null);
          setOpen(true);
        }}
        className="btn-ghost text-muted"
        title="Duplicar tablero"
      >
        <Copy size={16} />
      </button>
      <Modal open={open} onClose={() => !pending && setOpen(false)} title="Duplicar tablero">
        <label className="mb-1 block text-xs font-medium text-muted">Nombre del tablero nuevo</label>
        <input value={name} onChange={(e) => setName(e.target.value)} className="input mb-4" autoFocus />

        <p className="mb-1 text-xs font-medium text-muted">¿Qué quieres copiar?</p>
        <div className="mb-4 space-y-2">
          {(
            [
              ["structure", "Solo la estructura", "Grupos, columnas, estados y el orden y ancho de las columnas. Sin tareas."],
              ["all", "Estructura y tareas", "Además, todas las tareas y subtareas con sus valores, estados y fechas."],
            ] as const
          ).map(([value, label, hint]) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={clsx("block w-full rounded-md border px-3 py-2 text-left", mode === value ? "border-brand-500 bg-brand-50" : "border-line hover:bg-canvas")}
            >
              <span className="block text-sm font-medium">{label}</span>
              <span className="text-xs text-muted">{hint}</span>
            </button>
          ))}
        </div>

        <div className="mb-4 space-y-2 text-sm">
          <label className={clsx("flex items-start gap-2", mode !== "all" && "opacity-50")}>
            <input type="checkbox" checked={mode === "all" && keepPeople} disabled={mode !== "all"} onChange={(e) => setKeepPeople(e.target.checked)} className="mt-0.5" />
            <span>
              Mantener los responsables de las tareas
              <span className="block text-xs text-muted">Si no, las tareas quedan sin asignar.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={keepMembers} onChange={(e) => setKeepMembers(e.target.checked)} className="mt-0.5" />
            <span>
              Copiar los miembros del tablero con sus permisos
              <span className="block text-xs text-muted">Si no, solo tú tendrás acceso a la copia.</span>
            </span>
          </label>
        </div>

        <p className="mb-4 text-xs text-muted">
          No se copian los tiempos registrados, comentarios, archivos adjuntos ni el historial. Tú quedas como dueño del tablero nuevo.
        </p>
        {error && <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={() => setOpen(false)} disabled={pending} className="btn-ghost">Cancelar</button>
          <button onClick={submit} disabled={pending || !name.trim()} className="btn-primary">
            {pending ? "Duplicando…" : "Duplicar"}
          </button>
        </div>
      </Modal>
    </>
  );
}

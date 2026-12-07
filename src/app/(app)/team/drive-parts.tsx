"use client";

import { useActionState, useTransition } from "react";
import { disconnectDriveAction, setDriveFolderAction } from "@/lib/attachment-actions";

export function DisconnectDriveButton() {
  const [pending, start] = useTransition();
  return (
    <button
      disabled={pending}
      onClick={() =>
        confirm("¿Desconectar Google Drive? Los archivos ya adjuntos no se podrán abrir ni se podrán subir nuevos hasta volver a conectar.") &&
        start(() => disconnectDriveAction())
      }
      className="btn-ghost"
    >
      Desconectar
    </button>
  );
}

export function DriveFolderForm({ current }: { current: string | null }) {
  const [state, action, pending] = useActionState(setDriveFolderAction, null);
  return (
    <form action={action} className="mt-3 flex flex-wrap items-center gap-2">
      <input
        name="folder"
        required
        placeholder={current ? "Pega el enlace de otra carpeta para cambiarla" : "Pega aquí el enlace de la carpeta de Drive"}
        className="input min-w-0 flex-1"
      />
      <button disabled={pending} className="btn-primary">{current ? "Cambiar carpeta" : "Usar esta carpeta"}</button>
      {state?.error && <p className="w-full text-sm text-red-600">{state.error}</p>}
      {state?.ok && <p className="w-full text-sm text-green-700">{state.ok}</p>}
    </form>
  );
}

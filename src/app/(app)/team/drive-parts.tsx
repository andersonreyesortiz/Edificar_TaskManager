"use client";

import { useTransition } from "react";
import { disconnectDriveAction } from "@/lib/attachment-actions";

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

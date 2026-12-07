import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { APP_NAME } from "@/lib/constants";

/**
 * Conexión con Google Drive para guardar los archivos adjuntos de las tareas.
 *
 * Un superadministrador conecta UNA cuenta de Google (la institucional) desde Equipo.
 * Se guarda su "refresh token" cifrado en AppSetting y con él la app sube y lee archivos.
 * Se usa el permiso drive.file: la app solo ve los archivos y carpetas que ella misma creó.
 * Los archivos no se comparten en Drive: se descargan a través de la app, que revisa permisos.
 */

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024; // 100 MB

const KEY_TOKEN = "drive.refreshToken";
const KEY_EMAIL = "drive.email";
const KEY_ROOT = "drive.rootFolderId";
const boardFolderKey = (boardId: string) => `drive.folder.${boardId}`;

// ---------- cifrado de valores sensibles (AES-256-GCM con una clave derivada de AUTH_SECRET) ----------

function key() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("Falta AUTH_SECRET.");
  return createHash("sha256").update(`drive:${secret}`).digest();
}

function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}

function decrypt(value: string) {
  const [iv, tag, enc] = value.split(".").map((p) => Buffer.from(p, "base64"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

async function getSetting(k: string) {
  return (await prisma.appSetting.findUnique({ where: { key: k } }))?.value ?? null;
}

async function setSetting(k: string, value: string) {
  await prisma.appSetting.upsert({ where: { key: k }, create: { key: k, value }, update: { value } });
}

// ---------- OAuth ----------

function clientCreds() {
  const id = process.env.AUTH_GOOGLE_ID;
  const secret = process.env.AUTH_GOOGLE_SECRET;
  if (!id || !secret) throw new Error("Falta configurar el inicio de sesión con Google (AUTH_GOOGLE_ID/SECRET).");
  return { id, secret };
}

export function driveRedirectUri(origin: string) {
  return `${origin}/api/drive/callback`;
}

export function driveAuthUrl(origin: string, state: string, loginHint?: string) {
  const p = new URLSearchParams({
    client_id: clientCreds().id,
    redirect_uri: driveRedirectUri(origin),
    response_type: "code",
    scope: `openid email ${DRIVE_SCOPE}`,
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state,
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

/** Cambia el código de Google por tokens, guarda la conexión y crea la carpeta principal. */
export async function completeDriveConnection(origin: string, code: string) {
  const { id, secret } = clientCreds();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: driveRedirectUri(origin), grant_type: "authorization_code" }),
  });
  const tok = (await res.json()) as { access_token?: string; refresh_token?: string; scope?: string; id_token?: string; error_description?: string };
  if (!res.ok || !tok.access_token) throw new Error(tok.error_description ?? "Google no entregó el acceso.");
  if (!tok.refresh_token) throw new Error("Google no entregó un acceso permanente. Vuelve a intentarlo.");
  if (!tok.scope?.split(" ").includes(DRIVE_SCOPE)) throw new Error("No se dio permiso para usar Google Drive. Marca la casilla de Drive al conectar.");

  cachedToken = { value: tok.access_token, expires: Date.now() + 50 * 60_000 };
  const about = await driveFetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)");
  const email = ((await about.json()) as { user?: { emailAddress?: string } }).user?.emailAddress ?? "";

  // Si cambia la cuenta, las carpetas anteriores ya no son accesibles: se crean de nuevo.
  const prevEmail = await getSetting(KEY_EMAIL);
  if (prevEmail && prevEmail !== email) {
    await prisma.appSetting.deleteMany({ where: { OR: [{ key: KEY_ROOT }, { key: { startsWith: "drive.folder." } }] } });
  }
  await setSetting(KEY_TOKEN, encrypt(tok.refresh_token));
  await setSetting(KEY_EMAIL, email);
  await rootFolder();
  return email;
}

export async function driveStatus() {
  const [token, email] = await Promise.all([getSetting(KEY_TOKEN), getSetting(KEY_EMAIL)]);
  return { connected: Boolean(token), email };
}

export async function disconnectDrive() {
  const token = await getSetting(KEY_TOKEN);
  if (token) {
    // Revoca el acceso en Google (si falla, igual se olvida localmente).
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decrypt(token))}`, { method: "POST" }).catch(() => {});
  }
  await prisma.appSetting.deleteMany({ where: { key: KEY_TOKEN } });
  cachedToken = null;
}

let cachedToken: { value: string; expires: number } | null = null;

async function accessToken() {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;
  const stored = await getSetting(KEY_TOKEN);
  if (!stored) throw new DriveNotConnected();
  const { id, secret } = clientCreds();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: decrypt(stored), grant_type: "refresh_token" }),
  });
  const tok = (await res.json()) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !tok.access_token) {
    if (tok.error === "invalid_grant") throw new Error("La conexión con Google Drive venció o fue retirada. Un superadministrador debe volver a conectarla en Equipo.");
    throw new Error("No se pudo conectar con Google Drive.");
  }
  cachedToken = { value: tok.access_token, expires: Date.now() + (tok.expires_in ?? 3600) * 1000 };
  return tok.access_token;
}

export class DriveNotConnected extends Error {
  constructor() {
    super("Los archivos adjuntos aún no están activados: un superadministrador debe conectar Google Drive en Equipo.");
  }
}

async function driveFetch(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${await accessToken()}`);
  return fetch(url, { ...init, headers });
}

async function driveJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await driveFetch(url, init);
  if (!res.ok) throw new Error(`Google Drive respondió con un error (${res.status}).`);
  return (await res.json()) as T;
}

// ---------- carpetas ----------

const FOLDER_MIME = "application/vnd.google-apps.folder";

async function createFolder(name: string, parent?: string) {
  const f = await driveJson<{ id: string }>("https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, ...(parent ? { parents: [parent] } : {}) }),
  });
  return f.id;
}

/** ¿La carpeta existe y no está en la papelera? */
async function folderAlive(id: string) {
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=trashed`);
  if (!res.ok) return false;
  return !((await res.json()) as { trashed?: boolean }).trashed;
}

async function rootFolder() {
  const id = await getSetting(KEY_ROOT);
  if (id && (await folderAlive(id))) return id;
  const created = await createFolder(`${APP_NAME} - Adjuntos`);
  await setSetting(KEY_ROOT, created);
  return created;
}

/** Una carpeta por tablero dentro de la carpeta principal. */
export async function boardFolder(boardId: string, boardName: string) {
  const id = await getSetting(boardFolderKey(boardId));
  if (id && (await folderAlive(id))) return id;
  const created = await createFolder(boardName.replace(/[\\/]/g, "-").slice(0, 120), await rootFolder());
  await setSetting(boardFolderKey(boardId), created);
  return created;
}

// ---------- archivos ----------

/**
 * Abre una subida "reanudable" en Drive. El navegador sube el archivo directo a Google
 * con la dirección que devuelve (así no pasa por el servidor y no hay límite de 4.5 MB).
 */
export async function startUpload(opts: { folderId: string; name: string; mimeType: string; size: number; origin: string; taskId: string }) {
  const res = await driveFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,parents,appProperties", {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": opts.mimeType,
      "X-Upload-Content-Length": String(opts.size),
      // Permite que el navegador de la app suba a esta dirección.
      Origin: opts.origin,
    },
    body: JSON.stringify({ name: opts.name, parents: [opts.folderId], appProperties: { edificarTaskId: opts.taskId } }),
  });
  const location = res.headers.get("location");
  if (!res.ok || !location) throw new Error(`No se pudo iniciar la subida a Google Drive (${res.status}).`);
  return location;
}

export type DriveFile = { id: string; name: string; mimeType: string; size?: string; trashed?: boolean; appProperties?: Record<string, string> };

export async function getFile(id: string) {
  return driveJson<DriveFile>(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,trashed,appProperties`);
}

export async function downloadFile(id: string) {
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
  if (!res.ok || !res.body) throw new Error(`No se pudo leer el archivo en Google Drive (${res.status}).`);
  return res;
}

/** Manda el archivo a la papelera de Drive (se puede recuperar desde Drive durante 30 días). */
export async function trashFile(id: string) {
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  });
  if (!res.ok && res.status !== 404) throw new Error(`No se pudo borrar el archivo en Google Drive (${res.status}).`);
}

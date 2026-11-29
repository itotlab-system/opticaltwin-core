// Which code is running: this bundle (stamped by vite.config.ts) and the
// server (GET /api/version), so a tab older than the last deploy can tell.
declare const __APP_COMMIT__: string;

export const CLIENT_COMMIT: string =
  typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "unknown";

export type ServerVersion = { commit: string; committedAt: string; branch: string };

export async function fetchServerVersion(): Promise<ServerVersion | null> {
  try {
    const r = await fetch("/api/version");
    return r.ok ? ((await r.json()) as ServerVersion) : null;
  } catch {
    return null;
  }
}

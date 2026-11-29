// Who is editing. The login is one shared password, so the server cannot tell
// lab members apart on its own: each browser is asked for a name once, keeps
// it here, and sends it on every edit as X-OT-Editor. The server tallies it
// per project per day in activity.json (see EDITOR_HEADER in server.py).
//
// Percent-encoded because a header value can only carry Latin-1, and names
// are routinely Japanese; the server unquotes it.

const KEY = "ot.editorName";

/** Mirrors EDITOR_MAX_LEN in server.py, which caps what it records. */
export const EDITOR_NAME_MAX = 40;

export const readEditorName = () => (localStorage.getItem(KEY) ?? "").trim();

export function writeEditorName(name: string) {
  localStorage.setItem(KEY, name.trim().slice(0, EDITOR_NAME_MAX));
}

export function editorHeaders(): Record<string, string> {
  const name = readEditorName();
  const client = { "X-OT-Client": CLIENT_ID };
  return name ? { ...client, "X-OT-Editor": encodeURIComponent(name) } : client;
}

// One id per open tab, sent with every request as X-OT-Client, so the server
// can tell someone else's edit from this tab's own (backend/presence.py).
// Not crypto.randomUUID(): that needs a secure context, and the lab server is
// plain http on the LAN.
export const CLIENT_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);

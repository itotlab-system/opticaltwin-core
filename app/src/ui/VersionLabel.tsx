import { useEffect, useState } from "react";
import { CLIENT_COMMIT, fetchServerVersion, type ServerVersion } from "../version";

// Small grey "v c1866a4" in the gallery header: which code this page and the
// server run. A mismatch means the tab predates a deploy, and the label marks it.
export default function VersionLabel() {
  const [server, setServer] = useState<ServerVersion | null>(null);
  useEffect(() => { fetchServerVersion().then(setServer); }, []);

  const commit = server?.commit ?? CLIENT_COMMIT;
  const stale = server != null && CLIENT_COMMIT !== "unknown"
    && server.commit !== "unknown" && server.commit !== CLIENT_COMMIT;
  const title = [
    `page: ${CLIENT_COMMIT}`,
    server && `server: ${server.commit} (${server.branch}, ${server.committedAt})`,
  ].filter(Boolean).join("\n");

  return (
    <span className="version-label" title={title} data-testid="version-label">
      v {commit}{stale && " ↻"}
    </span>
  );
}

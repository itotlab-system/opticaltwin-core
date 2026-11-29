import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { PresenceState } from "../types";

const HEARTBEAT_MS = 10_000;

// Who else has the open bench up, and whether one of them edited it since this
// tab loaded it. The bench is not refetched automatically: a drag in progress
// or a save still waiting on its debounce would be thrown away, so the banner
// offers a reload and the user picks the moment.
export function usePresence(current: string | null) {
  const [others, setOthers] = useState<PresenceState["others"]>([]);
  const [editedBy, setEditedBy] = useState<string | null>(null);
  // The other-tab edit this tab's bench already includes. null until the first
  // reply after opening, which only sets it: edits before the open are in the
  // bench we loaded.
  const seen = useRef<number | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    setOthers([]);
    setEditedBy(null);
    seen.current = null;
    if (!current) return;
    let active = true;

    const beat = async () => {
      if (document.hidden) return;
      try {
        const reply = await api.presence(current);
        if (!active) return;
        setOthers(reply.others);
        const seq = reply.lastOtherEdit?.seq ?? 0;
        latest.current = seq;
        // A smaller seq means the server restarted and its counter with it.
        if (seen.current === null || seq < seen.current) seen.current = seq;
        else if (seq > seen.current) setEditedBy(reply.lastOtherEdit?.name ?? "");
      } catch {
        // Presence is a courtesy: a missed heartbeat must never disturb editing.
      }
    };

    void beat();
    const timer = window.setInterval(() => { void beat(); }, HEARTBEAT_MS);
    const onVisible = () => { if (!document.hidden) void beat(); };
    const onLeave = () => api.leavePresence(current);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onLeave);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onLeave);
      api.leavePresence(current);
    };
  }, [current]);

  /** Call once the bench has been reloaded: it now includes every edit seen. */
  function markReloaded() {
    seen.current = latest.current;
    setEditedBy(null);
  }

  return { others, editedBy, markReloaded };
}

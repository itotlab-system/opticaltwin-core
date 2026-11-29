"""Who edited a project and when, kept in projects/<n>/activity.json.

Attribution on a trusted LAN, not access control."""

import os
import re
import json
import threading
import datetime
import urllib.parse

from flask import request

from backend import config
from backend import presence
from backend import scene

# --- Who edited: the activity sidecar ---------------------------------------
#
# The login is one shared password, so the server cannot tell lab members apart
# on its own. The client asks each person for a name once, remembers it, and
# sends it on every request as X-OT-Editor. Each landed edit is recorded in
# `projects/<n>/activity.json`:
#
#     {"last": {"name": "山田", "at": 1790150000.12},
#      "days": {"2026-09-23": {"山田": 12, "Smith": 3}}}
#
# `days` is a day-by-name tally, not a log of every drag: enough to count how
# many people edit each month (the adoption goal) and small enough to read in a
# git diff. `last` is the most recent edit made through the app, for the
# gallery card's "山田 · 1 分前に編集": `at` is the layer's mtime right after
# it, and `name` is "" when the edit was anonymous. The card reads its time
# from here, never from the layer's mtime, because the layer is also rewritten
# by things that are not edits -- the autosave's git pull, a data migration
# merged into main, a hand fix on the server -- and the mtime made every card
# say "edited 1 day ago" after each of those (see _last_edit).
#
# Like project.json it lives in the project folder, so rename carries it and the
# autosave commits it -- but a duplicate starts without one, because nobody has
# edited the copy yet. A name is trusted as typed: this records who says they
# edited, on a LAN behind a shared password, and is not access control.
EDITOR_HEADER = "X-OT-Editor"

ACTIVITY_FILE = "activity.json"

EDITOR_MAX_LEN = 40

_ACTIVITY_LOCK = threading.Lock()

def _clean_editor(raw):
    """The editor name from the header, or "" when there is none to record.

    The client percent-encodes it, since a header can only carry Latin-1 and
    names are routinely Japanese. Trimmed, capped and stripped of control
    characters, the same way a folder label is.
    """
    if not isinstance(raw, str) or not raw:
        return ""
    name = urllib.parse.unquote(raw, errors="replace")
    name = re.sub(r"[\x00-\x1f\x7f]", " ", name).strip()
    return name[:EDITOR_MAX_LEN]

def _activity_path(name):
    return os.path.join(config.PROJECTS_DIR, name, ACTIVITY_FILE)

def _read_activity(name):
    """The sidecar, or {} for a missing or unreadable file. Never raises."""
    try:
        with open(_activity_path(name), encoding="utf-8") as fh:
            loaded = json.load(fh)
    except (OSError, ValueError):
        return {}
    return loaded if isinstance(loaded, dict) else {}

def _record_activity(name):
    """Remember this as the last edit, and count it for its editor.

    An anonymous edit -- from the legacy editor or a client too old to ask --
    still becomes `last`, with no name: the edit is real, so the card's time
    must move, but crediting it to whoever edited before would be wrong. Only
    named edits enter the tally, which counts people.
    """
    editor = _clean_editor(request.headers.get(EDITOR_HEADER, ""))
    presence.note_edit(name, editor)
    day = datetime.date.today().isoformat()
    try:
        at = os.path.getmtime(scene.project_setup(name))
    except OSError:
        at = 0.0
    with _ACTIVITY_LOCK:
        activity = _read_activity(name)
        days = activity.get("days")
        if not isinstance(days, dict):
            days = activity["days"] = {}
        if editor:
            counts = days.get(day)
            if not isinstance(counts, dict):
                counts = days[day] = {}
            counts[editor] = int(counts.get(editor, 0) or 0) + 1
        activity["last"] = {"name": editor, "at": at}
        path = _activity_path(name)
        tmp = f"{path}.tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(activity, fh, ensure_ascii=False, indent=2,
                          sort_keys=True)
                fh.write("\n")
            os.replace(tmp, path)
        except OSError:
            # Losing a tally must never fail the edit it was counting.
            pass

def _last_edit(name):
    """(editor, time) of the last edit made through the app, or ("", 0.0).

    The time is the layer's mtime right after that edit; editor is "" when it
    was anonymous or never recorded. Never raises: a missing or malformed
    sidecar is simply a project nobody has edited yet.
    """
    last = _read_activity(name).get("last")
    if not isinstance(last, dict):
        return "", 0.0
    editor, at = last.get("name"), last.get("at")
    if not isinstance(at, (int, float)) or isinstance(at, bool) or at <= 0:
        return "", 0.0
    return (editor if isinstance(editor, str) else ""), float(at)

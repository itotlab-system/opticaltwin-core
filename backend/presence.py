"""Who else has a project open, and whether one of them edited it since.

Each open tab heartbeats `POST /api/projects/<n>/presence` with its own client
id. The reply names the other tabs on that project, so the client can say
"山田 also has this open", and gives the latest edit made by any tab but the
caller, so it can offer a reload instead of letting a stale bench overwrite
someone's work.

Held in memory only, like the undo history: this is who is looking right now,
not scene data, and a server restart simply forgets it. Neither route touches
the layer, so both are exempt from @records_history (_NOT_UNDOABLE in
tests/test_history.py).
"""

import os
import threading
import time

from flask import Blueprint, abort, jsonify, request

from backend import config
from backend import scene

bp = Blueprint("presence", __name__)

# The client id each tab sends on every request, so an edit can be told apart
# from the caller's own. A tab, not a person: one person in two tabs is two.
CLIENT_HEADER = "X-OT-Client"

# Heartbeats come every ~10 s from a visible tab; three missed means it is gone
# (closed without the leave beacon, laptop asleep, tab hidden).
VIEWER_TIMEOUT_S = 30.0

CLIENT_ID_MAX_LEN = 64

_LOCK = threading.Lock()
# project -> {client_id: (editor, last_seen)}
_VIEWERS = {}
# project -> {client_id: (seq, editor)}: each tab's latest edit
_EDITS = {}
# One counter for every project; a list so tests can reset it in place.
_SEQ = [0]

def _clean_client_id(raw):
    if not isinstance(raw, str):
        return ""
    return raw.strip()[:CLIENT_ID_MAX_LEN]

def _require_project(name):
    # Not scene.project_setup(): that may rewrite the layer, far too much for
    # a heartbeat every few seconds from every open tab.
    if not scene.SAFE.match(name):
        abort(400, "bad project name")
    if not os.path.exists(os.path.join(config.PROJECTS_DIR, name, "setup.usda")):
        abort(404, "no such project")

def _body_client_id():
    client_id = _clean_client_id((request.get_json(silent=True, force=True) or {})
                                 .get("clientId"))
    if not client_id:
        abort(400, "clientId required")
    return client_id

def note_edit(name, editor):
    """Remember that the requesting tab just edited `name`.

    Called from activity._record_activity, so it sees exactly the edits that
    are recorded there. A request without a client id (an older client, the
    legacy editor) is still an edit someone else made, so it is kept under ""
    and reported to every tab.
    """
    client_id = _clean_client_id(request.headers.get(CLIENT_HEADER, ""))
    with _LOCK:
        _SEQ[0] += 1
        _EDITS.setdefault(name, {})[client_id] = (_SEQ[0], editor)

def _last_other_edit(name, client_id):
    edits = [(seq, editor) for cid, (seq, editor) in _EDITS.get(name, {}).items()
             if cid != client_id]
    if not edits:
        return None
    seq, editor = max(edits)
    return {"seq": seq, "name": editor}

@bp.post("/api/projects/<name>/presence")
def heartbeat(name):
    from backend.activity import EDITOR_HEADER, _clean_editor
    _require_project(name)
    client_id = _body_client_id()
    editor = _clean_editor(request.headers.get(EDITOR_HEADER, ""))
    now = time.monotonic()
    with _LOCK:
        viewers = _VIEWERS.setdefault(name, {})
        for cid, (_, seen) in list(viewers.items()):
            if now - seen > VIEWER_TIMEOUT_S:
                del viewers[cid]
        viewers[client_id] = (editor, now)
        others = [{"name": who} for cid, (who, _) in sorted(viewers.items(),
                                                            key=lambda kv: kv[1][1])
                  if cid != client_id]
        last = _last_other_edit(name, client_id)
    return jsonify(others=others, lastOtherEdit=last)

@bp.post("/api/projects/<name>/presence/leave")
def leave(name):
    if not scene.SAFE.match(name):
        abort(400, "bad project name")
    client_id = _body_client_id()
    with _LOCK:
        _VIEWERS.get(name, {}).pop(client_id, None)
    return jsonify(ok=True)

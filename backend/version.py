"""Which code is this server running? (`GET /api/version`)

A deployed server is a git clone, so git itself knows the
answer. It is read once, when the server starts: the running Python does not
change until a restart, even if a later `git pull` moves the checkout, so a
value read per request could claim code the process has not loaded.

Open without the login (see auth.require_login) so a plain
`curl http://<server>:8000/api/version`, or a deploy script, can ask.
"""
import subprocess

from flask import Blueprint, jsonify

from backend import config

bp = Blueprint("version", __name__)

UNKNOWN = "unknown"


def _git(*args):
    try:
        out = subprocess.run(
            ["git", *args], cwd=config.ROOT_DIR, capture_output=True,
            text=True, timeout=5, check=True,
        )
    except (OSError, subprocess.SubprocessError):
        return UNKNOWN
    return out.stdout.strip() or UNKNOWN


def read_version():
    return dict(
        commit=_git("rev-parse", "--short=7", "HEAD"),
        committedAt=_git("log", "-1", "--format=%cI"),
        branch=_git("rev-parse", "--abbrev-ref", "HEAD"),
    )


_VERSION = read_version()


@bp.get("/api/version")
def version():
    return jsonify(_VERSION)

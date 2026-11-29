"""Gzip large JSON responses on the way out.

A full project payload is the CAD meshes as JSON float text: a 50-part CAD
bench is 52 MB, ~4 s on a 100 Mbit lab link. Float text compresses
~4x even at gzip's fastest level (13 MB, 0.24 s to compress), so opening a
bench gets faster wherever the network, not the server, is the slow part.

Level 1 on purpose: level 6 squeezes only 13 MB -> 10 MB more but takes
~1.35 s, which on a gigabit link makes a bench open *slower* than sending it
plain. Small responses (moves are ~6 kB) are not worth the CPU and are left
alone, as is anything already encoded (the cached library previews).
"""

import gzip

from flask import Blueprint, request

bp = Blueprint("compression", __name__)

MIN_SIZE = 64 * 1024
LEVEL = 1


@bp.after_app_request
def gzip_large_json(response):
    if (
        response.status_code != 200
        or response.mimetype != "application/json"
        or response.direct_passthrough
        or response.is_streamed
        or "Content-Encoding" in response.headers
        or "gzip" not in request.headers.get("Accept-Encoding", "")
    ):
        return response
    data = response.get_data()
    if len(data) < MIN_SIZE:
        return response
    response.set_data(gzip.compress(data, compresslevel=LEVEL))
    response.headers["Content-Encoding"] = "gzip"
    response.vary.add("Accept-Encoding")
    return response

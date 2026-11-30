"""Admin CAD import: upload a STEP, check how it faces the beam, add it to the
catalogue.

Off unless OT_ADMIN_PASSWORD is set (config.ADMIN_PASSWORD): every route then
answers 404, so lab members see no change. With it set, an admin unlocks this
browser's session once with that password.

The flow is a job held in memory:

    upload   -> the STEP is checked and saved under .cad_import/<job>/, then
                converted there in the background (never into the catalogue)
    recipe   -> the admin turns it (forward axis, roll, origin); it is
                converted again with that recipe
    commit   -> converted once more with the look as well (colors, opacity,
                metalness, which the browser previews by itself), then STEP,
                recipe and model move to cad/<Group>/ and
                components/<Group>/<name>/, where the catalogue finds them
    cancel   -> the upload is thrown away

`edit` opens a part already in the catalogue the same way: its STEP stays
where it is, its own recipe is the starting point, and commit rewrites that
recipe and replaces its model -- for every project that places it.

What lands is exactly what the catalogue sync would have made from a STEP
dropped into cad/<Group>/ with that recipe beside it, so an imported part is
maintained the same way as every other one afterwards.

The jobs live in memory, like the undo history: a restart forgets uncommitted
uploads (their folders stay in .cad_import/ and can be deleted by hand). None
of this touches a project, so there is nothing to undo.
"""

import hmac
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import uuid

from flask import Blueprint, abort, jsonify, request, session
from pxr import Sdf

from opticaltwin import cad_recipes
from opticaltwin import usd_utility as uu

from backend import catalog, config, library

# Where cad_importer.record_import_pose notes how the STEP was turned. Spelled
# out rather than imported: the importer needs OCP, which the server may lack.
IMPORT_POSE_KEY = "opticaltwinImport"

bp = Blueprint("cad_import", __name__)

STAGING_DIR = ".cad_import"
# The largest STEP in cad/ today is a 31 MB laser.
MAX_STEP_BYTES = 64 * 1024 * 1024
# A few seconds for most parts and under a minute for the big lasers; past this
# the file is not something the bench should be carrying anyway.
CONVERT_TIMEOUT_S = 300
STEP_EXTENSIONS = (".step", ".stp")
# Becomes a folder name and part of an asset path: no separators, no dots first.
PART_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
JOB_ID = re.compile(r"^[0-9a-f]{32}$")


class ConversionError(Exception):
    """The converter could not make a model from the upload."""


# job id -> {"group", "type", "name", "ext", "recipe", "status", "error",
#            "generation", "source" (an existing part's STEP, else None),
#            "committing", "asset"}.
# status: converting | ready | failed | committed.
_JOBS = {}
_JOBS_LOCK = threading.Lock()
# One conversion at a time: each can take a CPU core and a few hundred MB.
_CONVERT_LOCK = threading.Lock()


def _error(status, message):
    return jsonify(ok=False, error=message), status


def _require_admin():
    if not config.ADMIN_PASSWORD:
        abort(404)
    if not session.get("admin"):
        abort(403)


def _groups():
    return {group: (component_type, axis) for group, component_type, axis in catalog.CAD_GROUPS}


def _cad_group_dir(group):
    return os.path.join(config.ROOT_DIR, "cad", group)


def _job_dir(job_id):
    return os.path.join(config.ROOT_DIR, STAGING_DIR, job_id)


def _job_step(job_id, job):
    return job["source"] or os.path.join(_job_dir(job_id), "source" + job["ext"])


def _job_model(job_id):
    return os.path.join(_job_dir(job_id), uu.MODEL_FILE)


def _get_job(job_id):
    if not JOB_ID.match(job_id):
        abort(404)
    job = _JOBS.get(job_id)
    if job is None:
        abort(404)
    return job


def _name_taken_files(group, name):
    """True if cad/ or components/ already has a part of this name."""
    wanted = name.lower()
    cad_dir = _cad_group_dir(group)
    if os.path.isdir(cad_dir):
        for filename in os.listdir(cad_dir):
            stem, extension = os.path.splitext(filename)
            if extension.lower() in STEP_EXTENSIONS and stem.lower() == wanted:
                return True
    lib_dir = os.path.join(config.LIB_DIR, group)
    return os.path.isdir(lib_dir) and any(
        entry.lower() == wanted for entry in os.listdir(lib_dir)
    )


def _name_taken(group, name):
    """...or a new upload still waiting under that name."""
    if _name_taken_files(group, name):
        return True
    wanted = name.lower()
    with _JOBS_LOCK:
        return any(
            job["group"] == group and job["name"].lower() == wanted
            and not job["source"]
            for job in _JOBS.values()
        )


def _run_importer(argv, timeout):
    """Convert in a child process, so a crash or a hang cannot take the server."""
    try:
        result = subprocess.run(
            [sys.executable, "-m", "opticaltwin.cad_importer", *argv],
            # Where the opticaltwin package is, whatever ROOT_DIR points at.
            cwd=os.path.dirname(os.path.dirname(os.path.abspath(cad_recipes.__file__))),
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        raise ConversionError(
            f"conversion took longer than {timeout // 60} minutes"
        ) from exc
    if result.returncode != 0:
        raise ConversionError(
            _failure_reason(result.stderr or result.stdout or "")
            or f"the converter exited with {result.returncode}"
        )


def _failure_reason(output):
    """The last line of a traceback without its exception class, or argparse's."""
    lines = [line.strip() for line in output.strip().splitlines() if line.strip()]
    if not lines:
        return ""
    head, _, message = lines[-1].partition(": ")
    return message if message and re.fullmatch(r"[\w.]+(Error|Exception)", head) else lines[-1]


def _spawn(target):
    threading.Thread(target=target, daemon=True).start()


def _effective_recipe(job):
    """The group defaults under the admin's recipe, as the catalogue sync merges them."""
    base = cad_recipes.group_recipe(_cad_group_dir(job["group"]))
    return cad_recipes.merge_recipes(base, job["recipe"])


def _new_job(group, name, extension, source=None, recipe=None):
    return {
        "group": group,
        "type": _groups()[group][0],
        "name": name,
        "ext": extension,
        "recipe": recipe or {},
        "status": "converting",
        "error": "",
        "generation": 0,
        "source": source,
        "committing": False,
        "asset": None,
    }


def _start_conversion(job_id, final=False):
    """Convert in the background: the shape only, or (final) everything, then commit."""
    with _JOBS_LOCK:
        job = _JOBS[job_id]
        job["generation"] += 1
        job["status"], job["error"] = "converting", ""
        job["committing"] = final
        generation = job["generation"]
        recipe = _effective_recipe(job)
        if not final:
            recipe = cad_recipes.shape_recipe(recipe)
        default_axis = _groups()[job["group"]][1]
        argv = [
            _job_step(job_id, job),
            "--type", job["type"],
            # The importer special-cases some families by this name (lasers).
            "--component-name", f"{job['group']}/{job['name']}",
            f"--source-forward-axis={recipe.get('forward_axis', default_axis)}",
            *cad_recipes.importer_arguments(recipe),
            "--output", _job_model(job_id),
        ]

    def convert():
        status, error = "ready", ""
        try:
            with _CONVERT_LOCK:
                _run_importer(argv, CONVERT_TIMEOUT_S)
            # The registry may still hold the previous conversion of this path.
            layer = Sdf.Layer.Find(_job_model(job_id))
            if layer is not None:
                layer.Reload()
        except ConversionError as exc:
            status, error = "failed", str(exc)
        with _JOBS_LOCK:
            job = _JOBS.get(job_id)
            # A newer recipe was sent while this ran: its result decides.
            if job is None or job["generation"] != generation:
                return
            if status == "ready" and job["committing"]:
                try:
                    job["asset"] = _land(job_id, job)
                    status = "committed"
                except (OSError, _NameTaken) as exc:
                    status, error = "failed", str(exc)
            job["status"], job["error"] = status, error
            job["committing"] = False

    _spawn(convert)


class _NameTaken(Exception):
    pass


def _land(job_id, job):
    """Move the finished model (and a new part's STEP) into cad/ and components/."""
    group, name = job["group"], job["name"]
    cad_dir = _cad_group_dir(group)
    if job["source"]:
        step_path = job["source"]
        stem = os.path.splitext(os.path.basename(step_path))[0]
    else:
        if _name_taken_files(group, name):
            raise _NameTaken(f"{group}/{name} already exists; choose another name")
        os.makedirs(cad_dir, exist_ok=True)
        step_path = os.path.join(cad_dir, name + job["ext"])
        shutil.move(_job_step(job_id, job), step_path)
        stem = name
    recipe_path = cad_recipes.recipe_path(step_path)
    if job["recipe"]:
        with open(recipe_path, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(job["recipe"], handle, indent=2, ensure_ascii=False)
            handle.write("\n")
    elif os.path.isfile(recipe_path):
        # Every fix was taken out again: the part is converted as it comes.
        os.remove(recipe_path)
    model_dir = os.path.join(config.LIB_DIR, group, stem)
    os.makedirs(model_dir, exist_ok=True)
    model_path = os.path.join(model_dir, uu.MODEL_FILE)
    # os.replace over the old model: a reader never sees a half-written file.
    os.replace(_job_model(job_id), model_path)
    # Newer than its STEP, or the catalogue sync would convert it again.
    os.utime(model_path, None)
    shutil.rmtree(_job_dir(job_id), ignore_errors=True)
    return f"{group}/{stem}.usda"


def _projects_using(group, stem):
    """Projects whose layer references this catalogue part (by its model path)."""
    needle = f"components/{group}/{stem}/{uu.MODEL_FILE}"
    using = []
    if not os.path.isdir(config.PROJECTS_DIR):
        return using
    for project in sorted(os.listdir(config.PROJECTS_DIR)):
        layer = os.path.join(config.PROJECTS_DIR, project, "setup.usda")
        try:
            with open(layer, encoding="utf-8") as handle:
                if needle in handle.read():
                    using.append(project)
        except OSError:
            continue
    return using


@bp.get("/api/admin/status")
def admin_status():
    enabled = bool(config.ADMIN_PASSWORD)
    return jsonify(enabled=enabled, admin=enabled and bool(session.get("admin")))


@bp.post("/api/admin/login")
def admin_login():
    if not config.ADMIN_PASSWORD:
        abort(404)
    password = (request.get_json(silent=True) or {}).get("password", "")
    if hmac.compare_digest(str(password), config.ADMIN_PASSWORD):
        session["admin"] = True
        return jsonify(ok=True)
    return jsonify(ok=False, code="invalid_password"), 401


@bp.post("/api/admin/logout")
def admin_logout():
    session.pop("admin", None)
    return jsonify(ok=True)


@bp.get("/api/admin/cad/groups")
def import_groups():
    _require_admin()
    return jsonify(groups=[
        {"group": group, "type": component_type, "forwardAxis": axis}
        for group, component_type, axis in catalog.CAD_GROUPS
    ])


@bp.post("/api/admin/cad/import")
def import_step():
    _require_admin()
    group = request.form.get("group", "")
    name = request.form.get("name", "").strip()
    upload = request.files.get("file")
    if group not in _groups():
        return _error(400, "choose one of the catalogue groups")
    if not PART_NAME.match(name):
        return _error(
            400,
            "the part name must be letters, digits, '.', '_' or '-' (at most 64)",
        )
    if upload is None:
        return _error(400, "no file was sent")
    extension = os.path.splitext(upload.filename or "")[1].lower()
    if extension not in STEP_EXTENSIONS:
        return _error(400, "the file must be a .step or .stp file")
    data = upload.read(MAX_STEP_BYTES + 1)
    if len(data) > MAX_STEP_BYTES:
        return _error(400, f"the file is larger than {MAX_STEP_BYTES // 2**20} MB")
    if not data.lstrip(b"\xef\xbb\xbf \t\r\n").startswith(b"ISO-10303-21"):
        return _error(
            400,
            "this is not a STEP file (an incomplete download or an HTML page?)",
        )
    if _name_taken(group, name):
        return _error(409, f"{group}/{name} already exists; choose another name")

    job_id = uuid.uuid4().hex
    job = _new_job(group, name, extension)
    os.makedirs(_job_dir(job_id), exist_ok=True)
    with open(_job_step(job_id, job), "wb") as handle:
        handle.write(data)
    with _JOBS_LOCK:
        _JOBS[job_id] = job
    _start_conversion(job_id)
    return jsonify(ok=True, job=job_id)


@bp.post("/api/admin/cad/edit")
def edit_part():
    """Open a catalogue part converted from cad/<Group>/ in the import dialog."""
    _require_admin()
    asset = str((request.get_json(silent=True) or {}).get("asset", ""))
    group, _, rest = asset.partition("/")
    stem = rest.removesuffix(".usda")
    if group not in _groups() or not PART_NAME.match(stem) or "/" in stem:
        return _error(400, "only parts converted from a STEP in cad/<Group>/ can be edited")
    cad_dir = _cad_group_dir(group)
    source = None
    if os.path.isdir(cad_dir):
        for filename in os.listdir(cad_dir):
            file_stem, extension = os.path.splitext(filename)
            if extension.lower() in STEP_EXTENSIONS and file_stem == stem:
                source = os.path.join(cad_dir, filename)
    if source is None:
        return _error(404, f"there is no STEP for {group}/{stem} in cad/{group}/")
    own = cad_recipes.recipe_path(source)
    try:
        recipe = cad_recipes.load_recipe_file(own) if os.path.isfile(own) else {}
    except cad_recipes.RecipeError as exc:
        return _error(400, str(exc))

    job_id = uuid.uuid4().hex
    job = _new_job(group, stem, os.path.splitext(source)[1].lower(), source, recipe)
    os.makedirs(_job_dir(job_id), exist_ok=True)
    with _JOBS_LOCK:
        _JOBS[job_id] = job
    _start_conversion(job_id)
    return jsonify(ok=True, job=job_id)


@bp.get("/api/admin/cad/jobs/<job_id>")
def import_job(job_id):
    _require_admin()
    job = _get_job(job_id)
    with _JOBS_LOCK:
        body = {
            "job": job_id,
            "group": job["group"],
            "type": job["type"],
            "name": job["name"],
            "recipe": job["recipe"],
            "groupRecipe": cad_recipes.group_recipe(_cad_group_dir(job["group"])),
            "status": job["status"],
            "error": job["error"],
            "existing": bool(job["source"]),
            "committing": job["committing"],
        }
        if job["status"] == "committed":
            body["asset"] = job["asset"]
            # Reported once; the job is done.
            _JOBS.pop(job_id, None)
    if job["source"]:
        body["usedIn"] = _projects_using(job["group"], job["name"])
    if body["status"] == "ready":
        pose = _converted_pose(job_id)
        if pose:
            body["pose"] = {"forwardAxis": pose[0], "rollDeg": pose[1], "origin": pose[2]}
        asset = f"{job['group']}/{job['name']}.usda"
        body["preview"] = library._build_model_preview(
            _job_model(job_id), asset, cad_derived=True, with_geometry=True
        )
    return jsonify(body)


def _recipe_from_request():
    recipe = request.get_json(silent=True)
    cad_recipes.validate_recipe(recipe)
    return recipe


@bp.post("/api/admin/cad/jobs/<job_id>/recipe")
def import_recipe(job_id):
    """Store the admin's recipe; convert again only if it changes the shape."""
    _require_admin()
    job = _get_job(job_id)
    try:
        recipe = _recipe_from_request()
    except cad_recipes.RecipeError as exc:
        return _error(400, str(exc))
    with _JOBS_LOCK:
        reshaped = (
            cad_recipes.shape_recipe(recipe) != cad_recipes.shape_recipe(job["recipe"])
            or job["status"] == "failed"
        )
        job["recipe"] = recipe
    if reshaped:
        _start_conversion(job_id)
    return jsonify(ok=True, converting=reshaped)


def _converted_pose(job_id):
    """(forward_axis, roll_deg, origin) the last conversion actually used, or None."""
    layer = Sdf.Layer.FindOrOpen(_job_model(job_id))
    pose = layer.customLayerData.get(IMPORT_POSE_KEY) if layer else None
    if not pose:
        return None
    return (
        str(pose["sourceForwardAxis"]),
        float(pose["sourceRollDeg"]),
        [float(v) for v in pose["sourceOrigin"]],
    )


@bp.post("/api/admin/cad/jobs/<job_id>/transform")
def import_transform(job_id):
    """Turn and move the converted part, as the admin did in the preview.

    Body: {"recipe": the admin's current recipe, "rotation": 3x3 quarter turns,
    "translation": [x, y, z] mm}, both in the converted model's own frame.
    The answer is the recipe that draws it so; it is converted again.
    """
    _require_admin()
    job = _get_job(job_id)
    body = request.get_json(silent=True) or {}
    recipe = body.get("recipe", job["recipe"])
    try:
        cad_recipes.validate_recipe(recipe)
        translation = [float(v) for v in body.get("translation", (0, 0, 0))]
        if len(translation) != 3:
            raise ValueError
    except cad_recipes.RecipeError as exc:
        return _error(400, str(exc))
    except (TypeError, ValueError):
        return _error(400, "translation must be three numbers")
    if job["status"] != "ready":
        return _error(409, "the part is not converted yet")
    pose = _converted_pose(job_id)
    if pose is None:
        return _error(409, "this conversion has no pose recorded; apply it once first")
    try:
        axis, roll, origin = cad_recipes.turned_pose(
            *pose, body.get("rotation", ((1, 0, 0), (0, 1, 0), (0, 0, 1))), translation
        )
    except cad_recipes.RecipeError as exc:
        return _error(400, str(exc))
    # All three written out: AUTO and the auto-centring would otherwise pick
    # again, from scratch, on the next conversion.
    recipe = {**recipe, "forward_axis": axis, "roll_deg": roll, "origin": origin}
    with _JOBS_LOCK:
        job["recipe"] = recipe
    _start_conversion(job_id)
    return jsonify(ok=True, recipe=recipe)


@bp.post("/api/admin/cad/jobs/<job_id>/commit")
def import_commit(job_id):
    """Convert once more with the whole recipe (the look included), then land it.

    Answers at once; the job reports "committed" (with the asset) when done.
    A body, if sent, is the final recipe.
    """
    _require_admin()
    job = _get_job(job_id)
    if request.get_data(cache=True):
        try:
            recipe = _recipe_from_request()
        except cad_recipes.RecipeError as exc:
            return _error(400, str(exc))
        with _JOBS_LOCK:
            job["recipe"] = recipe
    # "converting" is fine too: the client applies a placement and commits in
    # one go, and the final conversion supersedes the one still running.
    if job["status"] not in ("ready", "converting") or job["committing"]:
        return _error(409, "the part is not converted yet")
    if not job["source"] and _name_taken_files(job["group"], job["name"]):
        return _error(409, f"{job['group']}/{job['name']} already exists; choose another name")
    _start_conversion(job_id, final=True)
    with _JOBS_LOCK:
        return jsonify(ok=True, status=job["status"], asset=job["asset"])


@bp.post("/api/admin/cad/jobs/<job_id>/cancel")
def import_cancel(job_id):
    _require_admin()
    _get_job(job_id)
    with _JOBS_LOCK:
        _JOBS.pop(job_id, None)
    # Only the staging folder: an edited part's STEP lives in cad/.
    shutil.rmtree(_job_dir(job_id), ignore_errors=True)
    return jsonify(ok=True)

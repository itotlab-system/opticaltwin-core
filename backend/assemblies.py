"""Build a mounted part in a 2D editor, then place it: a main part + its supports.

Ported from the IDW exhibition demo's FreeBench and made generic. The builder
starts from one **main part** (any catalogue part that is not a support: lens,
laser, mirror, camera, ...) and pairs it with **supports** picked from their own
list (mount, holder, post). The client edits each member's pose in front /
side / top views — XY relative to the main part, Z above the board top — and
the server references each chosen catalogue model fresh, so any optic can be
paired with any support.

Six main parts have a verified starting layout from the demo bench
(`project_templates/assembly_recipes/`, read by GET /api/assemblies); any other
main part starts from the lens recipe's supports and is adjusted by hand.

Placed members are grouped and tagged `optics:assemblyKey` (= ASSEMBLY_KEY) and
`optics:assemblySource` (= the member's slot id, "main" for the main part), so
the group can be reopened in the builder later.
"""
import json
import math
import os
import re
import threading
import uuid
from functools import lru_cache

from flask import Blueprint, abort, jsonify, request
from pxr import Sdf, Usd

from opticaltwin import optics_lib as ol
from opticaltwin import usd_utility as uu
from backend import config, scene
from backend.beam import _beam_path
from backend.groups import _groups, _write_groups
from backend.history import records_history
from backend.payload import _move_payload, _project_components, _project_payload
from backend.placement import (
    _board_top, _catalog_asset_type, _placement_xform_values, _replace_component_reference,
    _set_custom_attr, _set_xform, _string_attr, _unique_component_name,
)

bp = Blueprint("assemblies", __name__)

RECIPE_DIR = os.path.join(config.ROOT_DIR, "project_templates", "assembly_recipes")
_LOCK = threading.RLock()
ASSEMBLY_KEY = "assembly"
MAIN = "main"
SUPPORT_TYPES = ("mount", "holder", "post")
_SLOT_ID = re.compile(r"^(main|(mount|holder|post)(_[2-9])?)$")
# Geometry stays out of the recipe list: a CAD mesh is ~650 kB a part (the list
# was 32 MB with it). The client fetches each model via /api/library/preview.
_GEOMETRY_KEYS = ("meshes", "primitives")


def _definitions():
    with open(os.path.join(RECIPE_DIR, "catalog.json"), encoding="utf-8") as f:
        return json.load(f)["parts"]


def _slot_ids(members, anchor):
    """Recipe prim names -> slot ids: main, mount, holder, holder_2, post, ..."""
    seen, out = {}, {}
    for c in members:
        if c["name"] == anchor:
            out[c["name"]] = MAIN
            continue
        n = seen[c["type"]] = seen.get(c["type"], 0) + 1
        out[c["name"]] = c["type"] if n == 1 else f"{c['type']}_{n}"
    return out


@lru_cache(maxsize=1)
def _recipes_cached(_mtimes):
    stage = Usd.Stage.Open(os.path.join(RECIPE_DIR, "setup.usda"))
    components = {c["name"]: c for c in _project_components(stage)}
    board_z = _board_top(stage)
    out = []
    for part in _definitions():
        anchor = components[part["anchor"]]
        members = [components[n] for n in part["members"]]
        ids = _slot_ids(members, part["anchor"])
        out.append(dict(key=part["key"], label=part["label"], mainAsset=anchor["asset"],
                        members=[dict(id=ids[c["name"]], type=c["type"], asset=c["asset"],
                                      x=c["x"] - anchor["x"], y=c["y"] - anchor["y"],
                                      z=c["z"] - board_z, rotX=c["rotX"], rotY=c["rotY"],
                                      rotZ=c["rotZ"]) for c in members]))
    return out


def recipes():
    """The verified layouts, or [] when there are none to read.

    The public export ships no recipe files -- they are built from the lab's own
    CAD parts -- and an empty list makes the client hide the 2D builder.
    """
    try:
        mtimes = tuple(os.stat(os.path.join(RECIPE_DIR, f)).st_mtime_ns
                       for f in ("catalog.json", "setup.usda"))
    except FileNotFoundError:
        return []
    return _recipes_cached(mtimes)


@bp.get("/api/assemblies")
def list_assemblies():
    """Verified starting layouts, keyed by their main part's asset."""
    return jsonify(recipes=recipes(), supportTypes=list(SUPPORT_TYPES))


def _finite(value, limit):
    return (not isinstance(value, bool) and isinstance(value, (int, float))
            and math.isfinite(value) and abs(value) <= limit)


def _validated(body, *, placing):
    if not isinstance(body, dict):
        abort(400, "Expected an assembly")
    if placing and not all(_finite(body.get(a), 10000) for a in ("x", "y")):
        abort(400, "Invalid placement coordinates")
    requested = body.get("members")
    if not isinstance(requested, list) or not 1 <= len(requested) <= 12:
        abort(400, "Invalid assembly members")
    library = set(ol.component_library_assets(config.LIB_DIR))
    poses = {}
    for member in requested:
        if not isinstance(member, dict):
            abort(400, "Invalid member")
        slot = member.get("name")
        if not isinstance(slot, str) or not _SLOT_ID.match(slot) or slot in poses:
            abort(400, "Unknown or duplicate member")
        asset = member.get("asset")
        if asset not in library:
            abort(400, "Unknown catalogue part")
        kind = _catalog_asset_type(asset)
        wanted = slot.split("_")[0]
        if (kind in SUPPORT_TYPES) == (wanted == MAIN) or (wanted != MAIN and kind != wanted):
            abort(400, "That part does not fit this slot")
        if not all(_finite(member.get(a), 1000) for a in ("x", "y")):
            abort(400, "Invalid member position")
        if not _finite(member.get("z"), 300) or member["z"] < 0:
            abort(400, "Invalid member height")
        if not all(_finite(member.get(a), 3600) for a in ("rotX", "rotY", "rotZ")):
            abort(400, "Invalid member rotation")
        poses[slot] = dict(member)
    main = poses.get(MAIN)
    if main is None:
        abort(400, "The main part is required")
    if main["x"] != 0 or main["y"] != 0:
        abort(400, "The main part must stay at the placement origin")
    return poses


def _new_member(stage, root, asset, taken):
    name = re.sub(r"[^A-Za-z0-9_]", "_", os.path.basename(uu.get_component_name(asset)))
    name = _unique_component_name(stage, root, name, taken=taken)
    proj_dir = os.path.dirname(stage.GetRootLayer().realPath)
    rel = uu.get_relative_component_usda_path(config.LIB_DIR, uu.get_component_name(asset), proj_dir)
    ol.place(stage, root, name, rel, 0.0, 0.0, 0.0)
    return name


def _author(stage, prim, slot, pose, ox, oy, board_z):
    # Re-authored the standard way (../../components/...), also on a swap.
    _replace_component_reference(prim, pose["asset"], os.path.dirname(stage.GetRootLayer().realPath))
    _set_xform(prim, ox + pose["x"], oy + pose["y"], board_z + pose["z"],
               pose["rotX"], pose["rotY"], pose["rotZ"])
    _set_custom_attr(prim, "assemblyKey", ASSEMBLY_KEY)
    _set_custom_attr(prim, "assemblySource", slot)


def _link_supports(stage, root, mapping, poses):
    """Pair holder <-> post by slot (holder with post, holder_2 with post_2)."""
    for name in mapping.values():
        prim = stage.GetPrimAtPath(f"{root}/{name}")
        for key in ("pairedPost", "pairedHolder", "holderZOffset_mm"):
            prim.RemoveProperty(f"optics:{key}")
    for slot, holder_name in mapping.items():
        if not slot.startswith("holder"):
            continue
        post_slot = "post" + slot[len("holder"):]
        if post_slot not in mapping:
            continue
        holder = stage.GetPrimAtPath(f"{root}/{holder_name}")
        post = stage.GetPrimAtPath(f"{root}/{mapping[post_slot]}")
        _set_custom_attr(holder, "pairedPost", mapping[post_slot])
        _set_custom_attr(post, "pairedHolder", holder_name)
        _set_custom_attr(post, "holderZOffset_mm",
                         float(poses[post_slot]["z"] - poses[slot]["z"]),
                         Sdf.ValueTypeNames.Double)


def _group_name(poses):
    return os.path.basename(uu.get_component_name(poses[MAIN]["asset"])).removesuffix("-Step")


@bp.post("/api/projects/<name>/assemblies")
@records_history
def add_assembly(name):
    """Place one built assembly and its group in a single USD save.

    Answers like `add`: the light move payload plus the new parts (`added`)
    and the groups, so the client merges instead of re-reading every mesh.
    """
    body = request.get_json(silent=True)
    poses = _validated(body, placing=True)
    with _LOCK:
        stage = Usd.Stage.Open(scene.project_setup(name))
        root = str(stage.GetDefaultPrim().GetPath())
        board_z = _board_top(stage)
        mapping = {}
        for slot, pose in poses.items():
            mapping[slot] = _new_member(stage, root, pose["asset"], set(mapping.values()))
            _author(stage, stage.GetPrimAtPath(f"{root}/{mapping[slot]}"), slot, pose,
                    body["x"], body["y"], board_z)
        _link_supports(stage, root, mapping, poses)
        members = list(mapping.values())
        if len(members) > 1:
            groups = _groups(stage)
            groups.append(dict(id=f"g-{uuid.uuid4().hex[:12]}", name=_group_name(poses),
                               members=members))
            _write_groups(stage, groups)
        stage.GetRootLayer().Save()
        payload = _move_payload(name, stage)
        payload.update(ok=True, names=members, groups=_groups(stage),
                       added=_project_components(stage, only_names=set(members)),
                       beamPath=_beam_path(stage))
        return jsonify(payload)


@bp.post("/api/projects/<name>/assemblies/update")
@records_history
def update_assembly(name):
    """Rebuild a placed assembly's group from its edited 2D layout, in place.

    Full payload: a swapped model keeps its prim name, which a merge would not
    redraw.
    """
    body = request.get_json(silent=True)
    poses = _validated(body, placing=False)
    group_id = body.get("groupId")
    if not isinstance(group_id, str) or not group_id:
        abort(400, "Missing assembly group")
    with _LOCK:
        stage = Usd.Stage.Open(scene.project_setup(name))
        root = str(stage.GetDefaultPrim().GetPath())
        groups = _groups(stage)
        group = next((g for g in groups if g["id"] == group_id), None)
        if group is None:
            abort(404, "No such assembly")
        mapping = {}
        for current in group["members"]:
            prim = stage.GetPrimAtPath(f"{root}/{current}")
            slot = _string_attr(prim, "assemblySource")
            if _string_attr(prim, "assemblyKey") != ASSEMBLY_KEY or not slot or slot in mapping:
                abort(400, "Group is not a built assembly")
            mapping[slot] = current
        if MAIN not in mapping:
            abort(400, "Assembly has no main part")
        ox, oy, *_ = _placement_xform_values(stage.GetPrimAtPath(f"{root}/{mapping[MAIN]}"))
        board_z = _board_top(stage)
        for slot in [s for s in mapping if s not in poses]:
            stage.RemovePrim(Sdf.Path(f"{root}/{mapping.pop(slot)}"))
        for slot, pose in poses.items():
            if slot not in mapping:
                mapping[slot] = _new_member(stage, root, pose["asset"], set(mapping.values()))
            _author(stage, stage.GetPrimAtPath(f"{root}/{mapping[slot]}"), slot, pose,
                    ox, oy, board_z)
        _link_supports(stage, root, mapping, poses)
        group["members"] = list(mapping.values())
        _write_groups(stage, groups)
        stage.GetRootLayer().Save()
        payload = _project_payload(name, stage)
        payload.update(ok=True, names=group["members"])
        return jsonify(payload)

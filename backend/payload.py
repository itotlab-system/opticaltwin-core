import gzip
import os
import threading
from collections import OrderedDict
from typing import Any, Literal, NamedTuple, NotRequired, TypedDict

from pxr import Usd

from opticaltwin import optics_lib as ol
from opticaltwin import usd_utility as uu
from opticaltwin import beam_tracer

from backend import config
from backend import catalog
from backend import components
from backend import library
from backend import scene
from backend.beam import (
    _apply_beam_shape,
    _beam_path,
    _beam_segments,
    _beam_shape,
    _laser_emission_segments,
    _resolve_beam_path,
)
from backend.board import BOARD_MODEL_ORDER, _board
from backend.callouts import _callouts
from backend.components import (
    LASER_APERTURE_OFFSET_MM,
    _beam_physics_metadata,
    _component_asset_name,
    _component_model_pose,
    _component_primitives,
    _rod_asset_shoulder_offsets,
)
from backend.groups import _groups
from backend.history import _history_state
from backend.pins import _pins
from backend.placement import _placement_xform_values
from backend.scene import _component_prims, _optics_attrs

_ASSET_CACHE_MAX_ENTRIES = 128

_ASSET_CACHE = OrderedDict()

_ASSET_CACHE_LOCK = threading.Lock()

PLACEMENT_ATTR_KEYS = (
    "pairedPost", "pairedHolder", "holderZOffset_mm",
    "laserOn", "assemblyKey", "assemblySource",
)

def _asset_cache_get(key):
    with _ASSET_CACHE_LOCK:
        cached = _ASSET_CACHE.get(key)
        if cached is not None:
            _ASSET_CACHE.move_to_end(key)
        return cached

def _asset_cache_put(key, value):
    with _ASSET_CACHE_LOCK:
        _ASSET_CACHE[key] = value
        _ASSET_CACHE.move_to_end(key)
        while len(_ASSET_CACHE) > _ASSET_CACHE_MAX_ENTRIES:
            _ASSET_CACHE.popitem(last=False)

class _AssetData(NamedTuple):
    model_pose: components.ModelPose
    type: Any
    attrs: dict
    meshes: list
    primitives: list


def _load_asset_arrays(geometry_path, transparent_points_only):
    asset_stage = Usd.Stage.Open(geometry_path)
    if asset_stage is None or not asset_stage.GetDefaultPrim().IsValid():
        return None
    asset_root = asset_stage.GetDefaultPrim()
    asset_type = asset_root.GetAttribute("optics:type")
    return _AssetData(
        model_pose=_component_model_pose(asset_stage, asset_root),
        type=asset_type.Get() if asset_type and asset_type.HasAuthoredValue() else None,
        attrs=_optics_attrs(asset_root),
        meshes=components._component_mesh_arrays(
            asset_stage, asset_root, transparent_points_only=transparent_points_only
        ),
        primitives=_component_primitives(asset_stage, asset_root),
    )


def _read_asset_data(geometry_path, transparent_points_only, request_cache):
    if not os.path.exists(geometry_path):
        return None
    geometry_stat = os.stat(geometry_path)
    key = (
        os.path.realpath(geometry_path),
        geometry_stat.st_mtime_ns,
        geometry_stat.st_size,
        transparent_points_only,
    )
    if key not in request_cache:
        stored = _asset_cache_get(key) or _load_asset_arrays(geometry_path, transparent_points_only)
        if stored is None:
            return None
        _asset_cache_put(key, stored)
        request_cache[key] = stored._replace(meshes=components._fresh_mesh_lists(stored.meshes))
    return request_cache[key]


def _project_components(stage, include_fixed=False, *,
                        transparent_points_only=False, only_names=None):
    comps = []
    cad_assets = ol.cad_library_assets(config.LIB_DIR)
    asset_data_cache = {}
    for prim in _component_prims(stage, include_fixed=include_fixed):
        if only_names is not None and prim.GetName() not in only_names:
            continue
        x, y, z, rot_x, rot_y, rot_z = _placement_xform_values(prim)
        t = prim.GetAttribute("optics:type").Get()
        asset = _component_asset_name(prim)
        placement_attrs = _optics_attrs(prim)

        asset_data = None
        # Read from the part's own model file, not the composed stage: the
        # placement prim's xformOpOrder would mask rotations authored on the
        # model's root.
        if asset in cad_assets:
            asset_data = _read_asset_data(
                uu.get_component_usda_path(config.LIB_DIR, asset),
                transparent_points_only, asset_data_cache,
            )
        # A generated (Generic) part or a placeholder is drawn from the stage
        # below: the client builds those procedurally from their optics: dims.

        if asset_data is not None:
            model_pose = asset_data.model_pose
            if asset_data.type is not None:
                t = asset_data.type
            attrs = dict(asset_data.attrs)
            meshes = asset_data.meshes
            primitives = asset_data.primitives
        else:
            model_pose = components.ModelPose(
                modelRotation=[0.0, 0.0, 0.0], rotationCenter=[0.0, 0.0, 0.0]
            )
            attrs = placement_attrs
            meshes = components._component_meshes(
                stage, prim, transparent_points_only=transparent_points_only
            )
            primitives = _component_primitives(stage, prim)
        component = dict(name=prim.GetName(), type=t,
                         x=round(x, 3), y=round(y, 3), z=round(z, 3),
                         rotX=round(rot_x, 3), rotY=round(rot_y, 3),
                         rotZ=round(rot_z, 3), attrs=_optics_attrs(prim),
                         asset=asset,
                         cadDerived=asset in cad_assets)
        component["attrs"] = attrs
        for key in PLACEMENT_ATTR_KEYS:
            if key in placement_attrs:
                component["attrs"][key] = placement_attrs[key]
        rod_shoulders = _rod_asset_shoulder_offsets(asset)
        if rod_shoulders:
            component["attrs"].update(rod_shoulders)
        component.update(model_pose)
        if meshes:
            component["meshes"] = meshes
        if primitives:
            component["primitives"] = primitives
        component["physics"] = _beam_physics_metadata(component)
        comps.append(component)
    return comps

def _resolved_project_beam(stage, comps_by_name, beam_path):
    traced = beam_tracer.trace_lasers(
        list(comps_by_name.values()),
        aperture_offset_mm=LASER_APERTURE_OFFSET_MM,
    )
    if traced:
        return beam_tracer.fuse_legs_between_optics(traced, comps_by_name)
    if beam_tracer.has_laser(comps_by_name.values()):
        return []
    if beam_path:
        beam = _resolve_beam_path(stage, comps_by_name)
        return beam
    return _beam_segments(stage) + _laser_emission_segments(comps_by_name)

def _project_payload(name, stage):
    catalog._sync_cad_catalog()
    all_components = _project_components(stage, include_fixed=True)
    editable_names = {prim.GetName() for prim in _component_prims(stage)}
    comps = [c for c in all_components if c["name"] in editable_names]
    board_model = next(
        (component for component in all_components
         if component["type"] == "breadboard"),
        None,
    )
    beam_path = _beam_path(stage)
    comps_by_name = {c["name"]: c for c in comps}
    return dict(name=name, components=comps,
                beam=_apply_beam_shape(
                    _resolved_project_beam(stage, comps_by_name, beam_path),
                    _beam_shape(stage),
                ),
                beamPath=beam_path,
                board=_board(stage, board_model),
                boardModels=[
                    asset for asset in BOARD_MODEL_ORDER
                    if asset in ol.cad_library_assets(config.LIB_DIR)
                ],
                library=ol.component_library_assets(config.LIB_DIR),
                libraryPreviews=library._library_previews(),
                pins=_pins(stage),
                callouts=_callouts(stage),
                groups=_groups(stage),
                **_history_state(name))

class MovePayload(TypedDict):
    name: str
    partial: Literal[True]
    components: list[dict]
    beam: list[dict]
    canUndo: NotRequired[bool]
    canRedo: NotRequired[bool]
    ok: NotRequired[bool]
    added: NotRequired[list[dict]]
    beamPath: NotRequired[list]


def _move_payload(name, stage) -> MovePayload:
    comps = _project_components(stage, transparent_points_only=True)
    beam_path = _beam_path(stage)
    comps_by_name = {c["name"]: c for c in comps}
    return MovePayload(
        name=name,
        partial=True,
        components=[
            {
                "name": c["name"],
                "x": c["x"], "y": c["y"], "z": c["z"],
                "rotX": c["rotX"], "rotY": c["rotY"], "rotZ": c["rotZ"],
                "attrs": {k: c["attrs"][k]
                          for k in PLACEMENT_ATTR_KEYS if k in c["attrs"]},
            }
            for c in comps
        ],
        beam=_apply_beam_shape(
            _resolved_project_beam(stage, comps_by_name, beam_path),
            _beam_shape(stage),
        ),
        **_history_state(name),
    )


# setup path -> (key, gzipped JSON). The full payload of a 50-part CAD
# bench is ~1 s of composing and 52 MB of JSON (13 MB gzipped), rebuilt for
# every visitor although it only changes when someone edits. Held gzipped:
# that is how nearly every browser takes it, and it is a quarter of the memory.
# Bounded so a long-running server cannot grow without limit across benches.
_BENCH_CACHE = OrderedDict()
_BENCH_CACHE_MAX = 12
_BENCH_CACHE_LOCK = threading.Lock()
_BENCH_LOCKS = {}


def _bench_lock(setup):
    """One lock per bench, so simultaneous opens build it once, in turn.

    It also keeps them from racing each other through project_setup(), which
    may rewrite the layer: two first opens of a bench at the same moment made
    one of them fail inside USD composition with a 500.
    """
    with _BENCH_CACHE_LOCK:
        return _BENCH_LOCKS.setdefault(setup, threading.Lock())


def _bench_key(name, setup):
    """Everything the payload is built from. Any change -> a rebuild.

    The layer and every file it references (scene._scene_stamp), the
    catalogue it lists, and the undo state, which lives in memory and changes
    without any file doing so (a restart, a trimmed history).
    """
    state = _history_state(name)
    return (
        scene._scene_stamp(setup),
        library._library_preview_key(),
        tuple(ol.cad_library_assets(config.LIB_DIR)),
        state["canUndo"], state["canRedo"],
    )


def _cached_project_body(name, setup_of, dumps):
    """The bench's full payload as gzipped JSON, built at most once per change.

    `setup_of(name)` resolves (and normalizes) the layer; it runs under the
    bench's lock because it can write. `dumps` turns the payload into the
    same JSON text a jsonify() response would carry.
    """
    lock = _bench_lock(os.path.join(config.PROJECTS_DIR, name))
    with lock:
        setup = setup_of(name)
        catalog._sync_cad_catalog()
        key = _bench_key(name, setup)
        with _BENCH_CACHE_LOCK:
            cached = _BENCH_CACHE.get(setup)
            if cached and cached[0] == key:
                _BENCH_CACHE.move_to_end(setup)
                return cached[1]
        stage = Usd.Stage.Open(setup)
        body = gzip.compress(dumps(_project_payload(name, stage)).encode(), compresslevel=1)
        with _BENCH_CACHE_LOCK:
            _BENCH_CACHE[setup] = (key, body)
            _BENCH_CACHE.move_to_end(setup)
            while len(_BENCH_CACHE) > _BENCH_CACHE_MAX:
                _BENCH_CACHE.popitem(last=False)
        return body

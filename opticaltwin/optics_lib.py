"""
optics_lib  --  reusable OpenUSD layout/planning library (Phase 1)
-----------------------------------------------------------------
A small toolkit for building optical-setup *layout* scenes in USD.

Scope is geometry & planning only -- NO optical physics. Beam paths are straight
planning polylines (they may fold at a mirror/beamsplitter, but that is a
geometric fold, not refraction/reflection simulation).

Conventions (must match every asset):
  * Units: millimetres (metersPerUnit = 0.001)
  * Up axis: Z
  * Optical axis: each optic's clear aperture faces +X by default; rotate about
    Z when placing it on a perpendicular arm. Beam height is Z = 0.
  * Custom attributes live in the "optics:" namespace.

Two halves:
  1. make_*(path, ...)   -> write a standalone reusable component asset (.usda)
  2. setup helpers        -> assemble a scene that References those assets,
                             snap placement to a 25 mm breadboard grid, and draw
                             the beam polyline.

Dimensions here are Thorlabs-standard PLACEHOLDERS (Ø1" = 25.4 mm optics, 30 mm
cage, typical cube/stage sizes). Refine with real part numbers later.
"""

import json
import math
import os
from pxr import Usd, UsdGeom, Sdf, Gf

GRID_MM = 25.0          # breadboard hole spacing (metric M6 board)
BEAM_Z = 0.0            # beam height; components are centred on this plane
INCH = 25.4             # Ø1" optics


# ==========================================================================
# Asset authoring helpers
# ==========================================================================

def _new_asset_stage(path, default_prim_name):
    """Create a fresh single-asset stage with our unit/axis conventions."""
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
    UsdGeom.SetStageMetersPerUnit(stage, 0.001)  # millimetres
    prim = UsdGeom.Xform.Define(stage, f"/{default_prim_name}")
    stage.SetDefaultPrim(prim.GetPrim())
    return stage, prim.GetPrim()


def _attr(prim, name, value, vtype):
    prim.CreateAttribute(f"optics:{name}", vtype).Set(value)


_F = Sdf.ValueTypeNames.Float
_T = Sdf.ValueTypeNames.Token
_I = Sdf.ValueTypeNames.Int


# ==========================================================================
# Component library  --  each writes one reusable .usda asset
# Visuals are simple shapes; the value is correct dimensions + optics: data.
# ==========================================================================

def make_lens(path, diameter_mm=INCH, thickness_mm=5.0, focal_length_mm=100.0,
              color=(0.4, 0.7, 1.0), opacity=None, source=""):
    stage, root = _new_asset_stage(path, "Lens")
    if source:
        stage.GetRootLayer().documentation = source
    cyl = UsdGeom.Cylinder.Define(stage, "/Lens/Body")
    cyl.CreateRadiusAttr(diameter_mm / 2.0)
    cyl.CreateHeightAttr(thickness_mm)
    cyl.CreateAxisAttr(UsdGeom.Tokens.x)        # face perpendicular to +X beam
    cyl.CreateDisplayColorAttr([color])
    if opacity is not None:                     # drawn as glass by the client
        cyl.CreateDisplayOpacityAttr([opacity])
    _attr(root, "type", "lens", _T)
    _attr(root, "diameter_mm", diameter_mm, _F)
    _attr(root, "focalLength_mm", focal_length_mm, _F)
    stage.GetRootLayer().Save()


def make_mirror(path, diameter_mm=INCH, thickness_mm=6.0):
    stage, root = _new_asset_stage(path, "Mirror")
    cyl = UsdGeom.Cylinder.Define(stage, "/Mirror/Body")
    cyl.CreateRadiusAttr(diameter_mm / 2.0)
    cyl.CreateHeightAttr(thickness_mm)
    cyl.CreateAxisAttr(UsdGeom.Tokens.x)
    cyl.CreateDisplayColorAttr([(0.85, 0.85, 0.9)])
    _attr(root, "type", "mirror", _T)
    _attr(root, "diameter_mm", diameter_mm, _F)
    _attr(root, "reflectivity", 0.99, _F)
    stage.GetRootLayer().Save()


def make_beamsplitter(path, cube_mm=INCH):
    """Cube beamsplitter (e.g. Thorlabs CM1-BS013). 4 ports along X/Y."""
    stage, root = _new_asset_stage(path, "Beamsplitter")
    cube = UsdGeom.Cube.Define(stage, "/Beamsplitter/Body")
    cube.CreateSizeAttr(1.0)
    UsdGeom.Xformable(cube).AddScaleOp().Set(Gf.Vec3f(cube_mm, cube_mm, cube_mm))
    cube.CreateDisplayColorAttr([(0.6, 0.8, 0.85)])
    # internal 45deg splitting interface, drawn as a thin diagonal plate
    diag = UsdGeom.Cube.Define(stage, "/Beamsplitter/Interface")
    diag.CreateSizeAttr(1.0)
    xf = UsdGeom.Xformable(diag)
    xf.AddRotateZOp().Set(45.0)
    xf.AddScaleOp().Set(Gf.Vec3f(cube_mm * 1.4, 0.5, cube_mm))
    diag.CreateDisplayColorAttr([(0.9, 0.9, 1.0)])
    _attr(root, "type", "beamsplitter", _T)
    _attr(root, "size_mm", cube_mm, _F)
    _attr(root, "splitRatio", 0.5, _F)
    stage.GetRootLayer().Save()


def make_polarizer(path, diameter_mm=INCH, thickness_mm=5.0, axis_deg=0.0):
    stage, root = _new_asset_stage(path, "Polarizer")
    cyl = UsdGeom.Cylinder.Define(stage, "/Polarizer/Body")
    cyl.CreateRadiusAttr(diameter_mm / 2.0)
    cyl.CreateHeightAttr(thickness_mm)
    cyl.CreateAxisAttr(UsdGeom.Tokens.x)
    cyl.CreateDisplayColorAttr([(0.3, 0.25, 0.4)])
    _attr(root, "type", "polarizer", _T)
    _attr(root, "diameter_mm", diameter_mm, _F)
    _attr(root, "transmissionAxis_deg", axis_deg, _F)
    stage.GetRootLayer().Save()


def make_slm(path, active_w_mm=15.36, active_h_mm=9.22,
             body_mm=(28.0, 64.0, 52.0)):
    """Reflective spatial light modulator. Reflective face is +X."""
    stage, root = _new_asset_stage(path, "SLM")
    bx, by, bz = body_mm
    body = UsdGeom.Cube.Define(stage, "/SLM/Body")
    body.CreateSizeAttr(1.0)
    UsdGeom.Xformable(body).AddScaleOp().Set(Gf.Vec3f(bx, by, bz))
    body.CreateDisplayColorAttr([(0.7, 0.1, 0.1)])      # red anodised housing
    # active panel sitting on the +X face
    panel = UsdGeom.Cube.Define(stage, "/SLM/ActiveArea")
    panel.CreateSizeAttr(1.0)
    pxf = UsdGeom.Xformable(panel)
    pxf.AddTranslateOp().Set(Gf.Vec3d(bx / 2.0, 0, 0))
    pxf.AddScaleOp().Set(Gf.Vec3f(1.0, active_w_mm, active_h_mm))
    panel.CreateDisplayColorAttr([(0.15, 0.15, 0.18)])
    _attr(root, "type", "slm", _T)
    _attr(root, "activeWidth_mm", active_w_mm, _F)
    _attr(root, "activeHeight_mm", active_h_mm, _F)
    _attr(root, "reflective", "true", _T)
    stage.GetRootLayer().Save()


def make_iris(path, outer_mm=INCH, aperture_mm=5.0, thickness_mm=4.0):
    """Iris diaphragm / Fourier-plane filter. Drawn as a ring + open centre."""
    stage, root = _new_asset_stage(path, "Iris")
    ring = UsdGeom.Cylinder.Define(stage, "/Iris/Ring")
    ring.CreateRadiusAttr(outer_mm / 2.0)
    ring.CreateHeightAttr(thickness_mm)
    ring.CreateAxisAttr(UsdGeom.Tokens.x)
    ring.CreateDisplayColorAttr([(0.1, 0.1, 0.1)])
    # bright marker for the open aperture
    hole = UsdGeom.Cylinder.Define(stage, "/Iris/Aperture")
    hole.CreateRadiusAttr(aperture_mm / 2.0)
    hole.CreateHeightAttr(thickness_mm + 0.5)
    hole.CreateAxisAttr(UsdGeom.Tokens.x)
    hole.CreateDisplayColorAttr([(0.9, 0.9, 0.2)])
    _attr(root, "type", "iris", _T)
    _attr(root, "aperture_mm", aperture_mm, _F)
    _attr(root, "outerDiameter_mm", outer_mm, _F)
    stage.GetRootLayer().Save()


def make_cylindrical_lens(path, width_mm=INCH, height_mm=INCH, thickness_mm=5.0,
                          focal_length_mm=100.0):
    """Cylindrical lens -- power in one axis only. Face is +X."""
    stage, root = _new_asset_stage(path, "CylLens")
    body = UsdGeom.Cube.Define(stage, "/CylLens/Body")
    body.CreateSizeAttr(1.0)
    UsdGeom.Xformable(body).AddScaleOp().Set(
        Gf.Vec3f(thickness_mm, width_mm, height_mm))
    body.CreateDisplayColorAttr([(0.5, 0.8, 0.9)])
    _attr(root, "type", "cylindrical_lens", _T)
    _attr(root, "focalLength_mm", focal_length_mm, _F)
    _attr(root, "powerAxis", "vertical", _T)
    stage.GetRootLayer().Save()


def make_eyepiece(path, barrel_mm=31.7, length_mm=80.0, focal_length_mm=21.0):
    stage, root = _new_asset_stage(path, "Eyepiece")
    cyl = UsdGeom.Cylinder.Define(stage, "/Eyepiece/Body")
    cyl.CreateRadiusAttr(barrel_mm / 2.0)
    cyl.CreateHeightAttr(length_mm)
    cyl.CreateAxisAttr(UsdGeom.Tokens.x)
    cyl.CreateDisplayColorAttr([(0.1, 0.1, 0.12)])
    _attr(root, "type", "eyepiece", _T)
    _attr(root, "focalLength_mm", focal_length_mm, _F)
    _attr(root, "barrelDiameter_mm", barrel_mm, _F)
    stage.GetRootLayer().Save()


def make_camera(path, body_mm=(60.0, 126.0, 96.0)):
    """Camera body. Sensor looks toward -X (back along the incoming beam)."""
    stage, root = _new_asset_stage(path, "Camera")
    bx, by, bz = body_mm
    body = UsdGeom.Cube.Define(stage, "/Camera/Body")
    body.CreateSizeAttr(1.0)
    UsdGeom.Xformable(body).AddScaleOp().Set(Gf.Vec3f(bx, by, bz))
    body.CreateDisplayColorAttr([(0.12, 0.12, 0.13)])
    _attr(root, "type", "camera", _T)
    _attr(root, "sensorWidth_mm", 35.6, _F)
    _attr(root, "sensorHeight_mm", 23.8, _F)
    stage.GetRootLayer().Save()


NET_BLUE = (0.02, 0.42, 0.78)
ALUMINIUM = (0.74, 0.75, 0.77)


def make_board_camera(path, body_mm=34.0, front_cap_mm=8.0, band_mm=22.0,
                      rear_cap_mm=12.0, ring_d_mm=30.0, ring_l_mm=10.0,
                      source=""):
    """Small USB board-level camera in the NET iCube style: a square body with
    blue front and rear caps around a bare aluminium band, and a black C-mount
    ring on the front. The ring (the lens side) faces -X, like make_camera, so
    the incoming beam ends on it. Origin is the centre of the body.
    """
    stage, root = _new_asset_stage(path, "Camera")
    if source:
        stage.GetRootLayer().documentation = source
    length = front_cap_mm + band_mm + rear_cap_mm
    front = -length / 2.0
    for name, start, size, color in (
            ("FrontCap", front, front_cap_mm, NET_BLUE),
            ("Band", front + front_cap_mm, band_mm, ALUMINIUM),
            ("RearCap", front + front_cap_mm + band_mm, rear_cap_mm, NET_BLUE)):
        _box(stage, f"/Camera/{name}", (start + size / 2.0, 0, 0),
             (size, body_mm, body_mm), color=color)
    _cylinder(stage, "/Camera/CMountRing", (front - ring_l_mm / 2.0, 0, 0),
              ring_d_mm / 2.0, ring_l_mm, axis="X", color=ANODISED_BLACK)
    _attr(root, "type", "camera", _T)
    _attr(root, "metalness", METALNESS, _F)
    _attr(root, "roughness", 0.35, _F)
    stage.GetRootLayer().Save()


BRASS = (0.78, 0.57, 0.24)


def make_diode_laser_module(path, diameter_mm=12.0, length_mm=45.0,
                            wavelength_nm=532.0, source=""):
    """Bare brass diode-laser module: a plain tube with a small lens cap on the
    front and the lead out of the back. Emits along +X; origin is the middle
    of the tube, so the output face is `length_mm / 2` ahead of it.
    """
    stage, root = _new_asset_stage(path, "Laser")
    if source:
        stage.GetRootLayer().documentation = source
    r, half = diameter_mm / 2.0, length_mm / 2.0
    _cylinder(stage, "/Laser/Body", (0, 0, 0), r, length_mm, axis="X",
              color=BRASS)
    _cylinder(stage, "/Laser/LensCap", (half - 1.0, 0, 0), r * 0.55, 2.0,
              axis="X", color=(0.03, 0.03, 0.035))
    _cylinder(stage, "/Laser/Cable", (-half - 15.0, 0, 0), 1.6, 30.0,
              axis="X", color=(0.03, 0.03, 0.035))
    _attr(root, "type", "laser", _T)
    _attr(root, "wavelength_nm", wavelength_nm, _F)
    _attr(root, "emissionOffset_mm", half, _F)
    _attr(root, "metalness", METALNESS, _F)
    _attr(root, "roughness", 0.3, _F)
    stage.GetRootLayer().Save()


def make_detector(path, width_mm=12.0, height_mm=12.0, thickness_mm=2.0):
    """Flat sensor panel (e.g. photodiode/power meter head). Face is +X."""
    stage, root = _new_asset_stage(path, "Detector")
    body = UsdGeom.Cube.Define(stage, "/Detector/Body")
    body.CreateSizeAttr(1.0)
    UsdGeom.Xformable(body).AddScaleOp().Set(
        Gf.Vec3f(thickness_mm, width_mm, height_mm))
    body.CreateDisplayColorAttr([(0.15, 0.15, 0.15)])
    _attr(root, "type", "detector", _T)
    _attr(root, "width_mm", width_mm, _F)
    _attr(root, "height_mm", height_mm, _F)
    stage.GetRootLayer().Save()


def make_laser(path, body_mm=(80.0, 40.0, 40.0), wavelength_nm=532.0):
    """Fiber-coupled laser source. Emits along +X by default."""
    stage, root = _new_asset_stage(path, "Laser")
    bx, by, bz = body_mm
    body = UsdGeom.Cube.Define(stage, "/Laser/Body")
    body.CreateSizeAttr(1.0)
    UsdGeom.Xformable(body).AddScaleOp().Set(Gf.Vec3f(bx, by, bz))
    body.CreateDisplayColorAttr([(0.2, 0.2, 0.22)])
    # output aperture marker on +X face
    out = UsdGeom.Cylinder.Define(stage, "/Laser/Output")
    out.CreateRadiusAttr(3.0)
    out.CreateHeightAttr(6.0)
    out.CreateAxisAttr(UsdGeom.Tokens.x)
    UsdGeom.Xformable(out).AddTranslateOp().Set(Gf.Vec3d(bx / 2.0, 0, 0))
    out.CreateDisplayColorAttr([(0.1, 0.9, 0.2)])
    _attr(root, "type", "laser", _T)
    _attr(root, "wavelength_nm", wavelength_nm, _F)
    stage.GetRootLayer().Save()


# --------------------------------------------------------------------------
# Stand-ins built from a vendor's 2D drawing, for parts with no 3D CAD.
# Outline dimensions come from the drawing; the detail is left out.
# --------------------------------------------------------------------------

# The catalogue's two finishes, as the CAD parts carry them: black anodised
# aluminium and bright steel (posts, rods), both drawn metallic.
ANODISED_BLACK = (0.051269, 0.051269, 0.051269)
STEEL = (0.527115, 0.527115, 0.527115)
METALNESS, ROUGHNESS = 0.9, 0.08


def _box(stage, path, centre, size, color=ANODISED_BLACK, rotate_z=0.0,
         rotate_x=0.0):
    box = UsdGeom.Cube.Define(stage, path)
    box.CreateSizeAttr(1.0)
    xf = UsdGeom.Xformable(box)
    xf.AddTranslateOp().Set(Gf.Vec3d(*centre))
    if rotate_x:
        xf.AddRotateXOp().Set(rotate_x)
    if rotate_z:
        xf.AddRotateZOp().Set(rotate_z)
    xf.AddScaleOp().Set(Gf.Vec3f(*size))
    box.CreateDisplayColorAttr([color])


def _cylinder(stage, path, centre, radius, height, axis="Z", color=STEEL):
    cyl = UsdGeom.Cylinder.Define(stage, path)
    cyl.CreateRadiusAttr(radius)
    cyl.CreateHeightAttr(height)
    cyl.CreateAxisAttr(axis)
    UsdGeom.Xformable(cyl).AddTranslateOp().Set(Gf.Vec3d(*centre))
    cyl.CreateDisplayColorAttr([color])


def _standin_stage(path, source):
    stage, root = _new_asset_stage(path, "Mount")
    if source:
        stage.GetRootLayer().documentation = source
    _attr(root, "type", "mount", _T)
    _attr(root, "metalness", METALNESS, _F)
    _attr(root, "roughness", ROUGHNESS, _F)
    return stage, root


def make_rod_prism_holder(path, plate_mm=58.0, plate_t_mm=10.0,
                          rod_offset_mm=20.0, rod_h_mm=59.0, post_l_mm=62.0,
                          prism_mm=INCH, source=""):
    """Prism holder: a square plate on a Ø12 post, with a corner rod carrying
    an arm whose screw presses the prism down (Suruga Seiki F60 style).

    Origin is the centre of the plate's top face, where the prism stands; a
    prism of `prism_mm` therefore has its centre `prism_mm / 2` above it.
    """
    stage, root = _standin_stage(path, source)
    half = plate_t_mm / 2.0
    _box(stage, "/Mount/Plate", (0, 0, -half), (plate_mm, plate_mm, plate_t_mm))
    _cylinder(stage, "/Mount/Post", (0, 0, -plate_t_mm - post_l_mm / 2.0),
              6.0, post_l_mm)
    r = rod_offset_mm
    _cylinder(stage, "/Mount/Rod", (-r, r, rod_h_mm / 2.0), 3.0, rod_h_mm)
    arm_z = prism_mm + 14.0
    arm_len = r * math.sqrt(2.0) + 8.0
    _box(stage, "/Mount/Arm", (-r / 2.0, r / 2.0, arm_z), (arm_len, 10.0, 10.0),
         rotate_z=-45.0)
    screw_l = arm_z - prism_mm + 8.0
    _cylinder(stage, "/Mount/Screw", (0, 0, prism_mm + screw_l / 2.0), 2.5,
              screw_l)
    _cylinder(stage, "/Mount/Knob", (0, 0, prism_mm + screw_l + 2.5), 6.0, 5.0)
    _attr(root, "beamApertureRadius_mm", plate_mm / 2.0, _F)
    stage.GetRootLayer().Save()


# Suruga Seiki F44-80 slide lens holder, from its drawing. A round optic rests
# in a shallow V cut into the base; a bar sliding down two rods presses a pad
# onto it. Its pieces are also written as separate parts (base, rod, bar) so a
# bench can place them one by one and move the bar to the optic it clamps.
F44 = dict(width=126.0, thickness=13.0, base_h=25.0, bar_h=15.0,
           rod_pitch=109.0, rod_h=112.0, rod_r=4.0, post_l=69.0,
           v_depth=14.5, v_slope_deg=24.0, max_diameter=80.0)


def _f44_base(stage, prefix, top_z):
    """Base with its V, and the Ø12 post under it; `top_z` is its top face."""
    d = F44
    slope = math.radians(d["v_slope_deg"])
    v_bottom = top_z - d["v_depth"]
    half_w = d["width"] / 2.0
    v_half = d["v_depth"] / math.tan(slope)
    low_h = d["base_h"] - d["v_depth"]
    _box(stage, f"{prefix}/Base", (0, 0, v_bottom - low_h / 2.0),
         (d["thickness"], d["width"], low_h))
    side_w = half_w - v_half
    for i, sign in enumerate((-1, 1)):
        _box(stage, f"{prefix}/BaseSide{i}",
             (0, sign * (v_half + side_w / 2.0), v_bottom + d["v_depth"] / 2.0),
             (d["thickness"], side_w, d["v_depth"]))
        _box(stage, f"{prefix}/VFace{i}",
             (0, sign * v_half / 2.0, v_bottom + d["v_depth"] / 2.0 - 1.5),
             (d["thickness"], v_half / math.cos(slope), 3.0),
             rotate_x=sign * d["v_slope_deg"])
    post_top = top_z - d["base_h"]
    _cylinder(stage, f"{prefix}/Post", (0, 0, post_top - d["post_l"] / 2.0), 6.0,
              d["post_l"])


def _f44_rod(stage, path, y, bottom_z):
    _cylinder(stage, path, (0, y, bottom_z + F44["rod_h"] / 2.0), F44["rod_r"],
              F44["rod_h"])


def _f44_bar(stage, prefix, pad_bottom_z):
    """Pad, the bar it hangs from and the bar's knob; `pad_bottom_z` is where
    the pad meets the optic."""
    d = F44
    _box(stage, f"{prefix}/Pad", (0, 0, pad_bottom_z + 8.0), (d["thickness"], 30.0, 16.0))
    bar_z = pad_bottom_z + 9.0 + d["bar_h"] / 2.0
    _box(stage, f"{prefix}/Bar", (0, 0, bar_z), (d["thickness"], d["width"], d["bar_h"]))
    bar_top = bar_z + d["bar_h"] / 2.0
    _cylinder(stage, f"{prefix}/Screw", (0, 0, bar_top + 2.0), 3.0, 4.0)
    _cylinder(stage, f"{prefix}/Knob", (0, 0, bar_top + 7.0), 10.0, 6.0,
              color=ANODISED_BLACK)


def f44_clamp_heights(clamp_diameter_mm):
    """Base top and pad bottom, relative to the centre of the optic clamped."""
    r = clamp_diameter_mm / 2.0
    v_bottom = -r / math.cos(math.radians(F44["v_slope_deg"]))
    return v_bottom + F44["v_depth"], r


def make_slide_lens_holder(path, clamp_diameter_mm=None, source=""):
    """The whole F44-80, set up for an optic of `clamp_diameter_mm` (default:
    the largest it takes). Origin is that optic's centre."""
    stage, root = _standin_stage(path, source)
    d = clamp_diameter_mm or F44["max_diameter"]
    base_top, pad_bottom = f44_clamp_heights(d)
    _f44_base(stage, "/Mount", base_top)
    for i, y in enumerate((-F44["rod_pitch"] / 2.0, F44["rod_pitch"] / 2.0)):
        _f44_rod(stage, f"/Mount/Rod{i}", y, base_top)
    _f44_bar(stage, "/Mount", pad_bottom)
    _attr(root, "beamApertureRadius_mm", d / 2.0, _F)
    stage.GetRootLayer().Save()


def make_slide_holder_base(path, source=""):
    """F44-80 base and post on their own. Origin: centre of the base's top."""
    stage, root = _standin_stage(path, source)
    _f44_base(stage, "/Mount", 0.0)
    _attr(root, "beamApertureRadius_mm", F44["max_diameter"] / 2.0, _F)
    stage.GetRootLayer().Save()


def make_slide_holder_rod(path, source=""):
    """One F44-80 rod. Origin: its bottom, where it stands in the base."""
    stage, _ = _standin_stage(path, source)
    _f44_rod(stage, "/Mount/Rod", 0.0, 0.0)
    stage.GetRootLayer().Save()


def make_slide_holder_bar(path, source=""):
    """F44-80 sliding bar with pad and knob. Origin: the pad's underside."""
    stage, root = _standin_stage(path, source)
    _f44_bar(stage, "/Mount", 0.0)
    _attr(root, "beamApertureRadius_mm", F44["max_diameter"] / 2.0, _F)
    stage.GetRootLayer().Save()


# ==========================================================================
# Standard library  --  the lab's catalogue of parts, generated in one place.
# Maps a component identifier -> generator call. Each asset is written to
# components/Generic/<name>/model.usda -- these are the parts a checkout without
# any manufacturer CAD (the open-source repository) draws.
# ==========================================================================

LIBRARY = {
    "Generic/laser_fiber.usda":      (make_laser, {}),
    "Generic/polarizer.usda":        (make_polarizer, {}),
    "Generic/lens_collimating.usda": (make_lens, dict(focal_length_mm=50.0)),
    "Generic/lens_imaging.usda":     (make_lens, dict(focal_length_mm=150.0)),
    "Generic/lens_f100.usda":        (make_lens, dict(focal_length_mm=100.0)),
    "Generic/beamsplitter_cube.usda": (make_beamsplitter, {}),
    "Generic/slm.usda":              (make_slm, {}),
    "Generic/iris_fourier.usda":     (make_iris, dict(aperture_mm=4.0)),
    "Generic/lens_cylindrical.usda": (make_cylindrical_lens, dict(focal_length_mm=100.0)),
    "Generic/eyepiece.usda":         (make_eyepiece, {}),
    "Generic/camera.usda":           (make_camera, {}),
    "Generic/mirror_1in.usda":       (make_mirror, {}),
    "Generic/detector.usda":         (make_detector, {}),
}

def cad_library_assets(lib_dir=None):
    """Discover the CAD-derived components: every folder holding a model.usda,
    outside the Generic group that `build_component_library` writes."""
    from opticaltwin import usd_utility as uu
    lib_dir = lib_dir or os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "components",
    )
    assets = set()
    if not os.path.isdir(lib_dir):
        return assets
    for directory, subdirectories, filenames in os.walk(lib_dir):
        relative_directory = os.path.relpath(directory, lib_dir)
        if relative_directory == ".":
            subdirectories[:] = [
                name for name in subdirectories if name != uu.GENERIC_GROUP
            ]
            continue
        if uu.MODEL_FILE not in filenames:
            continue
        asset = relative_directory.replace(os.sep, "/")
        assets.add(f"{asset}.usda")
    return assets


def component_library_assets(lib_dir=None):
    """Return the generated assets plus every CAD-derived component."""
    generated = {
        asset for asset in cad_library_assets(lib_dir)
        if not asset.startswith("Breadboard/")
    }
    return sorted(set(LIBRARY) | generated)


def build_component_library(lib_dir):
    """(Re)generate every asset in LIBRARY into lib_dir. Safe to call repeatedly."""
    import os
    from opticaltwin import usd_utility as uu
    os.makedirs(lib_dir, exist_ok=True)
    for fname, (fn, kw) in LIBRARY.items():
        path = uu.get_component_usda_path(lib_dir, fname)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if os.path.exists(path):
            os.remove(path)
        fn(path, **kw)
    return sorted(LIBRARY.keys())


# ==========================================================================
# Setup assembly helpers
# ==========================================================================

def new_setup_stage(path, root_name="OpticalSetup"):
    """Create a setup stage and return (stage, root_path)."""
    stage = Usd.Stage.CreateNew(path)
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
    UsdGeom.SetStageMetersPerUnit(stage, 0.001)
    root = UsdGeom.Xform.Define(stage, f"/{root_name}")
    stage.SetDefaultPrim(root.GetPrim())
    return stage, f"/{root_name}"


def add_breadboard(stage, root_path, nx, ny, x0=0.0, y0=0.0, spacing=GRID_MM,
                   thickness_mm=12.0, hole_dia_mm=6.0,
                   asset_rel_path=None):
    """Add a breadboard slab plus a PointInstancer hole grid.

    Hole (i, j) sits at world (x0 + i*spacing, y0 + j*spacing). The slab top is
    at Z = BEAM_Z - 19 (board centred at -25, matching the project convention).
    """
    margin = spacing / 2.0
    w = (nx - 1) * spacing + 2 * margin
    d = (ny - 1) * spacing + 2 * margin
    cx = x0 + (nx - 1) * spacing / 2.0
    cy = y0 + (ny - 1) * spacing / 2.0
    board_top = BEAM_Z - 19.0
    board_cz = board_top - thickness_mm / 2.0

    # A CAD board is used only when its asset is really there. Manufacturer CAD
    # is not redistributable, so a public checkout has none: referencing it
    # anyway leaves a board with no geometry, and the generated slab below is
    # the right board for that library.
    asset_ref = None
    if asset_rel_path:
        from opticaltwin import usd_utility as uu
        asset_ref = uu.normalize_component_asset_ref(asset_rel_path)
        layer_dir = os.path.dirname(stage.GetRootLayer().realPath)
        if not os.path.exists(os.path.join(layer_dir, asset_ref)):
            asset_ref = None

    if asset_ref:
        board_xform = UsdGeom.Xform.Define(stage, f"{root_path}/Breadboard")
        board_prim = board_xform.GetPrim()
        board_prim.GetReferences().AddReference(asset_ref)
        board_prim.CreateAttribute(
            "optics:type", Sdf.ValueTypeNames.Token
        ).Set("breadboard")
        board_prim.CreateAttribute(
            "optics:fixedBoard", Sdf.ValueTypeNames.Bool
        ).Set(True)
        return board_xform

    board = UsdGeom.Cube.Define(stage, f"{root_path}/Breadboard")
    board.CreateSizeAttr(1.0)
    UsdGeom.Xformable(board).AddTransformOp().Set(
        Gf.Matrix4d().SetScale(Gf.Vec3d(w, d, thickness_mm))
        .SetTranslateOnly(Gf.Vec3d(cx, cy, board_cz)))
    board.CreateDisplayColorAttr([(0.18, 0.18, 0.2)])
    board_prim = board.GetPrim()
    board_prim.CreateAttribute(
        "optics:minSizeX", Sdf.ValueTypeNames.Double
    ).Set(float(w))
    board_prim.CreateAttribute(
        "optics:minSizeY", Sdf.ValueTypeNames.Double
    ).Set(float(d))
    board_prim.CreateAttribute(
        "optics:gridSpacing", Sdf.ValueTypeNames.Double
    ).Set(float(spacing))
    board_prim.CreateAttribute(
        "optics:gridOriginX", Sdf.ValueTypeNames.Double
    ).Set(float(x0))
    board_prim.CreateAttribute(
        "optics:gridOriginY", Sdf.ValueTypeNames.Double
    ).Set(float(y0))

    # hole grid as a PointInstancer (one prototype, many positions)
    pi = UsdGeom.PointInstancer.Define(stage, f"{root_path}/Holes")
    proto = UsdGeom.Cylinder.Define(stage, f"{root_path}/Holes/proto/Hole")
    proto.CreateRadiusAttr(hole_dia_mm / 2.0)
    proto.CreateHeightAttr(8.0)
    proto.CreateAxisAttr(UsdGeom.Tokens.z)
    proto.CreateDisplayColorAttr([(0.05, 0.05, 0.05)])
    pi.CreatePrototypesRel().AddTarget(f"{root_path}/Holes/proto/Hole")
    positions = []
    for i in range(nx):
        for j in range(ny):
            positions.append(Gf.Vec3f(x0 + i * spacing, y0 + j * spacing,
                                      board_top - 3.0))
    pi.CreatePositionsAttr(positions)
    pi.CreateProtoIndicesAttr([0] * len(positions))
    return board


def place(stage, root_path, name, asset_rel_path, x_mm, y_mm=0.0, z_mm=BEAM_Z,
          rotate_z_deg=0.0):
    """Reference a component asset into the setup at (x, y, z).

    asset_rel_path must be RELATIVE to the setup file (portability). Use
    rotate_z_deg to swing an optic's +X aperture onto a perpendicular arm.
    """
    if x_mm % GRID_MM or y_mm % GRID_MM:
        print(f"  ! {name}: ({x_mm},{y_mm}) is off the {GRID_MM:g}mm grid")
    from opticaltwin import usd_utility as uu
    asset_rel_path = uu.normalize_component_asset_ref(asset_rel_path)
    prim = stage.OverridePrim(f"{root_path}/{name}")
    prim.GetReferences().AddReference(asset_rel_path)
    xf = UsdGeom.Xformable(prim)
    xf.AddTranslateOp().Set(Gf.Vec3d(x_mm, y_mm, z_mm))
    if rotate_z_deg:
        xf.AddRotateZOp().Set(rotate_z_deg)
    return prim


def add_beam(stage, root_path, segments, color=(1.0, 0.1, 0.1), width=1.0,
             wavelength_nm: float = 532.0):
    """Draw the planning beam as straight polylines.

    `segments` is a list of polylines; each polyline is a list of (x, y, z)
    points. Folds (at mirrors/beamsplitters) are just shared vertices between
    points -- geometry only, no physics.
    `wavelength_nm` is stored as metadata and drives the beam color in the UI.
    """
    beam = UsdGeom.BasisCurves.Define(stage, f"{root_path}/BeamPath")
    pts, counts = [], []
    for seg in segments:
        counts.append(len(seg))
        pts.extend(Gf.Vec3f(*p) for p in seg)
    beam.CreatePointsAttr(pts)
    beam.CreateCurveVertexCountsAttr(counts)
    beam.CreateTypeAttr(UsdGeom.Tokens.linear)
    beam.CreateWidthsAttr([width] * len(pts))
    beam.SetWidthsInterpolation(UsdGeom.Tokens.vertex)
    beam.CreateDisplayColorAttr([color])
    beam.GetPrim().CreateAttribute(
        "optics:beam:wavelength", Sdf.ValueTypeNames.Float).Set(float(wavelength_nm))
    return beam


def set_beam_path(stage, root_path, segments):
    """Record the beam as an ordered list of COMPONENT NAMES (not coordinates).

    `segments` is a list of polylines; each element is either a plain component
    name (string) or a dict {"ref": name, "pin": [x, y, z]} when the vertex is
    pinned to a fixed coordinate. The editor resolves the polyline from each
    component's live position (auto) or the stored pin (override).
    Folds are just a component that appears in more than one segment -- geometry
    only, no physics.
    """
    prim = stage.GetPrimAtPath(root_path)
    prim.CreateAttribute("optics:beamPath", Sdf.ValueTypeNames.String).Set(
        json.dumps(segments))


def summarize(setup_path):
    """Traverse a finished setup and print its optical components in place."""
    stage = Usd.Stage.Open(setup_path)
    print(f"\n=== {setup_path} ===")
    for prim in stage.Traverse():
        t = prim.GetAttribute("optics:type")
        if t and t.HasAuthoredValue():
            pos = prim.GetAttribute("xformOp:translate")
            p = pos.Get() if pos and pos.HasAuthoredValue() else None
            loc = f"({p[0]:.0f},{p[1]:.0f},{p[2]:.0f})" if p else "(?)"
            print(f"  {prim.GetName():14s} {t.Get():16s} {loc}")

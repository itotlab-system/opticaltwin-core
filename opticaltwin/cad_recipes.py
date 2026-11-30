"""Per-part import recipes: how one STEP file in cad/ becomes its model.usda.

A STEP file rarely arrives facing +X with its origin where the beam meets it,
and many carry no colors. The fixes for one part live in a small JSON file
next to it, so adding a part never means editing code:

    cad/<Group>/<stem>.import.json      fixes for that one STEP file
    cad/<Group>/_group.import.json      defaults for every STEP in the folder

The file stem is matched case-insensitively. A part's own recipe wins over the
group's; their ``attrs`` are merged key by key.

Keys (all optional):

    forward_axis        "+X" | "-X" | "+Y" | "-Y" | "+Z" | "-Z" | "AUTO":
                        the STEP's axis that should face the beam (+X)
    origin              [x, y, z] mm in STEP coordinates that becomes the origin
    roll_deg            roll about the optical axis, degrees
    color               [r, g, b] 0..1, fallback (or with ignore_step_colors,
                        the only) color
    ignore_step_colors  true to paint every face with ``color``
    metalness           0..1
    roughness           0..1
    opacity             0 (clear) .. 1 (solid), the whole part
    mesh_colors         {"CADMesh_004": [r, g, b]} per generated mesh
    mesh_opacity        {"CADMesh_004": 0.2} per generated mesh
    attrs               {"name": value} written as optics:<name>
    note                free text for the humans reading the file; ignored

Pure Python, no OCP: the server builds the importer's arguments from this
without having the converter installed.
"""

import json
import os

RECIPE_SUFFIX = ".import.json"
GROUP_RECIPE = "_group" + RECIPE_SUFFIX

FORWARD_AXES = ("+X", "-X", "+Y", "-Y", "+Z", "-Z", "AUTO")
_KEYS = {
    "forward_axis", "origin", "roll_deg", "color", "ignore_step_colors",
    "metalness", "roughness", "opacity", "mesh_colors", "mesh_opacity",
    "attrs", "note",
}
# How the part looks, as opposed to where its meshes are. The admin import
# previews these in the browser and converts with them only once, at the end.
_LOOK_KEYS = ("metalness", "roughness", "opacity", "mesh_colors", "mesh_opacity")


class RecipeError(ValueError):
    """A recipe file that cannot be used as written."""


def _number(value, where):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise RecipeError(f"{where} must be a number, got {value!r}")
    return value


def _triple(value, where):
    if not isinstance(value, list) or len(value) != 3:
        raise RecipeError(f"{where} must be a list of three numbers")
    return [_number(v, where) for v in value]


def _unit(value, where):
    if not 0 <= _number(value, where) <= 1:
        raise RecipeError(f"{where} must be between 0 and 1")
    return value


def _mesh_map(value, where, check):
    if not isinstance(value, dict):
        raise RecipeError(f"{where} must be a JSON object")
    for name, item in value.items():
        if not name or not isinstance(name, str):
            raise RecipeError(f"{where}: mesh names must be non-empty text")
        check(item, f"{where}.{name}")


def validate_recipe(recipe, where="recipe"):
    """Raise RecipeError if ``recipe`` has an unknown key or a bad value."""
    if not isinstance(recipe, dict):
        raise RecipeError(f"{where} must be a JSON object")
    unknown = sorted(set(recipe) - _KEYS)
    if unknown:
        raise RecipeError(f"{where}: unknown key(s) {', '.join(unknown)}")
    axis = recipe.get("forward_axis")
    if axis is not None and axis not in FORWARD_AXES:
        raise RecipeError(
            f"{where}: forward_axis must be one of {', '.join(FORWARD_AXES)}"
        )
    if "origin" in recipe:
        _triple(recipe["origin"], f"{where}: origin")
    if "color" in recipe:
        for value in _triple(recipe["color"], f"{where}: color"):
            _unit(value, f"{where}: color")
    if "roll_deg" in recipe:
        _number(recipe["roll_deg"], f"{where}: roll_deg")
    for key in ("metalness", "roughness", "opacity"):
        if key in recipe:
            _unit(recipe[key], f"{where}: {key}")
    if "mesh_colors" in recipe:
        _mesh_map(
            recipe["mesh_colors"], f"{where}: mesh_colors",
            lambda c, w: [_unit(v, w) for v in _triple(c, w)],
        )
    if "mesh_opacity" in recipe:
        _mesh_map(recipe["mesh_opacity"], f"{where}: mesh_opacity", _unit)
    if "ignore_step_colors" in recipe and not isinstance(
        recipe["ignore_step_colors"], bool
    ):
        raise RecipeError(f"{where}: ignore_step_colors must be true or false")
    attrs = recipe.get("attrs", {})
    if not isinstance(attrs, dict):
        raise RecipeError(f"{where}: attrs must be a JSON object")
    for name, value in attrs.items():
        if isinstance(value, (dict, list)) or value is None:
            raise RecipeError(f"{where}: attrs.{name} must be a number or text")


def load_recipe_file(path):
    """One recipe file as written, validated (no group defaults merged in)."""
    return _read(path)


def _read(path):
    with open(path, encoding="utf-8") as handle:
        try:
            recipe = json.load(handle)
        except json.JSONDecodeError as exc:
            raise RecipeError(f"{path}: not valid JSON ({exc})") from exc
    validate_recipe(recipe, path)
    return recipe


def merge_recipes(base, override):
    """``override`` on top of ``base``; ``attrs`` merge key by key."""
    merged = {**base, **override}
    if "attrs" in base or "attrs" in override:
        merged["attrs"] = {**base.get("attrs", {}), **override.get("attrs", {})}
    return merged


def recipe_path(step_path):
    """Where the recipe for ``step_path`` is (or would be) written."""
    directory, filename = os.path.split(step_path)
    stem = os.path.splitext(filename)[0]
    wanted = (stem + RECIPE_SUFFIX).lower()
    if os.path.isdir(directory):
        for name in os.listdir(directory):
            if name.lower() == wanted:
                return os.path.join(directory, name)
    return os.path.join(directory, stem + RECIPE_SUFFIX)


def group_recipe(directory):
    """The defaults every STEP in ``directory`` shares; {} when there are none."""
    path = os.path.join(directory, GROUP_RECIPE)
    return _read(path) if os.path.isfile(path) else {}


def load_recipe(step_path):
    """The group recipe merged with this STEP file's own; {} when neither exists."""
    recipe = group_recipe(os.path.dirname(step_path))
    own = recipe_path(step_path)
    if os.path.isfile(own):
        recipe = merge_recipes(recipe, _read(own))
    return recipe


def shape_recipe(recipe):
    """``recipe`` without what only changes the look, not the meshes.

    One color for the whole part (``ignore_step_colors``) merges the STEP's
    color regions into fewer meshes, but the admin import previews that by
    painting every mesh, so it counts as look. A ``color`` without it is a
    fallback for uncolored faces, which decides how faces group: shape.
    """
    shape = {key: value for key, value in recipe.items() if key not in _LOOK_KEYS}
    if shape.get("ignore_step_colors"):
        shape.pop("ignore_step_colors")
        shape.pop("color", None)
    return shape


def _text(value):
    return str(value)


def _by_specificity(rules):
    # The importer matches mesh names as substrings, first rule wins: the
    # longer name goes first so "Housing_002" is not caught by "Housing".
    return sorted(rules.items(), key=lambda item: (-len(item[0]), item[0]))


def importer_arguments(recipe):
    """cad_importer options for ``recipe``, without the axis (see forward_axis)."""
    arguments = []
    if "origin" in recipe:
        arguments += ["--source-origin", *map(_text, recipe["origin"])]
    if "roll_deg" in recipe:
        arguments += ["--source-roll-deg", _text(recipe["roll_deg"])]
    if "color" in recipe:
        arguments += ["--color", *map(_text, recipe["color"])]
    if recipe.get("ignore_step_colors"):
        arguments.append("--ignore-step-colors")
    for key in ("metalness", "roughness", "opacity"):
        if key in recipe:
            arguments += [f"--{key}", _text(recipe[key])]
    for name, color in _by_specificity(recipe.get("mesh_colors", {})):
        arguments += ["--mesh-color", f"{name}={','.join(map(_text, color))}"]
    for name, value in _by_specificity(recipe.get("mesh_opacity", {})):
        arguments += ["--mesh-opacity", f"{name}={value}"]
    for name, value in recipe.get("attrs", {}).items():
        arguments += ["--attr", f"{name}={value}"]
    return arguments


# --- turning a converted part: from "rotate/move it like this" to a recipe ---
#
# The importer maps a STEP point p to q = M (p - origin), M being the forward
# axis followed by the roll about +X (cad_importer.orient_point). Rotating the
# converted part by R about its origin and then moving it by t gives
#     R q + t = M' (p - origin'),   M' = R M,   origin' = origin - M'^T t
# and M' is again one of the 24 axis/roll combinations when R turns by
# quarter turns.

_AXIS_ROWS = {
    "+X": ((1, 0, 0), (0, 1, 0), (0, 0, 1)),
    "-X": ((-1, 0, 0), (0, -1, 0), (0, 0, 1)),
    "+Y": ((0, 1, 0), (-1, 0, 0), (0, 0, 1)),
    "-Y": ((0, -1, 0), (1, 0, 0), (0, 0, 1)),
    "+Z": ((0, 0, 1), (0, 1, 0), (-1, 0, 0)),
    "-Z": ((0, 0, -1), (0, 1, 0), (1, 0, 0)),
}
_QUARTER_ROLLS = (0, 90, 180, 270)


def _matmul(a, b):
    return tuple(
        tuple(sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3))
        for i in range(3)
    )


def orientation_matrix(forward_axis, roll_deg=0.0):
    """M with q = M p: the STEP axis onto +X, then the roll about +X."""
    if roll_deg % 90 == 0:
        quarter = int(roll_deg // 90) % 4
        cosine, sine = ((1, 0), (0, 1), (-1, 0), (0, -1))[quarter]
    else:
        import math
        angle = math.radians(roll_deg)
        cosine, sine = math.cos(angle), math.sin(angle)
    roll = ((1, 0, 0), (0, cosine, -sine), (0, sine, cosine))
    return _matmul(roll, _AXIS_ROWS[forward_axis])


def _quarter_turn(rotation):
    """``rotation`` rounded to a signed permutation with determinant +1, or None."""
    try:
        rounded = tuple(tuple(int(round(v)) for v in row) for row in rotation)
    except (TypeError, ValueError):
        return None
    if len(rounded) != 3 or any(len(row) != 3 for row in rounded):
        return None
    for row, exact in zip(rounded, rotation):
        if sorted(abs(v) for v in row) != [0, 0, 1]:
            return None
        if any(abs(v - e) > 1e-3 for v, e in zip(row, exact)):
            return None
    columns = list(zip(*rounded))
    if any(sorted(abs(v) for v in column) != [0, 0, 1] for column in columns):
        return None
    a, b, c = rounded
    determinant = (
        a[0] * (b[1] * c[2] - b[2] * c[1])
        - a[1] * (b[0] * c[2] - b[2] * c[0])
        + a[2] * (b[0] * c[1] - b[1] * c[0])
    )
    return rounded if determinant == 1 else None


def turned_pose(forward_axis, roll_deg, origin, rotation, translation):
    """The (forward_axis, roll_deg, origin) that draws the part turned and moved.

    ``rotation`` (3x3, quarter turns only) and ``translation`` (mm) are in the
    converted model's own frame; the origin is in STEP mm.
    """
    turn = _quarter_turn(rotation)
    if turn is None:
        raise RecipeError("the part can only be turned by quarter turns")
    identity = turn == ((1, 0, 0), (0, 1, 0), (0, 0, 1))
    if identity:
        new_axis, new_roll = forward_axis, roll_deg
        new_matrix = orientation_matrix(forward_axis, roll_deg)
    else:
        if roll_deg % 90 != 0:
            raise RecipeError("turning needs a roll that is a multiple of 90°")
        wanted = _matmul(turn, orientation_matrix(forward_axis, roll_deg))
        for axis in _AXIS_ROWS:
            for roll in _QUARTER_ROLLS:
                if orientation_matrix(axis, roll) == wanted:
                    new_axis, new_roll, new_matrix = axis, roll, wanted
                    break
            else:
                continue
            break
    shift = [
        sum(new_matrix[row][column] * translation[row] for row in range(3))
        for column in range(3)
    ]
    new_origin = [round(origin[i] - shift[i], 6) + 0.0 for i in range(3)]
    return new_axis, new_roll, new_origin

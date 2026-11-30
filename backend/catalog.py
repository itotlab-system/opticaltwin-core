"""Keeping CAD-derived catalogue assets in step with the STEP files in cad/.

How each STEP is converted (axis, origin, colors, optics attributes) comes from
the recipe files beside it -- see opticaltwin/cad_recipes.py.
"""

import os
import threading

from opticaltwin import cad_recipes
from opticaltwin import optics_lib as ol
from opticaltwin import usd_utility as uu

from backend import config

_CAD_CATALOG_SYNC_LOCK = threading.Lock()

# The sync runs on every project load; say this once per folder, not each time.
_MISSING_CONVERTER_REPORTED = set()


def _report_missing_converter(step_count, cad_directory):
    if cad_directory in _MISSING_CONVERTER_REPORTED:
        return
    _MISSING_CONVERTER_REPORTED.add(cad_directory)
    print(
        f"  {step_count} STEP file(s) in {cad_directory} are not converted: "
        "the CAD converter is not installed. Run `pip install -r requirements-cad.txt` "
        "and restart the server."
    )


# STEP files that failed to convert: path -> the mtime of the version that
# failed. A failure is reported once and not retried on every project load;
# saving a new file over it (a later mtime) makes it eligible again.
_FAILED_CONVERSIONS = {}


def _report_failed_conversion(step_path, exc):
    shown = os.path.relpath(step_path, config.ROOT_DIR).replace(os.sep, "/")
    print(
        f"  Could not convert {shown}: {exc}\n"
        "  The file may be an incomplete download or not a STEP model. Download it\n"
        "  again, or move it out of cad/ (see docs/cad-models.md). Other parts and\n"
        "  projects are not affected."
    )


def _sync_cad_catalog_group(
    cad_directory,
    group_name,
    component_type,
    source_forward_axis,
):
    """Generate missing or stale nested assets for one CAD catalogue group."""
    if not os.path.isdir(cad_directory):
        return
    with _CAD_CATALOG_SYNC_LOCK:
        stale_steps = []
        for filename in sorted(os.listdir(cad_directory)):
            step_path = os.path.join(cad_directory, filename)
            stem, extension = os.path.splitext(filename)
            if (
                not os.path.isfile(step_path)
                or extension.lower() not in (".step", ".stp")
            ):
                continue
            component_dir = os.path.join(config.LIB_DIR, group_name, stem)
            output = os.path.join(component_dir, uu.MODEL_FILE)
            source_mtime = os.path.getmtime(step_path)
            if _FAILED_CONVERSIONS.get(step_path) == source_mtime:
                continue
            if (
                not os.path.isfile(output)
                or os.path.getmtime(output) < source_mtime
            ):
                stale_steps.append((step_path, stem))

        if not stale_steps:
            return
        try:
            from opticaltwin import cad_importer
        except ModuleNotFoundError as exc:
            # The converter is an optional install. Without it the STEP files
            # simply stay unconverted; refusing to load the project over them
            # would take the whole app down for a part nobody has placed yet.
            if (exc.name or "").split(".")[0] != "OCP":
                raise
            _report_missing_converter(len(stale_steps), cad_directory)
            return

        for step_path, stem in stale_steps:
            # One unreadable file (a truncated download, an HTML error page
            # saved as .step) or a broken recipe beside it must not fail the
            # project load it runs inside: that answered 500 for every project
            # until the file was found. SystemExit too, since the importer is a
            # CLI and argparse exits.
            try:
                recipe = cad_recipes.load_recipe(step_path)
                source_axis = recipe.get("forward_axis", source_forward_axis)
                cad_importer.main([
                    step_path,
                    "--type", component_type,
                    "--component-name", f"{group_name}/{stem}",
                    # "=" rather than a separate element: argparse reads a bare
                    # "-Z" as an unknown option, not as this option's value.
                    f"--source-forward-axis={source_axis}",
                    *cad_recipes.importer_arguments(recipe),
                ])
            except (Exception, SystemExit) as exc:
                _FAILED_CONVERSIONS[step_path] = os.path.getmtime(step_path)
                _report_failed_conversion(step_path, exc)


# The cad/ folders converted automatically: (folder, optics:type, source axis).
# tools/fetch_cad.py keeps its own copy of the folder names (AUTO_FOLDERS);
# tests/test_fetch_cad.py checks the two agree.
CAD_GROUPS = (
    ("Breadboard", "breadboard", "+X"),
    ("Beam Splitter", "beamsplitter", "AUTO"),
    ("Cage", "mount", "AUTO"),
    ("Detector", "detector", "+Z"),
    ("Holder", "holder", "AUTO"),
    ("Iris", "iris", "AUTO"),
    ("LED", "led", "+Y"),
    ("Laser", "laser", "AUTO"),
    ("Lens", "lens", "AUTO"),
    ("Mirror", "mirror", "AUTO"),
    ("Mount", "mount", "+Z"),
    ("Polarizer", "polarizer", "+Z"),
    ("Post", "post", "AUTO"),
    ("Rod", "rod", "+Y"),
    ("SLM", "slm", "AUTO"),
)


def _ensure_generic_library():
    """Write the generated parts if any is missing.

    They are what a checkout without manufacturer CAD draws, and a library
    built before they moved to components/Generic/ has none there: projects
    whose references were just rewritten to Generic/ would show empty parts
    until someone re-ran setup_projects.py.
    """
    missing = any(
        not os.path.isfile(uu.get_component_usda_path(config.LIB_DIR, asset))
        for asset in ol.LIBRARY
    )
    if missing:
        with _CAD_CATALOG_SYNC_LOCK:
            ol.build_component_library(config.LIB_DIR)


def _sync_cad_catalog():
    """Synchronize every element category authored under cad/."""
    _ensure_generic_library()
    for group_name, component_type, source_axis in CAD_GROUPS:
        _sync_cad_catalog_group(
            os.path.join(config.ROOT_DIR, "cad", group_name),
            group_name,
            component_type,
            source_axis,
        )

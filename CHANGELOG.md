# Changelog

All notable changes to OpticalTwin are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Each release is archived by Zenodo and gets its own version DOI. The concept DOI
[10.5281/zenodo.21594827](https://doi.org/10.5281/zenodo.21594827) always
resolves to the latest release, so a citation of it stays valid.

> This repository is a periodic export of the lab's development repository (see
> [CONTRIBUTING.md](CONTRIBUTING.md)). "Unreleased" therefore means *written and
> merged upstream, not yet in a public release here*.

## [Unreleased]

### Added

- **Label tab for figure labels.** The Inspector has Part / Label / Figure
  tabs. The Label tab edits the selected label's text, size, line, colours and
  visibility in one place. *Label all optics* labels every optic at once with
  the short codes a paper figure uses, numbered in beam order (L1, L2, BS, SLM,
  CAM). New labels start in a journal style with no box and no leader line, and
  *Apply this style to all labels* copies one label's look to the rest.
- **Keyboard gizmo switch and in-line copies.** `R` / `G` switch the selected
  part's gizmo between rotate and move. Holding `Ctrl+Shift` as you release a
  move arrow leaves the original in place and drops a copy on the same axis.
- **Project names in Japanese.** A project's name is now a display title and
  may contain Japanese, spaces and punctuation. The folder on disk stays ASCII,
  and renaming changes only the title.
- **More manufacturer conversion recipes** for parts such as the PBS251
  polarizing cube, CPS532 laser, LETO-3 and GAEA-2.1 SLMs, XRN25P/M and XRNV1/M
  stages, and the MHG-MP30 mount. The STEP files themselves are not included;
  download them from the vendor.

- **Import manufacturer CAD from the browser (admin).** With
  `OT_ADMIN_PASSWORD` set, *Add a part → Import CAD* uploads a STEP file,
  converts it in a separate process, and opens it in a preview: click a point
  to make it the zero point, drag or turn it against the beam, and choose its
  look (presets, colours, opacity, metal/matte) for the whole part or for
  selected sub-parts. Parts already in the catalogue open in the same editor
  from **✎** on their tile. Off unless the password is set.
- **See who else has a project open.** When someone else has the same bench
  open, a note at the top of the 3D view names them. If they change something,
  it offers *Reload* instead of leaving a stale bench on screen to be edited
  over; a move still waiting to be saved is sent first. Held in the server's
  memory only, like the undo history.
- **Which version is running.** `GET /api/version` returns the server's git
  commit (no login needed), and the gallery shows a small `v <commit>`, marked
  when the page and the server differ, so an old tab after an update is easy to
  spot.

### Changed

- **A selected group is outlined part by part.** Each member is traced in the
  group colour instead of a dashed box that could take in parts outside the
  group.
- **Vite 6** for the web client, along with minor and patch dependency updates
  (clears `npm audit`).

- **Per-part conversion fixes are now files, not code.** How a STEP file is
  turned, where its zero point is, and its colours and `optics:` attributes
  live in `cad/<Folder>/<file>.import.json` beside it (see the CAD guide),
  instead of special cases in the server. The parts converted before are
  converted exactly as before. New recipe keys: `opacity`, `mesh_colors`,
  `mesh_opacity`.

### Fixed

- **A beamsplitter split the beam in the wrong direction** when it was rotated
  about more than one axis, or when its CAD model's splitting face is not the
  standard one (the PBS251 splits in YZ). The split now follows the part as it
  is shown.
- **Parts built from cylinders let the beam pass through.** Only box-shaped
  parts stopped the beam. Cylinder-built parts (rods, filter discs, simple
  laser stand-ins) now stop it too.

- **"Edited 1 day ago" on every card after an update.** A card's edit time came
  from the scene file's modification time, which also changes on a `git pull`
  or a data migration. It now records the last edit made in the app.

- **One unreadable STEP file in `cad/` stopped every project from opening.**
  It is now skipped with a one-line message in the server's terminal, in
  English, and tried again once the file is replaced.
- **A fresh checkout showed an empty 3D view.** Opening any project swapped its
  generated breadboard for a manufacturer CAD board that this repository does
  not ship, leaving a board with no geometry. The generated board is now kept
  unless the CAD board is actually in your library, and new blank projects get
  the same treatment.
- **A password prompt with no password.** A server started without
  `OT_PASSWORD` asked for one anyway; any text was accepted. An open server now
  goes straight to the app.
- **"Detailed" view hid every generated part.** Only parts with a separate
  detailed model were drawn, which in a checkout without CAD is none of them.
  A part with one model is now drawn from it in both views.
- **The editor went blank without internet access.** The viewport's lighting
  image was fetched from a CDN at runtime, and a failed fetch took the page down
  with it. The image now ships with the app; nothing is fetched from another
  host.
- **A STEP file in `cad/` stopped every project from opening** when the CAD
  converter was not installed. The files are now left unconverted and the server
  says what to install.

### Changed

- **Gallery cards show a saved picture of the bench.** The editor takes the
  picture from the view already on screen, when you leave a bench or from
  *Export figure → Use as gallery thumbnail*, and the gallery shows that file
  instead of every browser rendering every bench. A picture older than its
  bench is retaken the next time you leave that bench.
- **Benches and the gallery open faster.** Large responses are sent gzipped
  (a CAD bench's payload shrinks about four times), and a bench's payload is
  built once and reused until someone edits it, instead of for every visitor.
- **One model per part; the Simple / Detailed switch is gone.** Every part has
  exactly one model, `components/<Group>/<Model>/model.usda`, instead of a
  light `lo.usda` and a detailed `hi.usda`, and the editor always draws it.
  The generated parts moved from `components/Low_model/` to
  `components/Generic/`. Projects saved before this keep working: their
  references are rewritten the first time they are opened. The CAD importer
  writes one `model.usda`; its `--lod` and `--lo-*` options are removed, and
  `--hi-linear-deflection` / `--hi-angular-deflection` are now
  `--linear-deflection` / `--angular-deflection`. An existing `components/`
  updates itself: the generated parts are rebuilt and CAD parts re-converted
  from `cad/` the next time a project opens.
- **Design from a laser works without CAD.** A library with no manufacturer
  lasers offers the generated 532 nm laser, so a new project can start from a
  beam straight after installing.
- The part browser shows generated parts under *Basic shapes* with consistent
  names, and the page has an icon.
- **Windows commands in the quick start.** The README says which systems it runs
  on and gives a Windows block next to the Linux and macOS one; the commands
  shown before failed on their first line in Command Prompt.
- The CAD guide starts with a three-part first try (lens, mirror, breadboard),
  says to keep the manufacturer's file name, since tuned conversion settings
  are matched by it, and says where conversion errors appear.
- **Adding a manufacturer model is one documented flow**, from the vendor's
  page to the part on the bench
  ([Manufacturer CAD models](docs/cad-models.md)). Models are downloaded by
  hand; `tools/fetch_cad.py --list` now prints, for each missing part, the page
  to open and the path to save to, and flags the few that need converting by
  hand.
- **The quick start checks Python and Node first**, links to their installers,
  uses `python -m venv` on Windows (the `py` launcher is often missing), and
  explains the `(.venv)` prompt. Getting started has a conda variant.
- **Any Python from 3.12 up.** The quick start no longer asks for exactly 3.12
  (`python3.12`, `py -3.12`), which failed for anyone with a newer one; CI now
  tests 3.12, 3.13 and 3.14.
- **A shorter quick start.** One terminal and one address: build the web app
  once, then `python server.py` and open http://localhost:8000. The two-server
  development setup moved to CONTRIBUTING.
- **Adding manufacturer CAD is documented as a drop-in.** Save a STEP file under
  `cad/<kind>/` and it is converted and added to the part browser. See
  [Manufacturer CAD models](docs/cad-models.md).
- `requirements-cad.txt` pins the CAD converter. An unpinned
  `pip install cadquery-ocp` now installs a version the importer cannot load.
- `server.py` prints the address to open, and says so when the web app has not
  been built.

## [2.0.0] — 2026-11-06

A major version because two commands and one REST route changed; see
*Changed* and *Removed*. Scenes, the USD conventions and every other API route
are unchanged, so existing setups open as before.

### Added

- **Design from a laser.** A new project can start from a laser instead of an
  empty board. Parts snap onto the beam as they are dragged near it, and a click
  on a mirror or splitter folds the beam there.
- **Build a bench from a photo.** Sketch the beam path over a photo of a real
  setup, mark the parts on it, and the bench is assembled along that path.
- **Who edited.** Each browser is asked once for a name, and a project's card
  shows who edited it last and when. It is attribution on a trusted network, not
  access control.
- **Loading feedback.** Opening a bench, switching to Detailed and undo/redo in
  Detailed show what they are waiting for. The indicator appears only after
  0.3 s, so quick actions never flash it.

### Changed

- **Commands for the conversion tools** (run from the repository root):

  | Before | Now |
  |---|---|
  | `python cad_importer.py …` | `python -m opticaltwin.cad_importer …` |
  | `python usd_to_web.py` | `python -m opticaltwin.usd_to_web` |
  | `python optical_bench_prototype.py` | `python scripts/optical_bench_prototype.py` |

- **Code layout.** The core library is now the `opticaltwin/` package, the web
  backend the `backend/` package with one module per area, examples live in
  `scripts/` and every test in `tests/`. `python server.py` starts the app as
  before. Code that imported a module directly (`import optics_lib`) now imports
  it from the package (`from opticaltwin import optics_lib`).
- **Tests run with pytest**: `pip install -r requirements-dev.txt` then
  `python -m pytest tests/`.
- **Moving parts is faster.** A drag saves once when it is released, and the beam
  is retraced from cached part geometry instead of re-reading every asset.
- **Switching a laser and placing a part are fast in Detailed mode.** Both used to
  re-send the whole bench with every high-detail model: about 9 s and 45 MB on a
  47-part bench. They now answer with only what changed (10 kB), in 0.06 s and
  0.1 s.
- **A clearer toolbar.** “LOD: LO/HI” is now a **Simple | Detailed** switch, the
  laser button shows its state like a lamp (**● Laser on / ○ Laser off**), every
  label follows the UI language, and dividers group the controls by purpose.

### Removed

- **`GET /api/projects/<name>/beam/paraxial`** and the server-side Gaussian
  beam-width (ABCD) calculation behind it. Nothing in the app called it, and
  focusing and beam-width physics are outside OpticalTwin's scope: beams are
  planning lines.

### Fixed

- Deleting a selected pin with the Delete key now saves; the pin used to come
  back after a reload.
- A CAD import test that failed whenever `cadquery-ocp` was installed.

## [1.1.0] — 2026-09-23

### Added

- **Figure callouts and export.** A callout mode turns a bench into a paper
  figure: click a part and it gets a label box on a leader line, like the
  annotated setup photos in a methods section. The text is free and starts as the
  part's type. Labels can be dragged, re-aimed at a point on the part, coloured
  from a small palette, and hidden one by one or all at once. The figure exports
  as **PNG, PDF or SVG** at 1–4× resolution, on the viewport, white or a
  transparent background. SVG keeps the labels as real text so they can be
  retyped in a vector editor; the PDF is lossless. Callouts are annotation only
  and move no component.
- **Visual part browser.** Parts are picked from a full-screen catalogue with a
  category list, search across model number, type and specs, and a picture of
  every part rendered from its own CAD. A real photograph placed next to an asset
  as `preview.png` is used instead.
- **Project gallery.** Cards show a thumbnail of the bench, when it was last
  edited and the board size, and collect their actions in a keyboard-accessible
  "⋯" menu. Projects can be renamed from their card, filed into folders and
  archived out of the way. Folder and archive state live in a small
  `project.json` beside the scene, not in the scene itself.
- **Outliner in beam order.** Components are listed in the order the beam
  reaches them.
- **USAF 1951 resolution target**, drawn on both faces of a target component.
- **Per-mesh colours in CAD import**, so a multi-body STEP part can carry its
  real colours.

- **Beam-segment editing in the 3D viewport.** Beam legs are selectable objects.
  Clicking a leg opens an editor beside it that sets the drawn length and the
  width at each end, with four shapes — parallel, expand, shrink, focus — driving
  both ends from a single width. Widths are drag bars rather than spinner boxes,
  because a beam width is judged by eye against the optics. The profile is stored
  per leg and survives components being moved. It is a planning sketch: editing a
  leg changes only how that leg is drawn and moves no component.
- **Component grouping.** Ctrl+click to multi-select, `Ctrl+G` / `Ctrl+Shift+G`
  to group and ungroup, then move or rotate a group as one rigid body. Clicking
  selects the group, double-clicking drills into a member.
- **Copy and paste.** `Ctrl+C` / `Ctrl+V` / `Ctrl+D` on a selection, and a
  Duplicate button in the Inspector. Copies are made server-side from the USD
  prim spec, so the library reference and every authored override come along.
  The clipboard also crosses projects.
- **Undo and redo.** `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`) and toolbar buttons,
  covering every mutating operation including delete. History is per project,
  shared between users, and in memory only — it is lost on server restart.
- **Laser on/off** per laser source, from the toolbar.
- **Viewport background** — dark, gray and light, chosen independently of the UI
  theme and remembered per project. The mid gray exists for visibility: black anodized mounts vanish against
  near-black and silver optics wash out against near-white.
- `cad/SOURCES.toml` and `tools/fetch_cad.py` — a manifest of the manufacturer
  CAD parts the component library was built from, with a script to fetch the ones
  that have a direct link and print the product page for the rest. Pointers only;
  no vendor CAD is redistributed.
- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md` and this changelog.
- Continuous integration on pull requests: Python tests and a frontend
  type-check and build.

### Changed

- **A new part lands on the board.** It used to be placed at its optical centre,
  which buried the lower half of every lens and mirror in the breadboard.
- **Moving a part no longer re-sends the whole scene.** A move returns only
  transforms and the retraced beam: 7 kB in 70 ms on a 37-part bench, where it
  had been up to 50 MB and 18 s at high level of detail.
- The part catalogue opens faster and remembers its size.
- The model-number picker moved from the bench into the Inspector.
- The beam editor closes when you click away from it.
- The login screen follows the application's design.

### Fixed

- Placement clamping works on a board whose bounding box is empty.
- Sensors block the beam on their housing as well as their active area. Testing
  only the sensor plane let light pass through a camera turned side-on, because
  an edge-on plane makes the intersection test degenerate.
- Beam legs that only pass straight through structural hardware are fused, so a
  real bench reports the dozen stretches a user means rather than 25 slivers,
  most of them between cage plates.
- The interaction budget counts pass-throughs and is large enough for a real
  bench. It used to run out mid-bench, report the beam as escaping, and leave the
  camera at the end unreachable.

### Known issues

- Switching a project to high level of detail can empty the scene: 13 of the
  generated components have no `hi.usda`, and the switch drops every component
  rather than falling back per part.

## [1.0.0] — 2026-07-26

Initial public release.

### Added

- **USD data model.** Millimetre units, Z-up, optical axis along +X, custom
  attributes in the `optics:` namespace. Each optic is its own `.usda` asset;
  setups pull them in by USD Reference, so one asset can be placed many times and
  scenes stay text that diffs and merges in git.
- **Component library generators** (`optics_lib.py`) — lenses, mirrors,
  beamsplitters, polarizers, irises, detectors and mounts at Ø1″ / 30 mm-cage
  standard dimensions, plus breadboard, placement and beam helpers.
- **Setup templates** (`templates.py`) and project scaffolding
  (`setup_projects.py`).
- **Web editor** — a Flask backend reading and writing USD directly, with a React
  and React Three Fiber client: outliner, 3D viewport, and a numeric inspector.
  Every edit is written straight back to the `.usda` file; the editor holds no
  hidden state.
- **Beam path resolution** (`beam_tracer.py`) — straight planning lines between
  components, with geometric folds at mirrors and beamsplitters. No refraction,
  focusing, diffraction or ray tracing, by design.
- **CAD import** (`cad_importer.py`) — STEP to USD conversion for manufacturer
  models you supply yourself.
- **glTF export** (`usd_to_web.py`) and a static, view-only viewer.
- Shared-password access control via `OT_PASSWORD`, for use on a trusted LAN.

[Unreleased]: https://github.com/itotlab-system/opticaltwin-core/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/itotlab-system/opticaltwin-core/compare/v1.1.0...v2.0.0
[1.1.0]: https://github.com/itotlab-system/opticaltwin-core/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/itotlab-system/opticaltwin-core/releases/tag/v1.0.0

# Manufacturer CAD models

[← Back to the README](../README.md)

Out of the box, OpticalTwin draws parts as simple generated shapes. This page
shows how to add the
manufacturer's own 3D model of a part you own, so the bench on screen looks like
the bench on your table.

**You download the models yourself.** No manufacturer CAD data is included in
this repository, and OpticalTwin never downloads it for you. Vendor STEP models
remain the property of their manufacturer; their terms generally allow use in
your own design work but not redistribution. You fetch each model from the
manufacturer's site, and OpticalTwin converts it on your machine.

## The flow at a glance

```
 1. Install the converter         pip install -r requirements-cad.txt   (once)
 2. Download the STEP file        from the part's page on the manufacturer's site
 3. Save it into cad/<Folder>/    the folder says what kind of part it is
 4. Open your project again       the file is converted, a few seconds per part
 5. ▦ Add a part → <Folder>       pick it and click on the board, as its full model
```

## Try it with three parts

A first run that shows every part of the flow: a lens and a mirror you place
yourself, and a breadboard that replaces the generated one on its own. Download
the STEP file from each page and save it at the path shown (steps 2 and 3 below
explain both).

| Part | Product page | Save as |
|---|---|---|
| Lens LA1417-AB | <https://www.thorlabs.com/thorproduct.cfm?partnumber=LA1417-AB> | `cad/Lens/LA1417-AB-Step.step` |
| Mirror BBSQ2-E02 | <https://www.thorlabs.com/thorproduct.cfm?partnumber=BBSQ2-E02> | `cad/Mirror/BBSQ2-E02-Step.step` |
| Breadboard MB6060/M | <https://www.thorlabs.com/thorproduct.cfm?partnumber=MB6060/M> | `cad/Breadboard/MB6060_M-Step.step` |

Create the folders first, from the repository root:

```bash
mkdir -p cad/Lens cad/Mirror cad/Breadboard      # Linux and macOS
mkdir cad\Lens cad\Mirror cad\Breadboard          # Windows
```

Then open `project1`: the board is now the Thorlabs one, *Lens* and *Mirror*
appear in **▦ Add a part**, each drawn from its full model.

The steps below go through the same flow for any part.

## 1. Install the converter, once

Stop the server (Ctrl+C), check that your environment is active (`(.venv)` at
the start of the prompt), and install:

```bash
pip install -r requirements-cad.txt
```

It is a large download, a few hundred MB. Then start the server again with
`python server.py`. This restart is needed only this once, so the server finds
the newly installed converter.

## 2. Download the STEP file

1. Open the part's page on the manufacturer's site, for example
   <https://www.thorlabs.com/thorproduct.cfm?partnumber=LA1417-AB>.
2. Find the CAD downloads for that part number. On Thorlabs pages they are
   in the part's row of the table, or under a *CAD* or *Documents* tab.
3. Choose the **STEP** format (`.step` or `.stp`). Some vendors ask you to
   accept their terms or sign in first; do that in the browser.
4. If the download is a `.zip`, extract it. You need the `.step` or `.stp` file
   inside.

## 3. Save it into the folder for its kind of part

Create a folder under `cad/` named after the kind of part, and save the file in
it. **Keep the file name the manufacturer gave it** (Thorlabs files are named
like `LA1417-AB-Step.step`). The name is what the part browser shows, and some
parts are converted with settings tuned for them, which are matched by that
name; `python tools/fetch_cad.py --list` prints the expected name for every part
in the lab's list.

```
cad/
├── Lens/LA1417-AB-Step.step
├── Mirror/BBSQ2-E02-Step.step
└── Breadboard/MB6060_M-Step.step
```

On Windows, create the folder from the repository root with
`mkdir cad\Lens`, or in File Explorer.

The folder decides what the part *is*, which is how the beam knows that a mirror
folds it and a camera stops it. Only these folder names are read:

| Folder | Kind of part |
|---|---|
| `Laser` | laser source |
| `LED` | LED source |
| `Lens` | lens |
| `Mirror` | mirror |
| `Beam Splitter` | beamsplitter |
| `Polarizer` | polarizer |
| `Iris` | iris |
| `SLM` | spatial light modulator |
| `Detector` | detector or camera |
| `Breadboard` | breadboard |
| `Holder`, `Mount`, `Cage`, `Post`, `Rod` | mounting hardware |

A file in any other folder is ignored; see [Parts the folders do not
cover](#parts-the-folders-do-not-cover).

## 4. Open your project again

In the browser, go back to the project list and open your project, or reload
the page. New STEP files are converted while the project opens: a few seconds
per part, longer for a large one such as a camera body. You do not need to
restart the server for new files, only for installing the converter.

**Keep an eye on the terminal running `python server.py` during this first
open.** Conversion problems are reported there, not in the browser. A file that
cannot be converted is skipped, and the terminal says so once, starting with:

```
  Could not convert cad/Mirror/BBSQ2-E02-Step.step: the file could not be read as a STEP model
```

The project and every other part still open. Usually the download was
incomplete or saved a web page instead of the model: download it again and
save it over the old file, and it is tried again the next time a project
opens. If a good file still fails, see
[Parts the folders do not cover](#parts-the-folders-do-not-cover) to convert it
by hand.

Each converted part is written to `components/<Folder>/<file name>/model.usda`,
one model per part. Both `cad/` and `components/` stay on your machine.

## 5. Put the part on the bench

1. Click **▦ Add a part** above the parts list on the left. The part browser
   opens over the bench.
2. Pick the folder name (*Lens* in this example) in the list of categories, or
   type the part number in the search box. Each tile shows a picture drawn from
   the model you added.
3. Click the tile. The browser closes and the part follows your cursor; click on
   the board where it should go. Parts dropped near a beam snap onto it.

A CAD part is added *next to* the generated parts already on your bench; it
does not replace them. To upgrade an existing bench, place the CAD part where
the generated one is, using the Inspector on the right to type the same
position, then select the generated part and delete it.

## Breadboards and lasers

- **A breadboard** in `cad/Breadboard/` replaces the generated board. Save the
  Thorlabs MB6060/M model as exactly `cad/Breadboard/MB6060_M-Step.step` to make
  it the default; every project, including existing ones, then uses that
  600 × 600 mm board centred on the origin. Other breadboard models in the
  folder can be chosen per project in the Inspector when nothing is selected.
- **A laser** in `cad/Laser/` takes the place of the generated laser in
  *Design from a laser*: new projects can start with your own laser model on
  the board. With several, you choose one by colour and model number.

## Start from the lab's parts list

`cad/SOURCES.toml` lists the parts our own library was built from: part numbers,
vendors and product pages, with no geometry. It is a useful shopping list even
if your bench differs. To see each part's page and the exact path to save its
file to:

```bash
python tools/fetch_cad.py --list
```

It prints, for each part you do not have yet, the page to open and where to save
the download. Follow steps 2 to 5 above for each one. Edit the manifest to match
the parts you own.

## Fix how a part is turned or coloured

Some STEP files arrive facing the wrong way, with their origin away from the
optical centre, or with no colours at all. The fixes for one part live in a
small JSON file beside it, so a fix is never a code change:

```
cad/Lens/MVL12M1-Step.step
cad/Lens/MVL12M1-Step.import.json      ← fixes for that file only
cad/Breadboard/_group.import.json      ← defaults for every file in the folder
```

```json
{
  "note": "Thread at +X; the STEP is authored 40.894 mm off its own origin.",
  "forward_axis": "+X",
  "origin": [-40.894, 0, 0],
  "ignore_step_colors": true,
  "color": [0.051269, 0.051269, 0.051269],
  "attrs": {"focalLength_mm": 12, "mount": "C"}
}
```

`forward_axis` is the STEP axis that should face the beam (`+X` … `-Z`, or
`AUTO`), `origin` the STEP point that becomes the part's zero point,
`roll_deg` a turn about the beam. For the look: `color` with
`ignore_step_colors` (one colour for the whole part), `opacity`,
`metalness`, `roughness`, and per sub-part `mesh_colors` / `mesh_opacity`
(keyed by the mesh names in the generated `model.usda`). `attrs` become the
part's `optics:` attributes. The full list is at the top of
`opticaltwin/cad_recipes.py`. Delete the part's `model.usda` after editing a
recipe; it is converted again the next time a project opens.

### Or from the browser (admin)

With `OT_ADMIN_PASSWORD` set on the server (see
[Running it for your lab](deployment.md#access-control)), **▦ Add a part**
shows **Import CAD**: upload a STEP file, choose its folder and name, then
place and style it in a preview before it is added. Hover a part in the
browser and click **✎** to edit one already in the catalogue the same way.

- **Position and zero point:** click a point on the part to make it the zero
  point, drag it, turn it by quarter turns, or snap its centre onto the beam.
- **Look:** presets (matte black, anodized, aluminium, glass), colours,
  opacity and metal/matte, for the whole part or for selected sub-parts.

What you choose is saved as the part's recipe file above, so the catalogue can
rebuild the part from the STEP file later and get the same result. Editing a
part changes it in every project that uses it; the editor lists them first.

## Parts the folders do not cover

A part whose kind has no folder above (a resolution target, a camera with a
lens, a beam expander) is converted by hand, with its type given explicitly:

```bash
python -m opticaltwin.cad_importer cad/Target/R1L1S7P-Step.step --type target \
    --component-name Target/R1L1S7P-Step
```

The same command fixes a model that comes in facing the wrong way, sitting off
its optical axis, or too heavy to edit smoothly. See
[dev/ASSETS.md](dev/ASSETS.md) for the conversion and optimisation options.

## If nothing appears

| What you see | Cause and fix |
|---|---|
| The server prints "STEP file(s) … are not converted" | The converter is not installed, or was installed while the server was running. Run `pip install -r requirements-cad.txt` with the environment active, then restart the server. |
| An import error naming `OCP` | A different version of the converter is installed. Install the pinned one with `pip install -r requirements-cad.txt`. |
| The terminal says `Could not convert …` | The file is not a readable STEP model, usually an incomplete download. Download it again and save it over the old one; it is tried again the next time a project opens. |
| The part is missing from the part browser | Check that the file is directly inside one of the folders above (not in a subfolder, and not still inside a `.zip`), and ends in `.step` or `.stp`. Then open the project again. |
| The bench still shows simple shapes | The parts on the bench are still the generated ones. Add the CAD part from the part browser (step 5). |

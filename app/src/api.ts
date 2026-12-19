import type {
  AssemblyCatalog,
  FreeAssemblyDraft,
  Component,
  ComponentGroup,
  ComponentUpdate,
  FigureCallout,
  MovePayload,
  PinAnnotation,
  ProjectData,
  LaserOption,
  NewProjectStart,
  PhotoBuildPart,
  PhotoLabels,
  PresenceState,
  ProjectSummary,
  Template,
} from "./types";
import { CLIENT_ID, editorHeaders } from "./editorName";

// In dev these go through the Vite proxy to the Python backend (:8000).
const j = (r: Response) => {
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  return r.json();
};
const post = (url: string, body?: unknown) =>
  fetch(url, {
    method: "POST",
    // Every edit goes through here, so every edit says who made it.
    headers: { "Content-Type": "application/json", ...editorHeaders() },
    body: body ? JSON.stringify(body) : undefined,
  }).then(j);

// Like `j`, but a refusal carries the server's own reason ("already exists",
// "not a STEP file"): the admin import has nothing else to show.
const jReason = async (r: Response) => {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error || `${r.status} ${r.statusText}`);
  return body;
};

export type CadImportGroup = { group: string; type: string; forwardAxis: string };

/** An import recipe (opticaltwin/cad_recipes.py); unknown keys are kept as-is. */
export type CadRecipe = {
  forward_axis?: string;
  roll_deg?: number;
  origin?: [number, number, number];
  color?: [number, number, number];
  ignore_step_colors?: boolean;
  metalness?: number;
  roughness?: number;
  opacity?: number;
  mesh_colors?: Record<string, [number, number, number]>;
  mesh_opacity?: Record<string, number>;
  [key: string]: unknown;
};

export type CadImportJob = {
  job: string;
  group: string;
  type: string;
  name: string;
  recipe: CadRecipe;
  groupRecipe: CadRecipe;
  status: "converting" | "ready" | "failed" | "committed";
  error: string;
  existing: boolean;
  committing: boolean;
  usedIn?: string[];
  asset?: string;
  preview?: Component;
  /** The axis, roll and origin the last conversion actually used. */
  pose?: { forwardAxis: string; rollDeg: number; origin: [number, number, number] };
};

export const api = {
  // --- admin CAD import (backend/cad_import.py) --------------------------
  adminStatus: (): Promise<{ enabled: boolean; admin: boolean }> =>
    fetch("/api/admin/status").then(j),
  adminLogin: (password: string) =>
    fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }).then((r) => r.ok),
  cadImportGroups: (): Promise<{ groups: CadImportGroup[] }> =>
    fetch("/api/admin/cad/groups").then(j),
  cadImport: (file: File, group: string, name: string): Promise<{ job: string }> => {
    const form = new FormData();
    form.append("file", file);
    form.append("group", group);
    form.append("name", name);
    return fetch("/api/admin/cad/import", { method: "POST", body: form }).then(jReason);
  },
  cadImportJob: (job: string): Promise<CadImportJob> =>
    fetch(`/api/admin/cad/jobs/${job}`).then(jReason),
  cadEditPart: (asset: string): Promise<{ job: string }> =>
    fetch("/api/admin/cad/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset }),
    }).then(jReason),
  cadImportRecipe: (job: string, recipe: CadRecipe): Promise<{ converting: boolean }> =>
    fetch(`/api/admin/cad/jobs/${job}/recipe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(recipe),
    }).then(jReason),
  // Turn/move the converted part (its own frame); answers the new recipe.
  cadImportTransform: (
    job: string, recipe: CadRecipe, rotation: number[][], translation: number[],
  ): Promise<{ recipe: CadRecipe }> =>
    fetch(`/api/admin/cad/jobs/${job}/transform`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipe, rotation, translation }),
    }).then(jReason),
  // Answers at once; poll the job until it reports "committed".
  cadImportCommit: (job: string, recipe: CadRecipe) =>
    fetch(`/api/admin/cad/jobs/${job}/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(recipe),
    }).then(jReason),
  cadImportCancel: (job: string) =>
    fetch(`/api/admin/cad/jobs/${job}/cancel`, { method: "POST" }).then(jReason),


  listProjects: (): Promise<{
    projects: ProjectSummary[]; templates: Template[];
    lasers?: LaserOption[]; defaultBeamHeight?: number;
  }> => fetch("/api/projects").then(j),

  // `start` only matters for the "from_laser" template: which laser, and the
  // beam height (mm above the board) the whole design is built at.
  createProject: (
    name: string, template: string, start: NewProjectStart = {},
  ): Promise<{ ok: boolean; name: string }> =>
    post("/api/projects", { name, template, ...start }),

  removeProject: (name: string) => post(`/api/projects/${name}/remove`),

  // The backend sanitises the typed name, so the one it returns is authoritative.
  renameProject: (name: string, newName: string): Promise<{ ok: boolean; name: string }> =>
    post(`/api/projects/${name}/rename`, { name: newName }),

  // Copy a whole project; the backend picks the <name>_copy name.
  duplicateProject: (name: string): Promise<{ ok: boolean; name: string }> =>
    post(`/api/projects/${name}/duplicate`),

  // File a project into a folder and/or archive it. Each field is applied only
  // if sent, so archiving never disturbs the folder. folder: "" un-files it.
  setProjectMeta: (
    name: string,
    meta: { folder?: string; archived?: boolean }
  ): Promise<{ ok: boolean; project: ProjectSummary }> =>
    post(`/api/projects/${name}/meta`, meta),

  // One catalogue part's geometry, fetched when the part browser draws its
  // tile or the placement ghost needs it. One part at a time: the project
  // payload carries only each part's metadata, never its mesh.
  // 2D assembly editor: the recipes, then place one or rebuild a placed one.
  listAssemblies: (): Promise<AssemblyCatalog> => fetch("/api/assemblies").then(j),
  addAssembly: (p: string, draft: FreeAssemblyDraft, x: number, y: number):
    Promise<MovePayload & { names: string[]; groups: ComponentGroup[] }> =>
    post(`/api/projects/${p}/assemblies`, { ...draft, x, y }),
  updateAssembly: (p: string, groupId: string, draft: FreeAssemblyDraft):
    Promise<ProjectData & { names: string[] }> =>
    post(`/api/projects/${p}/assemblies/update`, { ...draft, groupId }),

  libraryPreview: (asset: string): Promise<{ component: Component }> =>
    fetch(`/api/library/preview/${encodeURI(asset)}`).then(j),

  getProject: (p: string): Promise<ProjectData> =>
    fetch(`/api/projects/${p}`).then(j),

  updateBoardModel: (
    p: string,
    asset: string
  ): Promise<ProjectData & { ok: boolean }> =>
    post(`/api/projects/${p}/board/model`, { asset }),

  // Moves return a MovePayload, not the whole scene: transforms plus the
  // retraced beam, with no geometry. Fold it in with mergeMove.
  updateComponent: (
    p: string,
    c: string,
    body: {
      x?: number;
      y?: number;
      z?: number;
      rotX?: number;
      rotY?: number;
      rotZ?: number;
    }
  ): Promise<MovePayload> =>
    post(`/api/projects/${p}/components/${c}`, body),

  updateComponentModel: (
    p: string,
    c: string,
    asset: string
  ): Promise<ProjectData & { ok: boolean }> =>
    post(`/api/projects/${p}/components/${c}/model`, { asset }),

  // Move several components in one request — one USD save, one beam retrace.
  updateComponents: (
    p: string,
    updates: ComponentUpdate[]
  ): Promise<MovePayload> =>
    post(`/api/projects/${p}/components/batch`, { updates }),

  // Replaces the whole group list: create, rename and ungroup all go through it.
  updateGroups: (p: string, groups: ComponentGroup[]): Promise<{ ok: boolean; groups: ComponentGroup[] }> =>
    post(`/api/projects/${p}/groups`, { groups }),

  // `snap` lets an in-beam part dropped near the beam land IN it (centred, at
  // beam height, facing along it); false puts it exactly where it was dropped.
  // Answers with a move payload plus the new part(s), merged with mergeMove.
  addComponent: (
    p: string, asset: string, x: number, y: number, snap = true
  ): Promise<MovePayload & { name: string; snapped: string | null }> =>
    post(`/api/projects/${p}/add`, { asset, x, y, snap }),

  // Turn a mirror or beamsplitter so the beam leaves it to that side.
  foldBeam: (p: string, c: string, turn: "left" | "right"): Promise<MovePayload> =>
    post(`/api/projects/${p}/components/${c}/fold`, { turn }),

  // --- building a bench from a photo (see PhotoBuilder) -------------------
  uploadPhoto: (p: string, jpeg: Blob): Promise<{ ok: boolean; file: string }> =>
    fetch(`/api/projects/${p}/photo`, {
      method: "POST",
      headers: { "Content-Type": "image/jpeg", ...editorHeaders() },
      body: jpeg,
    }).then(j),

  photoUrl: (p: string, file: string) => `/api/projects/${p}/photo/${file}`,

  uploadThumbnail: (p: string, png: Blob): Promise<{ ok: boolean }> =>
    fetch(`/api/projects/${p}/thumbnail`, {
      method: "POST",
      headers: { "Content-Type": "image/png", ...editorHeaders() },
      body: png,
    }).then(j),

  thumbnailUrl: (p: string, v: string) =>
    `/api/projects/${encodeURIComponent(p)}/thumbnail.png?v=${encodeURIComponent(v)}`,

  getPhotoLabels: (p: string): Promise<PhotoLabels> =>
    fetch(`/api/projects/${p}/photo-labels`).then(j),

  savePhotoLabels: (p: string, labels: PhotoLabels) =>
    post(`/api/projects/${p}/photo-labels`, labels),

  buildFromPhoto: (
    p: string, beamHeight: number, parts: PhotoBuildPart[],
  ): Promise<ProjectData & { built: Record<string, string> }> =>
    post(`/api/projects/${p}/photo/build`, { beamHeight, parts }),

  deleteComponent: (p: string, c: string) =>
    post(`/api/projects/${p}/delete/${c}`),

  // Paste: copy components into project `p`, offset from their originals.
  // `sourceProject` takes them out of a different project — a paste of parts
  // copied elsewhere. Only `p` is modified.
  duplicateComponents: (
    p: string,
    names: string[],
    offsetX: number,
    offsetY: number,
    sourceProject?: string,
    offsetZ = 0,
  ): Promise<ProjectData & { ok: boolean; names: string[] }> =>
    post(`/api/projects/${p}/components/duplicate`,
         { names, offsetX, offsetY, offsetZ, sourceProject }),

  updatePins: (p: string, pins: PinAnnotation[]): Promise<{ ok: boolean; pins: PinAnnotation[] }> =>
    post(`/api/projects/${p}/pins`, { pins }),

  // Replace the project's figure callouts. Whole-list, like pins and groups:
  // one drag or one delete is one undo step either way.
  updateCallouts: (
    p: string,
    callouts: FigureCallout[]
  ): Promise<{ ok: boolean; callouts: FigureCallout[]; canUndo?: boolean; canRedo?: boolean }> =>
    post(`/api/projects/${p}/callouts`, { callouts }),

  // Switch lasers on or off. A laser that is off emits nothing, so the bench
  // goes dark. Omit `names` to switch every laser in the project.
  switchLasers: (
    p: string,
    on: boolean,
    names?: string[]
  ): Promise<MovePayload & { switched: string[] }> =>
    post(`/api/projects/${p}/lasers`, { on, names }),

  // Draw one leg of the beam: its width at each end, optionally pinched to a
  // waist. Affects only that leg — it is a sketch, not a simulation.
  shapeBeamSegment: (
    p: string,
    body: {
      key: string;
      wIn?: number;
      wOut?: number;
      waistAt?: number;
      waistW?: number;
      lengthMm?: number;
      clear?: boolean;
    }
  ): Promise<MovePayload> =>
    post(`/api/projects/${p}/beam/shape`, body),

  // Set or clear a pin override on a beam node. position=null clears the pin.
  pinBeamNode: (p: string, segment: number, node: number, position: [number, number, number] | null) =>
    post(`/api/projects/${p}/beam/pin`, { segment, node, position }),

  // Rewind / replay one editing step. `stepped` is false when the stack is
  // empty; the payload is still the current scene either way.
  undo: (p: string): Promise<ProjectData & { stepped: boolean }> =>
    post(`/api/projects/${p}/undo`),

  redo: (p: string): Promise<ProjectData & { stepped: boolean }> =>
    post(`/api/projects/${p}/redo`),


  // Who else has this project open (backend/presence.py). Sent every few
  // seconds while the bench is visible; the reply drives the presence banner.
  presence: (p: string): Promise<PresenceState> =>
    post(`/api/projects/${p}/presence`, { clientId: CLIENT_ID }),

  // Closing the tab: a beacon, because a fetch started in pagehide is cancelled.
  leavePresence: (p: string) => {
    const body = new Blob([JSON.stringify({ clientId: CLIENT_ID })],
      { type: "application/json" });
    navigator.sendBeacon(`/api/projects/${p}/presence/leave`, body);
  },

  // cache-busted model URL for the viewport
  modelUrl: (p: string, version: number) => `/model/${p}.glb?v=${version}`,
};

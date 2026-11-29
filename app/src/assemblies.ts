// Pure helpers for the 2D assembly builder: one main part paired with supports.
import { partModel } from "./ui/partLabels";
import type {
  AssemblyCatalog, AssemblyPart, Component, ComponentGroup, FreeAssemblyDraft,
  FreeAssemblyMemberPose,
} from "./types";

/** `optics:assemblyKey` on every member the builder placed. */
export const ASSEMBLY_KEY = "assembly";
export const MAIN_SLOT = "main";
export const SUPPORT_TYPES = ["mount", "holder", "post"] as const;
export type SupportType = typeof SUPPORT_TYPES[number];

const isSupport = (type: string | undefined) =>
  SUPPORT_TYPES.includes(type as SupportType);

/** The parts the builder starts from: everything in the catalogue but supports. */
export function mainParts(library: string[], previews: Record<string, Component> = {}): string[] {
  return library.filter((asset) => previews[asset]?.type && !isSupport(previews[asset].type));
}

/** Parts held straight by a post holder (or their own clamp): no optic mount. */
const MOUNTLESS_TYPES = new Set(["camera", "laser", "slm", "detector", "led"]);
// A mount's bore is the optic's diameter less its retaining lip: an Ø50.8 lens
// sits in LCP35's Ø49.3 bore, an Ø25.4 polarizer in RSP1's Ø22.9.
const BORE_MIN = 0.8;
const BORE_MAX = 1.05;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** A cage rod is typed `mount` in the catalogue but holds no optic. */
const isRod = (c: Component | undefined) =>
  num(c?.attrs.rodEndMaxX_mm) !== undefined || Boolean(c?.asset?.startsWith("Rod/"));

/** The size a mount has to take, mm: a round optic's Ø, a square one's side. */
export function opticSize(main: Component | undefined): number | undefined {
  const a = main?.attrs ?? {};
  const round = num(a.diameter_mm) ?? num(a.outerDiameter_mm) ?? num(a.barrelDiameter_mm)
    ?? num(a.size_mm);
  if (round) return round;
  const y = num(a.sizeY_mm) ?? num(a.width_mm), z = num(a.sizeZ_mm) ?? num(a.height_mm);
  return y && z ? Math.max(y, z) : undefined;
}

/** Whether `mount` can hold `main`: by bore, or "unknown" when either size is missing. */
export function mountFit(main: Component | undefined, mount: Component | undefined):
  "fits" | "no" | "unknown" {
  if (!mount || isRod(mount) || MOUNTLESS_TYPES.has(main?.type ?? "")) return "no";
  const size = opticSize(main);
  const bore = num(mount.attrs.beamApertureRadius_mm);
  if (!size || !bore) return "unknown";
  const ratio = (2 * bore) / size;
  return ratio >= BORE_MIN && ratio <= BORE_MAX ? "fits" : "no";
}

/**
 * Each support slot's choices for `mainAsset`. `mount` holds only the mounts
 * that fit it (closest bore first) — none for a camera, laser or SLM — and
 * `allMounts` every optic mount, for "Show all mounts".
 */
export function supportOptions(library: string[], previews: Record<string, Component> = {},
  mainAsset?: string) {
  const sizeOf = (asset: string) => Number(/(?:PH|TR)(\d+)/i.exec(asset)?.[1] ?? Infinity);
  const main = mainAsset ? previews[mainAsset] : undefined;
  const out = { mount: [], holder: [], post: [] } as Record<SupportType, string[]>;
  const allMounts: string[] = [];
  for (const asset of library) {
    const c = previews[asset];
    if (!isSupport(c?.type)) continue;
    if (c.type !== "mount") { out[c.type as SupportType].push(asset); continue; }
    if (isRod(c)) continue;
    allMounts.push(asset);
    if (mountFit(main, c) === "fits") out.mount.push(asset);
  }
  const size = opticSize(main) ?? 0;
  const misfit = (asset: string) =>
    Math.abs(2 * (num(previews[asset]?.attrs.beamApertureRadius_mm) ?? 0) - size);
  out.holder.sort((a, b) => sizeOf(a) - sizeOf(b));
  out.post.sort((a, b) => sizeOf(a) - sizeOf(b));
  out.mount.sort((a, b) => misfit(a) - misfit(b));
  allMounts.sort((a, b) => partModel(a).localeCompare(partModel(b)));
  return { ...out, allMounts, mountless: MOUNTLESS_TYPES.has(main?.type ?? "") };
}
export type SupportChoices = ReturnType<typeof supportOptions>;

const DEFAULT_RECIPE = "lens";

/**
 * The builder's slots for `mainAsset`: its verified demo layout when it has one,
 * otherwise the lens recipe's supports under it. A support type the layout
 * lacks (a camera has no mount) is still offered, starting excluded.
 */
export function buildOption(mainAsset: string, catalog: AssemblyCatalog,
  previews: Record<string, Component>, options: SupportChoices) {
  const own = catalog.recipes.find((r) => r.mainAsset === mainAsset);
  const fallback = catalog.recipes.find((r) => r.key === DEFAULT_RECIPE) ?? catalog.recipes[0];
  const recipe = own ?? fallback;
  const slot = (m: AssemblyCatalog["recipes"][number]["members"][number], asset: string): Component => ({
    ...(previews[asset] ?? {}), name: m.id, asset, type: m.id === MAIN_SLOT ? previews[asset]?.type ?? "" : m.type,
    x: m.x, y: m.y, z: m.z, rotX: m.rotX, rotY: m.rotY, rotZ: m.rotZ,
    attrs: { ...(previews[asset]?.attrs ?? {}) },
  });
  // Borrowed supports keep the lens recipe's poses, but its mount only if it
  // fits; otherwise the best-fitting one, or none (a camera takes no mount).
  const members = (recipe?.members ?? []).flatMap((m) => {
    if (own || m.type !== "mount" || options.mount.includes(m.asset)) return [m];
    return options.mount.length ? [{ ...m, asset: options.mount[0] }] : [];
  });
  const preview = members.map((m) => slot(m, m.id === MAIN_SLOT ? mainAsset : m.asset));
  const included = preview.map((c) => c.name);
  for (const type of SUPPORT_TYPES) {
    if (preview.some((c) => c.type === type) || (type === "mount" && options.mountless)) continue;
    const choices = type === "mount" ? options.mount.length ? options.mount : options.allMounts
      : options[type];
    if (!choices.length) continue;
    const template = fallback?.members.find((m) => m.type === type);
    const base = template ?? { id: type, type, asset: choices[0], x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 };
    preview.push(slot({ ...base, id: type }, choices.includes(base.asset) ? base.asset : choices[0]));
  }
  if (!preview.some((c) => c.name === MAIN_SLOT)) {
    preview.unshift(slot({ id: MAIN_SLOT, type: "", asset: mainAsset, x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 }, mainAsset));
    included.unshift(MAIN_SLOT);
  }
  const option: AssemblyPart = {
    key: mainAsset, label: partModel(mainAsset), anchor: MAIN_SLOT,
    memberCount: preview.length, preview,
  };
  return { option, included, verified: Boolean(own) };
}

/** Keep the slot's identity and pose while taking metadata from the chosen model. */
export function assemblyMemberPreview(slot: Component, pose: FreeAssemblyMemberPose,
  models?: Record<string, Component>): Component {
  const asset = pose.asset ?? slot.asset;
  const variant = pose.asset && pose.asset !== slot.asset ? models?.[pose.asset] : undefined;
  return { ...(variant ?? slot), ...pose, asset, type: slot.type };
}

/** Whether a draft is still the starting layout exactly (same slots, models and poses). */
export function matchesAssemblyPreset(part: AssemblyPart, draft: FreeAssemblyDraft): boolean {
  if (part.key !== draft.key || draft.members.length !== part.preview.length) return false;
  const members = new Map(draft.members.map((member) => [member.name, member]));
  return part.preview.every((expected) => {
    const actual = members.get(expected.name);
    return actual && (actual.asset ?? expected.asset) === expected.asset
      && (["x", "y", "z"] as const).every((axis) =>
        Math.abs(actual[axis] - expected[axis]) <= 0.01)
      && (["rotX", "rotY", "rotZ"] as const).every((axis) =>
        Math.abs((actual[axis] - expected[axis] + 540) % 360 - 180) <= 0.01);
  });
}

/** If `group` was placed by the builder, the draft that reopens it; otherwise null. */
export function editableAssembly(group: ComponentGroup | null, components: Component[], boardZ: number) {
  if (!group) return null;
  const members = components.filter((part) => group.members.includes(part.name));
  if (members.length !== group.members.length) return null;
  if (members.some((part) => part.attrs.assemblyKey !== ASSEMBLY_KEY
    || typeof part.attrs.assemblySource !== "string")) return null;
  const main = members.find((part) => part.attrs.assemblySource === MAIN_SLOT);
  if (!main?.asset) return null;
  const draft: FreeAssemblyDraft = { key: main.asset, members: members.map((part) => ({
    name: String(part.attrs.assemblySource),
    asset: part.asset ?? undefined,
    x: part.name === main.name ? 0 : part.x - main.x,
    y: part.name === main.name ? 0 : part.y - main.y,
    z: part.z - boardZ,
    rotX: part.rotX, rotY: part.rotY, rotZ: part.rotZ,
  })) };
  return { groupId: group.id, mainAsset: main.asset, draft };
}

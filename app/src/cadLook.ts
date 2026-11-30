/**
 * The look of an imported CAD part — colours, transparency, metal/matte —
 * previewed in the browser without converting again.
 *
 * The admin CAD import converts a part only for its *shape* (orientation,
 * origin) and draws the look on top of that preview here; the server converts
 * once more with the whole recipe when the part is added. So these functions
 * mirror what opticaltwin/cad_importer.py does with the same recipe keys, and
 * `shapeRecipe` mirrors `cad_recipes.shape_recipe` — keep them in step.
 */
import type { CadRecipe } from "./api";
import type { Component } from "./types";

export type Rgb = [number, number, number];

const LOOK_KEYS = ["metalness", "roughness", "opacity", "mesh_colors", "mesh_opacity"];

/** The recipe without what only changes the look (mirror of shape_recipe). */
export function shapeRecipe(recipe: CadRecipe): CadRecipe {
  const shape: CadRecipe = { ...recipe };
  for (const key of LOOK_KEYS) delete shape[key];
  if (shape.ignore_step_colors) {
    delete shape.ignore_step_colors;
    delete shape.color;
  }
  return shape;
}

/** Group defaults under the part's own recipe, as the catalogue sync merges them. */
export function effectiveRecipe(group: CadRecipe, own: CadRecipe): CadRecipe {
  return { ...group, ...own };
}

/** True when the part is painted one colour, ignoring the STEP's own colours. */
export function isOneColour(recipe: CadRecipe): boolean {
  return Boolean(recipe.ignore_step_colors && recipe.color);
}

/**
 * The preview with the look drawn on. `highlight` fades every other sub-part,
 * so the one being edited can be found.
 */
export function applyLook(
  preview: Component,
  recipe: CadRecipe,
  highlight: string | null = null,
): Component {
  const oneColour = isOneColour(recipe) ? recipe.color! : null;
  const meshes = preview.meshes?.map((mesh) => {
    const name = mesh.name ?? "";
    let opacity = recipe.mesh_opacity?.[name] ?? recipe.opacity ?? mesh.opacity;
    if (highlight && name !== highlight) opacity = Math.min(opacity, 0.12);
    return {
      ...mesh,
      color: oneColour ?? recipe.mesh_colors?.[name] ?? mesh.color,
      opacity,
      metalness: recipe.metalness ?? mesh.metalness,
      roughness: recipe.roughness ?? mesh.roughness,
    };
  });
  return { ...preview, meshes };
}

export type LookPreset = {
  id: string;
  /** i18n key */
  label: string;
  swatch: string;
  apply: (recipe: CadRecipe) => CadRecipe;
};

/** Everything the look panel sets, removed: the STEP's own colours again. */
export function withoutLook(recipe: CadRecipe): CadRecipe {
  const next = { ...recipe };
  for (const key of LOOK_KEYS) delete next[key];
  if (next.ignore_step_colors) {
    delete next.ignore_step_colors;
    delete next.color;
  }
  return next;
}

const oneColour = (
  color: Rgb, metalness: number, roughness: number, opacity?: number,
) => (recipe: CadRecipe): CadRecipe => {
  const next: CadRecipe = {
    ...withoutLook(recipe), color, ignore_step_colors: true, metalness, roughness,
  };
  if (opacity !== undefined) next.opacity = opacity;
  return next;
};

// 0.051269 is the black the cage plates and post holders read out of their
// own STEP files, so an anodized part matches the ones beside it on the bench.
export const LOOK_PRESETS: LookPreset[] = [
  { id: "step", label: "look_step", swatch: "linear-gradient(135deg,#c33,#3a3,#36c)", apply: withoutLook },
  { id: "matte", label: "look_matte_black", swatch: "#0b0b0b", apply: oneColour([0.03, 0.03, 0.03], 0, 1) },
  { id: "anodized", label: "look_anodized", swatch: "#3b3b3e", apply: oneColour([0.051269, 0.051269, 0.051269], 0.2, 0.45) },
  { id: "aluminium", label: "look_aluminium", swatch: "#b8bcc6", apply: oneColour([0.72, 0.74, 0.78], 1, 0.35) },
  { id: "glass", label: "look_glass", swatch: "rgba(160,210,240,.45)", apply: oneColour([0.75, 0.88, 0.95], 0, 0.03, 0.3) },
];

export function rgbToHex([r, g, b]: Rgb): string {
  const part = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

export function hexToRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  // Three decimals: enough for a colour, and the recipe file stays readable.
  const channel = (shift: number) => Math.round(((value >> shift) & 255) / 255 * 1000) / 1000;
  return [channel(16), channel(8), channel(0)];
}

/** Set (or with `undefined`, remove) one entry of a per-mesh map. */
export function withMeshValue<K extends "mesh_colors" | "mesh_opacity">(
  recipe: CadRecipe,
  key: K,
  mesh: string,
  value: NonNullable<CadRecipe[K]>[string] | undefined,
): CadRecipe {
  const map = { ...(recipe[key] ?? {}) } as Record<string, unknown>;
  if (value === undefined) delete map[mesh];
  else map[mesh] = value;
  const next = { ...recipe };
  if (Object.keys(map).length) next[key] = map as CadRecipe[K];
  else delete next[key];
  return next;
}

/** Set (or with `undefined`, remove) one top-level recipe value. */
export function withValue<K extends keyof CadRecipe>(
  recipe: CadRecipe, key: K, value: CadRecipe[K] | undefined,
): CadRecipe {
  const next = { ...recipe };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

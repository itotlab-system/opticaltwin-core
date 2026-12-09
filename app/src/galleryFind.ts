// Finding a project once the gallery is too long to scan.
//
// Pins, recents and the sort order are this browser's own, kept in
// localStorage like the editor name: they record what *I* reach for, and lab
// members use their own laptops. Writing them to project.json would make one
// person's pin everyone's. Keyed by project name, so a rename carries them
// over (renameInLists) and a deleted name is simply never shown.
import type { ProjectSummary } from "./types";

export type GallerySort = "edited" | "name" | "parts";

const PINS_KEY = "ot.galleryPins";
const RECENT_KEY = "ot.galleryRecent";
const SORT_KEY = "ot.gallerySort";
/** A row, not a second gallery: past four it stops being "the ones I'm on". */
export const RECENT_MAX = 4;

function readList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((s) => typeof s === "string") : [];
  } catch {
    return [];
  }
}
const writeList = (key: string, list: string[]) =>
  localStorage.setItem(key, JSON.stringify(list));

export const readPins = () => readList(PINS_KEY);
export const writePins = (pins: string[]) => writeList(PINS_KEY, pins);
export const readRecent = () => readList(RECENT_KEY);

export function noteOpened(name: string) {
  writeList(RECENT_KEY, [name, ...readRecent().filter((n) => n !== name)].slice(0, RECENT_MAX));
}

export function renameInLists(from: string, to: string) {
  for (const key of [PINS_KEY, RECENT_KEY]) {
    writeList(key, readList(key).map((n) => (n === from ? to : n)));
  }
}

export function readSort(): GallerySort {
  const v = localStorage.getItem(SORT_KEY);
  return v === "name" || v === "parts" ? v : "edited";
}
export const writeSort = (s: GallerySort) => localStorage.setItem(SORT_KEY, s);

/** Case-insensitive, every word must hit the name, folder or last editor. */
export function matchesQuery(p: ProjectSummary, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [p.name, p.folder ?? "", p.lastEditor ?? ""].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

// An app edit when there is one; the layer mtime otherwise, so a bench
// nobody has touched in the app still has a place in the order.
const editedAt = (p: ProjectSummary) => p.lastEditedAt || p.modified || 0;

/** Pinned first, then by the chosen order; name breaks every tie. */
export function sortProjects(
  list: ProjectSummary[], sort: GallerySort, pins: Set<string>, lang: string,
): ProjectSummary[] {
  const byName = (a: ProjectSummary, b: ProjectSummary) =>
    a.name.localeCompare(b.name, lang === "ja" ? "ja" : "en");
  return [...list].sort((a, b) => {
    const pin = Number(pins.has(b.name)) - Number(pins.has(a.name));
    if (pin) return pin;
    if (sort === "edited") return editedAt(b) - editedAt(a) || byName(a, b);
    if (sort === "parts") return b.components - a.components || byName(a, b);
    return byName(a, b);
  });
}

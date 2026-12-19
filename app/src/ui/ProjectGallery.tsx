import { useEffect, useMemo, useRef, useState } from "react";
import type { LaserOption, NewProjectStart, ProjectSummary, Template } from "../types";
import { useSettings } from "../settings";
import { api } from "../api";
import { cachedBenchThumb, pruneBenchThumbs, useBenchThumbnails } from "./benchThumbs";
import { boardLabel, editedLabel } from "./relativeTime";
import CardMenu from "./CardMenu";
import FolderPicker from "./FolderPicker";
import VersionLabel from "./VersionLabel";
import {
  type GallerySort, matchesQuery, noteOpened, readPins, readRecent, readSort,
  sortProjects, writePins, writeSort,
} from "../galleryFind";

// The gallery is a sidebar of views and one pane. The pane shows
// one view at a time, so the page does not grow with the project count; Home
// (pins + recently opened) is the same size at 10 projects and at 100.
const VIEW_KEY = "ot.galleryView";
const HOME = "home";
const ALL = "all";
const ARCHIVE = "archive";
/** Prefix of a folder's view key: "folder:2027年度". */
const FOLDER = "folder:";

const FROM_LASER = "from_laser";

// A dot of the beam's own colour: people pick "the green one", not "NPL52B".
const COLOR_DOT: Record<string, string> = {
  violet: "🟣", blue: "🔵", green: "🟢", yellow: "🟡", orange: "🟠", red: "🔴",
  infrared: "⚫",
};

/** The server answers 409 when a project of that name already exists. */
function isConflict(error: unknown) {
  return error instanceof Error && error.message.includes("409");
}

export default function ProjectGallery({
  projects, templates, lasers = [], defaultBeamHeight = 100,
  onOpen, onCreate, onDelete, onDuplicate, onRename, onFile,
}: {
  projects: ProjectSummary[];
  templates: Template[];
  /** Catalogue lasers a "Design from a laser" project can start from. */
  lasers?: LaserOption[];
  defaultBeamHeight?: number;
  onOpen: (name: string) => void;
  /** `folder` files the new project on creation; "" leaves it unfiled. */
  onCreate: (
    name: string, template: string, folder: string, start?: NewProjectStart,
  ) => Promise<void>;
  onDelete: (name: string) => Promise<void>;
  onDuplicate: (name: string) => Promise<void>;
  onRename: (name: string, newName: string) => Promise<void>;
  /** File a project: move it between folders, archive it, restore it. */
  onFile: (name: string, meta: { folder?: string; archived?: boolean }) => Promise<void>;
}) {
  const { t, lang } = useSettings();
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState("");
  // A new design starts from a laser when the server offers that: it is the
  // beam-first way in, and the board is never empty when the user arrives.
  const preferred = (list: Template[]) =>
    (list.find((tp) => tp.key === FROM_LASER) ?? list[0])?.key ?? "blank";
  const [template, setTemplate] = useState(() => preferred(templates));
  const [templateTouched, setTemplateTouched] = useState(false);
  useEffect(() => {
    if (!templateTouched) setTemplate(preferred(templates));
  }, [templates, templateTouched]);
  const [laser, setLaser] = useState("");
  // A template the UI has no words for shows the server's label -- not its
  // raw i18n key ("tpl_4f_default"), which is what t() returns when missing.
  const templateLabel = (tp: Template) => {
    const key = `tpl_${tp.key}`;
    const label = t(key);
    return label === key ? tp.label : label;
  };
  // "🟢 Green · 520 nm (NPL52B)"; the model number stays, last, for whoever
  // has to order one. No wavelength in the catalogue = no colour claimed.
  const laserLabel = (l: LaserOption) => l.color
    ? `${COLOR_DOT[l.color] ?? ""} ${t(`color_${l.color}`)} · ${l.wavelength_nm} nm (${l.model})`
    : `${l.model} (${t("wavelength_unknown")})`;
  const [beamHeight, setBeamHeight] = useState(String(defaultBeamHeight));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // Name of the project currently being copied — its card shows "Duplicating…"
  // and both card buttons are disabled until the copy lands.
  const [copying, setCopying] = useState<string | null>(null);
  // The card being renamed in place, and the text typed into it so far.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  // The card whose "move to folder" dialog is open, if any.
  const [filing, setFiling] = useState<ProjectSummary | null>(null);
  // Which view the main pane shows (VIEW_KEY): the gallery unmounts whenever a
  // project is opened, so without this every trip back would lose your place.
  const [view, setView] = useState<string>(
    () => localStorage.getItem(VIEW_KEY) ?? (readPins().length || readRecent().length ? HOME : ALL),
  );
  // Finding (galleryFind.ts). The query is not kept: coming back to a gallery
  // still filtered from last time looks like projects went missing. The sort
  // is a preference, so it is.
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<GallerySort>(readSort);
  const [pins, setPins] = useState(() => new Set(readPins()));
  const [recentNames] = useState(readRecent);
  const searchRef = useRef<HTMLInputElement>(null);
  const searching = query.trim() !== "";
  useEffect(() => { writeSort(sort); }, [sort]);

  // "/" jumps to the search box, as in Figma, GitHub and Gmail — unless the
  // key is meant for a field the user is already typing in.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function open(project: string) {
    noteOpened(project);
    onOpen(project);
  }

  function togglePin(project: string) {
    const next = new Set(pins);
    if (!next.delete(project)) next.add(project);
    writePins([...next]);
    setPins(next);
  }

  // A picture of each bench, drawn once per project revision by a single
  // offscreen canvas. Every card is "visible" — a gallery is a short list, and
  // sorting the queue by scroll position would cost more than it saves.
  const names = useMemo(() => projects.map((p) => p.name), [projects]);
  // A bench with a saved picture is shown from that file and never drawn here:
  // only the ones without one fall back to rendering the bench in the browser.
  const toDraw = useMemo(() => projects.filter((p) => !p.thumbnail), [projects]);
  const { forge } = useBenchThumbnails(toDraw, names);

  // Deleted and renamed projects leave their picture behind in localStorage.
  useEffect(() => { pruneBenchThumbs(names); }, [names]);

  // Every folder label in use, with how many live projects it holds. Archived
  // projects keep their folder listed, or a folder emptied by archiving would
  // take its own sidebar entry away while you are standing in it.
  const folders = useMemo(() => {
    const count = new Map<string, number>();
    for (const p of projects) {
      if (p.folder) count.set(p.folder, (count.get(p.folder) ?? 0) + (p.archived ? 0 : 1));
    }
    return [...count.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], lang === "ja" ? "ja" : "en"))
      .map(([name, n]) => ({ name, n }));
  }, [projects, lang]);
  const folderNames = useMemo(() => folders.map((f) => f.name), [folders]);
  const liveCount = projects.filter((p) => !p.archived).length;
  const archivedCount = projects.length - liveCount;

  const ordered = useMemo(
    () => sortProjects(projects, sort, pins, lang), [projects, sort, pins, lang],
  );
  const pinned = useMemo(() => ordered.filter((p) => pins.has(p.name) && !p.archived), [ordered, pins]);
  // The benches this browser opened last — most visits reopen the same one or
  // two. Pinned ones are already above, so they are not listed twice.
  const recent = useMemo(() => {
    const byName = new Map(projects.map((p) => [p.name, p]));
    return recentNames
      .map((n) => byName.get(n))
      .filter((p): p is ProjectSummary => !!p && !p.archived && !pins.has(p.name));
  }, [projects, recentNames, pins]);

  // The view actually shown. A folder that no longer exists, an emptied
  // archive or a Home with nothing on it falls back to All rather than leave
  // the user on a blank page with no way to tell why.
  const folderOf = (v: string) => (v.startsWith(FOLDER) ? v.slice(FOLDER.length) : "");
  const shown =
    view === HOME && (pinned.length || recent.length) ? HOME
    : view === ARCHIVE && archivedCount ? ARCHIVE
    : folderOf(view) && folderNames.includes(folderOf(view)) ? view
    : ALL;
  const currentFolder = folderOf(shown);
  useEffect(() => { localStorage.setItem(VIEW_KEY, view); }, [view]);

  // A search looks through every folder and the archive: the person typing a
  // name does not know, or care, where it was filed.
  const results = useMemo(
    () => (searching ? ordered.filter((p) => matchesQuery(p, query)) : []),
    [ordered, searching, query],
  );
  const grid = searching ? results
    : shown === ARCHIVE ? ordered.filter((p) => p.archived)
    : currentFolder ? ordered.filter((p) => !p.archived && p.folder === currentFolder)
    : ordered.filter((p) => !p.archived);
  // Inside a folder its name is the page title; everywhere else a mixed grid
  // has to say where each card lives.
  const showFolderOnCard = !currentFolder && folders.length > 0;

  const viewTitle = searching ? t("gallery_results", { n: results.length })
    : shown === HOME ? t("gallery_home")
    : shown === ARCHIVE ? t("gallery_archive")
    : currentFolder || t("folder_all");

  async function duplicate(project: string) {
    setCopying(project); setErr("");
    try {
      await onDuplicate(project);
    } catch {
      setErr(t("err_duplicate"));
    } finally {
      setCopying(null);
    }
  }

  async function file(project: string, meta: { folder?: string; archived?: boolean }) {
    setErr("");
    try {
      await onFile(project, meta);
    } catch {
      setErr(t("err_file"));
    }
  }

  function startRename(p: ProjectSummary) {
    setErr("");
    setRenaming(p.name);
    setDraft(p.title);
  }

  // Only the title changes; the folder name every list and setting keys on
  // stays, so pins and recents need no carrying over.
  async function commitRename(p: ProjectSummary) {
    const next = draft.trim();
    setRenaming(null);
    if (!next || next === p.title) return;
    try {
      await onRename(p.name, next);
    } catch (e) {
      setErr(isConflict(e) ? t("err_exists") : t("err_rename"));
    }
  }

  function closeNewForm() {
    setShowNew(false); setName(""); setErr("");
  }

  async function submit() {
    if (!name.trim()) { setErr(t("err_name")); return; }
    setBusy(true); setErr("");
    try {
      // A project created while a folder is open belongs in that folder —
      // that is what "I am working in 2027年度" means. Filing it afterwards
      // from the card menu would be busywork every single time.
      const start: NewProjectStart = template === FROM_LASER
        ? { laser: laser || lasers[0]?.asset, beamHeight: Number(beamHeight) }
        : {};
      await onCreate(name.trim(), template, currentFolder, start);
      setShowNew(false); setName("");
    } catch (e) {
      setErr(isConflict(e) ? t("err_exists") : t("err_create"));
    } finally {
      setBusy(false);
    }
  }

  function card(p: ProjectSummary) {
    const isPinned = pins.has(p.name);
    return (
      // A div rather than a <button>: the card holds its own controls, and
      // a button inside a button is invalid. It carries the button role and
      // keys by hand so it is still reachable without a mouse.
      <div
        key={p.name} className={p.archived ? "card archived" : "card"}
        role="button" tabIndex={0}
        aria-label={p.title}
        onClick={() => renaming !== p.name && open(p.name)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;   // a control inside it
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();                          // Space scrolls
          if (renaming !== p.name) open(p.name);
        }}
      >
        <div className="card-thumb">
          {p.error ? (
            <span className="card-thumb-wait card-thumb-error" title={p.error}
              data-testid="card-error">
              {t("bench_unreadable")}
            </span>
          ) : p.thumbnail ? (
            <img
              src={api.thumbnailUrl(p.name, p.thumbnail.v)}
              alt="" draggable={false} data-testid="card-thumbnail"
            />
          ) : cachedBenchThumb(p) ? (
            <img src={cachedBenchThumb(p)} alt="" draggable={false} />
          ) : (
            <span className="card-thumb-wait muted">
              {p.components === 0 ? t("empty_bench") : t("thumb_drawing")}
            </span>
          )}
        </div>
        <div className="card-top">
          {renaming === p.name ? (
            <input
              autoFocus className="card-rename" value={draft}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => void commitRename(p)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void commitRename(p);
                if (e.key === "Escape") setRenaming(null);
              }}
            />
          ) : (
            <span
              className="card-name"
              onDoubleClick={(e) => { e.stopPropagation(); startRename(p); }}
              title={p.title !== p.name ? p.name : undefined}
            >{p.title}</span>
          )}
          <button
            className={isPinned ? "card-pin on" : "card-pin"} data-testid="card-pin"
            aria-pressed={isPinned}
            aria-label={t(isPinned ? "card_unpin" : "card_pin", { name: p.title })}
            title={t(isPinned ? "card_unpin" : "card_pin", { name: p.title })}
            onClick={(e) => { e.stopPropagation(); togglePin(p.name); }}
          >{isPinned ? "★" : "☆"}</button>
          <CardMenu
            label={t("card_actions", { name: p.title })}
            disabled={copying === p.name || renaming === p.name}
            actions={[
              {
                key: "rename",
                label: t("menu_rename"),
                onSelect: () => startRename(p),
              },
              {
                key: "duplicate",
                label: t("menu_duplicate"),
                onSelect: () => void duplicate(p.name),
              },
              {
                key: "folder",
                label: t("menu_move_folder"),
                onSelect: () => setFiling(p),
              },
              {
                key: "archive",
                label: p.archived ? t("menu_unarchive") : t("menu_archive"),
                onSelect: () => void file(p.name, { archived: !p.archived }),
              },
              {
                key: "delete",
                label: t("menu_delete"),
                danger: true,
                // deleteProject confirms before it removes anything, so the
                // thumbnail is not dropped here — pruneBenchThumbs clears it
                // once the project is actually gone from the list.
                onSelect: () => void onDelete(p.name),
              },
            ]}
          />
        </div>
        {/* What a card can say that the picture cannot: when this bench was
            last touched, and which board it is. The part count is gone —
            "47 parts" is mostly posts and holders, and said nothing about
            the setup that the render doesn't say better. */}
        {/* On its own line, so a long folder name never squeezes out the editor. */}
        {showFolderOnCard && p.folder && <div className="card-folder">{p.folder}</div>}
        <div className="card-foot">
          {copying === p.name ? (
            t("duplicating")
          ) : (
            <>
              <span className="card-edited">
                {p.lastEditor && (
                  <>
                    <span className="card-editor" title={p.lastEditor}>
                      {p.lastEditor}
                    </span>
                    {" · "}
                  </>
                )}
                {editedLabel(p.lastEditedAt, t, lang)}
              </span>
              <span className="card-board">
                {boardLabel(p.boardSizeX, p.boardSizeY)}
              </span>
            </>
          )}
        </div>
      </div>
    );
  }

  // One entry of the sidebar. aria-current marks the view on screen.
  const navItem = (key: string, label: string, n?: number, testId?: string) => (
    <button
      key={key} className={!searching && shown === key ? "side-item on" : "side-item"}
      aria-current={!searching && shown === key ? "page" : undefined}
      data-testid={testId}
      onClick={() => { setView(key); setQuery(""); }}
    >
      <span className="side-label">{label}</span>
      {n !== undefined && <span className="side-n">{n}</span>}
    </button>
  );

  const cards = (list: ProjectSummary[]) => <div className="cards">{list.map(card)}</div>;

  return (
    <div className="gallery">
      <nav className="gallery-side" aria-label={t("gallery_nav")}>
        {/* One fixed place to start a bench, however long the list grows —
            not a tile after the last card, which drifts out of sight. */}
        <button
          className="primary side-new" data-testid="new-project"
          disabled={busy} onClick={() => setShowNew(true)}
        >＋ {t("new_project_tile")}</button>
        {navItem(HOME, t("gallery_home"), undefined, "nav-home")}
        {navItem(ALL, t("folder_all"), liveCount, "nav-all")}
        {folders.length > 0 && <div className="side-head">{t("folder_tabs")}</div>}
        {folders.map((f) => navItem(FOLDER + f.name, f.name, f.n))}
        {archivedCount > 0 && (
          <>
            <div className="side-gap" />
            {navItem(ARCHIVE, t("gallery_archive"), archivedCount, "nav-archive")}
          </>
        )}
        <div className="side-foot"><VersionLabel /></div>
      </nav>

      <main className="gallery-main">
        <div className="gallery-find">
          <input
            ref={searchRef} type="search" className="gallery-search"
            data-testid="gallery-search"
            placeholder={t("gallery_search")} aria-label={t("gallery_search")}
            value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); }
            }}
          />
          <label className="find-sort">
            {t("gallery_sort")}
            <select
              value={sort} data-testid="gallery-sort"
              onChange={(e) => setSort(e.target.value as GallerySort)}
            >
              <option value="edited">{t("sort_edited")}</option>
              <option value="name">{t("sort_name")}</option>
              <option value="parts">{t("sort_parts")}</option>
            </select>
          </label>
        </div>

        <h1 className="view-title" data-testid="view-title">{viewTitle}</h1>
        {err && !showNew && <div className="err">{err}</div>}

        {!searching && shown === HOME ? (
          <>
            {pinned.length > 0 && (
              <section className="view-section" data-testid="gallery-pinned">
                <h2 className="folder-head">{t("gallery_pinned")}</h2>
                {cards(pinned)}
              </section>
            )}
            {recent.length > 0 && (
              <section className="view-section" data-testid="gallery-recent">
                <h2 className="folder-head">{t("gallery_recent")}</h2>
                {cards(recent)}
              </section>
            )}
            <button className="link-btn" onClick={() => setView(ALL)}>
              {t("gallery_see_all", { n: liveCount })} →
            </button>
          </>
        ) : grid.length ? (
          cards(grid)
        ) : (
          <div className="muted empty-view" data-testid={searching ? "gallery-no-match" : undefined}>
            {searching ? t("gallery_no_match", { q: query.trim() })
              : projects.length === 0 ? t("no_projects") : t("folder_empty")}
          </div>
        )}
      </main>

      {showNew && (
        // The backdrop closes on click; the panel stops clicks reaching it.
        <div className="modal-back" onClick={() => !busy && closeNewForm()}>
          <div
            className="newform" role="dialog" aria-modal="true"
            aria-label={t("new_project_tile")} onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === "Escape" && !busy && closeNewForm()}
          >
            <h2>{t("new_project_tile")}</h2>
            {currentFolder && (
              <div className="muted">{t("new_in_folder", { folder: currentFolder })}</div>
            )}
            <input
              autoFocus placeholder={t("name_placeholder")}
              value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
            <select
              value={template} data-testid="new-template"
              onChange={(e) => { setTemplate(e.target.value); setTemplateTouched(true); }}
            >
              {templates.map((tp) => (
                <option key={tp.key} value={tp.key}>{templateLabel(tp)}</option>
              ))}
            </select>
            {template === FROM_LASER && (
              <>
                <select
                  value={laser || lasers[0]?.asset || ""} data-testid="new-laser"
                  aria-label={t("new_laser")} title={t("new_laser")}
                  onChange={(e) => setLaser(e.target.value)}
                >
                  {lasers.map((l) => (
                    <option key={l.asset} value={l.asset}>{laserLabel(l)}</option>
                  ))}
                </select>
                <label className="beam-height">
                  {t("beam_height")}
                  <input
                    type="number" min={10} max={300} step={1}
                    value={beamHeight} data-testid="new-beam-height"
                    onChange={(e) => setBeamHeight(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && submit()}
                  />
                  mm
                </label>
              </>
            )}
            {err && <span className="err">{err}</span>}
            <div className="newform-actions">
              <button data-testid="new-cancel" disabled={busy} onClick={closeNewForm}>
                {t("cancel")}
              </button>
              {/* Not before the templates arrive: until then the choice is a
                  placeholder "blank", and a quick click would silently make an
                  empty board instead of the laser start. */}
              <button className="primary" disabled={busy || templates.length === 0} onClick={submit}>
                {busy ? t("creating") : t("create")}
              </button>
            </div>
          </div>
        </div>
      )}

      {filing && (
        <FolderPicker
          project={filing.name}
          current={filing.folder ?? ""}
          folders={folderNames}
          onClose={() => setFiling(null)}
          onPick={(folder) => {
            const target = filing.name;
            setFiling(null);
            // Land on the folder the project just went into, so the card is
            // still on screen afterwards rather than filed out of view.
            if (folder && currentFolder && folder !== currentFolder) setView(FOLDER + folder);
            void file(target, { folder });
          }}
        />
      )}
      {forge}
    </div>
  );
}

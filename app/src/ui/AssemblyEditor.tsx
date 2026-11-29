import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { api } from "../api";
import {
  assemblyMemberPreview, matchesAssemblyPreset, type SupportChoices, type SupportType,
} from "../assemblies";
import { useSettings } from "../settings";
import Component3D from "../scene/Component3D";
import type { AssemblyPart, Component, FreeAssemblyDraft, FreeAssemblyMemberPose } from "../types";
import { partModel } from "./partLabels";

type View = "front" | "side" | "top";
type Axis = "x" | "y" | "z";
type AssemblySnapshot = {
  poses: FreeAssemblyMemberPose[];
  includedNames: string[];
  selectedName: string;
};

function copySnapshot(snapshot: AssemblySnapshot): AssemblySnapshot {
  return { poses: snapshot.poses.map((pose) => ({ ...pose })),
    includedNames: [...snapshot.includedNames],
    selectedName: snapshot.selectedName };
}

const VIEWS = [
  { key: "front", label: "assembly_view_front", axes: ["y", "z"] },
  { key: "side", label: "assembly_view_side", axes: ["x", "z"] },
  { key: "top", label: "assembly_view_top", axes: ["x", "y"] },
] as const satisfies readonly { key: View; label: string; axes: readonly [Axis, Axis] }[];

const AXIS_LABEL: Record<Axis, string> = { x: "X", y: "Y", z: "Z" };
const MAX_PREVIEW_ZOOM = 8;
const MIN_ZOOM_FACTOR = 0.5;
const MAX_ZOOM_FACTOR = 4;
const ZOOM_STEP = 1.5;

function validPosition(axis: Axis, value: number) {
  return axis === "z" ? value >= 0 && value <= 300 : Math.abs(value) <= 1000;
}

function ViewAxes({ axes: [horizontal, vertical] }: { axes: readonly [Axis, Axis] }) {
  return <svg className="assembly-editor-view-diagram" viewBox="0 0 34 28" aria-hidden="true">
    <path d="M8 19V7m-3 3 3-3 3 3M8 19h15m-3-3 3 3-3 3" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <text x="13" y="10" fill="currentColor" fontSize="9">{AXIS_LABEL[vertical]}</text>
    <text x="26" y="23" fill="currentColor" fontSize="9">{AXIS_LABEL[horizontal]}</text>
  </svg>;
}

type PreviewResult = Component | "unavailable";

function useDetailedPreviews(assets: readonly string[]) {
  const requests = useRef(new Map<string, Promise<Component>>());
  const [results, setResults] = useState<Record<string, PreviewResult>>({});

  useEffect(() => {
    let active = true;
    for (const asset of assets) {
      if (results[asset]) continue;
      let request = requests.current.get(asset);
      if (!request) {
        request = api.libraryPreview(asset).then((response) => response.component);
        requests.current.set(asset, request);
      }
      const publish = (result: PreviewResult) => {
        if (active) setResults((previous) => ({ ...previous, [asset]: result }));
      };
      void request.then(publish, () => publish("unavailable"));
    }
    return () => { active = false; };
  }, [assets, results]);

  function retry() {
    const failed = assets.filter((asset) => results[asset] === "unavailable");
    for (const asset of failed) requests.current.delete(asset);
    setResults((previous) => Object.fromEntries(Object.entries(previous)
      .filter(([asset]) => !failed.includes(asset))));
  }

  return {
    results,
    loading: assets.some((asset) => !results[asset]),
    unavailable: assets.some((asset) => results[asset] === "unavailable"),
    retry,
  };
}

function ViewCamera({ view, frameKey, frameRevision, zoomFactor, panOffset, zoomRef, dragging }: {
  view: View;
  frameKey: string;
  frameRevision: number;
  zoomFactor: number;
  panOffset: [number, number];
  zoomRef: { current: number };
  dragging: { current: boolean };
}) {
  const { camera, scene, size, invalidate } = useThree();
  useEffect(() => {
    if (dragging.current) return;
    const root = scene.getObjectByName("assembly-preview");
    if (!root) return;
    root.updateWorldMatrix(true, true);
    const bounds = new THREE.Box3().setFromObject(root);
    if (bounds.isEmpty()) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const horizontal = view === "front" ? "y" : "x";
    const vertical = view === "top" ? "y" : "z";
    const width = Math.max(bounds.max[horizontal] - bounds.min[horizontal], 1);
    const height = Math.max(bounds.max[vertical] - bounds.min[vertical], 1);
    const orthographic = camera as THREE.OrthographicCamera;
    // Fit the whole assembly before applying the user's magnification.
    const fitZoom = Math.max(0.01, Math.min(MAX_PREVIEW_ZOOM,
      size.width * 0.72 / width, size.height * 0.72 / height));
    orthographic.zoom = fitZoom * zoomFactor;
    zoomRef.current = orthographic.zoom;
    center[horizontal] += panOffset[0];
    center[vertical] += panOffset[1];
    if (view === "front") {
      camera.position.set(center.x + 500, center.y, center.z);
      camera.up.set(0, 0, 1);
    } else if (view === "side") {
      camera.position.set(center.x, center.y - 500, center.z);
      camera.up.set(0, 0, 1);
    } else {
      camera.position.set(center.x, center.y, center.z + 500);
      camera.up.set(0, 1, 0);
    }
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, dragging, frameKey, frameRevision, invalidate, panOffset, scene, size.height, size.width, view, zoomFactor, zoomRef]);
  return null;
}

/**
 * Build one mounted part — optic, mount, holder, post — in orthographic front /
 * side / top views, then hand the draft back to be placed (or saved over the
 * group it was reopened from). Ported from the IDW exhibition demo.
 */
export default function AssemblyEditor({ option, supportModels, supportOptions, initialIncluded,
  verified, initialDraft, projectName, onConfirm, onClose }: {
  option: AssemblyPart;
  /** Catalogue metadata for every model a slot may switch to (libraryPreviews). */
  supportModels?: Record<string, Component>;
  /** The catalogue's mounts / holders / posts: each support slot's choices. */
  supportOptions: SupportChoices;
  /** Slots in the starting layout; the rest start excluded, ready to add. */
  initialIncluded?: string[];
  /** The starting layout is a verified one from the demo bench. */
  verified?: boolean;
  /** Reopening a placed assembly: its current layout. */
  initialDraft?: FreeAssemblyDraft;
  projectName: string;
  /** `models`: the members as drawn here, geometry included (the placement ghost). */
  onConfirm: (draft: FreeAssemblyDraft, models: Component[]) => void;
  onClose: () => void;
}) {
  const { t } = useSettings();
  const label = option.label;
  const title = t(initialDraft ? "assembly_title_reedit" : "assembly_title", { name: label });
  const dialog = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("front");
  // A new assembly starts as the whole verified recipe; parts can be removed.
  const defaultIncluded = initialIncluded ?? option.preview.map((part) => part.name);
  const [includedNames, setIncludedNames] = useState(() => new Set(
    initialDraft?.members.map((member) => member.name) ?? defaultIncluded,
  ));
  const [selectedName, setSelectedName] = useState(option.anchor);
  const [step, setStep] = useState(0.1);
  // Mounts are narrowed to those that fit the main part; this lifts that.
  const [showAllMounts, setShowAllMounts] = useState(false);
  const [coordinateEdits, setCoordinateEdits] = useState<Record<string, string>>({});
  const [frameRevision, setFrameRevision] = useState(0);
  const [zoomFactor, setZoomFactor] = useState(1);
  const [panOffset, setPanOffset] = useState<[number, number]>([0, 0]);
  const [panMode, setPanMode] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const previewZoom = useRef(MAX_PREVIEW_ZOOM);
  const dragging = useRef(false);
  const pan = useRef<{
    pointerId: number; startX: number; startY: number;
    offset: [number, number]; zoom: number;
  } | null>(null);
  const drag = useRef<{
    name: string; partner?: string; axes: readonly [Axis, Axis];
    startX: number; startY: number; zoom: number; recorded: boolean;
    pose: FreeAssemblyMemberPose; partnerPose?: FreeAssemblyMemberPose;
  } | null>(null);
  const [poses, setPoses] = useState<FreeAssemblyMemberPose[]>(() => option.preview.map((part) =>
    initialDraft?.members.find((member) => member.name === part.name) ?? {
      name: part.name, x: part.x, y: part.y, z: part.z,
      rotX: part.rotX, rotY: part.rotY, rotZ: part.rotZ,
    }));
  const history = useRef<{ past: AssemblySnapshot[]; future: AssemblySnapshot[] }>({ past: [], future: [] });
  const [, refreshHistory] = useState(0);
  const latest = useRef<AssemblySnapshot>({ poses, includedNames: [...includedNames], selectedName });
  latest.current = { poses, includedNames: [...includedNames], selectedName };
  const byName = useMemo(() => new Map(option.preview.map((part) => [part.name, part])), [option]);
  const mounts = option.preview.filter((part) => part.type === "mount");
  const holders = option.preview.filter((part) => part.type === "holder");
  const posts = option.preview.filter((part) => part.type === "post");
  const supportPairs = holders.map((holder, index) => ({
    holder,
    post: posts.find((part) => part.name === holder.attrs.pairedPost) ?? posts[index],
  }));
  const selected = poses.find((part) => part.name === selectedName) ?? poses[0];
  const activeView = VIEWS.find((item) => item.key === view)!;
  const visible = option.preview.filter((part) => includedNames.has(part.name)).map((part) =>
    assemblyMemberPreview(part, poses.find((pose) => pose.name === part.name)!, supportModels));
  // Every member names its model: the server references each one fresh.
  const draft = { key: option.key, members: poses.filter((pose) => includedNames.has(pose.name))
    .map((pose) => ({ ...pose, asset: pose.asset ?? byName.get(pose.name)?.asset ?? undefined })) };
  const matchesPreset = matchesAssemblyPreset({ ...option,
    preview: option.preview.filter((part) => defaultIncluded.includes(part.name)) }, draft);
  const assets = useMemo(() => [...new Set(poses.flatMap((pose) => {
    const asset = pose.asset ?? byName.get(pose.name)?.asset;
    return includedNames.has(pose.name) && asset ? [asset] : [];
  }))], [byName, includedNames, poses]);
  const preview = useDetailedPreviews(assets);
  const rendered = visible.flatMap((part) => {
    const hi = part.asset && preview.results[part.asset];
    if (!hi || hi === "unavailable") return [];
    return [{ ...part, meshes: hi.meshes, primitives: hi.primitives,
      cadDerived: hi.cadDerived, modelRotation: hi.modelRotation,
      rotationCenter: hi.rotationCenter }];
  });
  const frameKey = rendered.map((part) => [part.name, part.asset, part.x, part.y, part.z,
    part.rotX, part.rotY, part.rotZ].join(",")).join("|");

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => previous?.focus();
  }, []);

  useEffect(() => {
    // Adding or removing a part can replace the focused button.
    const container = dialog.current;
    if (container && !container.contains(document.activeElement)) container.focus();
  }, [includedNames]);

  function rememberChange() {
    history.current.past.push(copySnapshot(latest.current));
    if (history.current.past.length > 100) history.current.past.shift();
    history.current.future = [];
    refreshHistory((version) => version + 1);
  }

  function restore(snapshot: AssemblySnapshot) {
    latest.current = copySnapshot(snapshot);
    setPoses(snapshot.poses.map((pose) => ({ ...pose })));
    setIncludedNames(new Set(snapshot.includedNames));
    setSelectedName(snapshot.selectedName);
    setCoordinateEdits({});
    refreshHistory((version) => version + 1);
  }

  function undo() {
    const previous = history.current.past.pop();
    if (!previous) return;
    history.current.future.push(copySnapshot(latest.current));
    restore(previous);
  }

  function redo() {
    const next = history.current.future.pop();
    if (!next) return;
    history.current.past.push(copySnapshot(latest.current));
    restore(next);
  }

  function resetToPreset() {
    if (matchesPreset) return;
    rememberChange();
    setPoses(option.preview.map((part) => ({ name: part.name,
      x: part.x, y: part.y, z: part.z, rotX: part.rotX, rotY: part.rotY, rotZ: part.rotZ })));
    setIncludedNames(new Set(defaultIncluded));
    setSelectedName(option.anchor);
    setCoordinateEdits({});
  }

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const activePan = pan.current;
      if (activePan) {
        if (event.pointerId !== activePan.pointerId) return;
        setPanOffset([
          activePan.offset[0] - (event.clientX - activePan.startX) / activePan.zoom,
          activePan.offset[1] + (event.clientY - activePan.startY) / activePan.zoom,
        ]);
        return;
      }
      const active = drag.current;
      if (!active) return;
      const [horizontal, vertical] = active.axes;
      const dx = Math.round((event.clientX - active.startX) / active.zoom * 10) / 10;
      const dy = Math.round((active.startY - event.clientY) / active.zoom * 10) / 10;
      const nextH = active.name === option.anchor && horizontal !== "z"
        ? active.pose[horizontal] : active.pose[horizontal] + dx;
      const nextV = active.name === option.anchor && vertical !== "z"
        ? active.pose[vertical] : active.pose[vertical] + dy;
      const deltaH = nextH - active.pose[horizontal];
      const deltaV = nextV - active.pose[vertical];
      if (!validPosition(horizontal, nextH) || !validPosition(vertical, nextV)) return;
      if (active.partnerPose && (!validPosition(horizontal, active.partnerPose[horizontal] + deltaH)
        || !validPosition(vertical, active.partnerPose[vertical] + deltaV))) return;
      if (!active.recorded && nextH === active.pose[horizontal]
        && nextV === active.pose[vertical]) return;
      if (!active.recorded) { rememberChange(); active.recorded = true; }
      setPoses((current) => current.map((pose) => {
        if (pose.name === active.name) return { ...pose, [horizontal]: nextH, [vertical]: nextV };
        if (pose.name === active.partner && active.partnerPose) {
          return { ...pose,
            [horizontal]: active.partnerPose[horizontal] + deltaH,
            [vertical]: active.partnerPose[vertical] + deltaV };
        }
        return pose;
      }));
    };
    const end = (event: PointerEvent) => {
      if (pan.current?.pointerId === event.pointerId) {
        pan.current = null;
        setIsPanning(false);
      }
      if (!drag.current) return;
      drag.current = null;
      dragging.current = false;
      setFrameRevision((revision) => revision + 1);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [option.anchor]);

  function startDrag(name: string, clientX: number, clientY: number) {
    pan.current = null;
    setIsPanning(false);
    const pose = poses.find((item) => item.name === name);
    if (!pose) return;
    const partner = includedPartner(name);
    drag.current = { name, partner, axes: activeView.axes,
      startX: clientX, startY: clientY, zoom: previewZoom.current, recorded: false, pose,
      partnerPose: poses.find((item) => item.name === partner) };
    dragging.current = true;
    setSelectedName(name);
  }

  function includedPartner(name: string) {
    const pair = supportPairs.find(({ holder, post }) => name === holder.name || name === post?.name);
    const partner = pair?.holder.name === name ? pair.post?.name : pair?.holder.name;
    return partner && includedNames.has(partner) ? partner : undefined;
  }

  function changePosition(name: string, axis: Axis, value: number) {
    if (!validPosition(axis, value)) return;
    const old = poses.find((pose) => pose.name === name);
    if (!old || old[axis] === value) return;
    const partner = includedPartner(name);
    const partnerPose = poses.find((pose) => pose.name === partner);
    const delta = value - old[axis];
    if (partnerPose && !validPosition(axis, partnerPose[axis] + delta)) return;
    rememberChange();
    setPoses((current) => current.map((pose) => {
      if (pose.name === name) return { ...pose, [axis]: value };
      // Keep the linked supports together once both are included.
      if (pose.name === partner) return { ...pose, [axis]: pose[axis] + delta };
      return pose;
    }));
  }

  function toggleMember(name: string, included: boolean) {
    if (includedNames.has(name) === included) return;
    if (!included && (name === option.anchor || includedNames.size <= 1)) return;
    rememberChange();
    const next = new Set(includedNames);
    if (included) {
      next.add(name);
      setSelectedName(name);
      const partner = includedPartner(name);
      const original = byName.get(name);
      const partnerOriginal = partner && byName.get(partner);
      const partnerPose = poses.find((pose) => pose.name === partner);
      if (original && partnerOriginal && partnerPose) {
        // Fit the newly attached holder or post to the already placed part.
        setPoses((current) => current.map((pose) => pose.name === name ? {
          ...pose,
          x: partnerPose.x + original.x - partnerOriginal.x,
          y: partnerPose.y + original.y - partnerOriginal.y,
          z: Math.max(0, Math.min(300, partnerPose.z + original.z - partnerOriginal.z)),
          rotX: partnerPose.rotX + original.rotX - partnerOriginal.rotX,
          rotY: partnerPose.rotY + original.rotY - partnerOriginal.rotY,
          rotZ: partnerPose.rotZ + original.rotZ - partnerOriginal.rotZ,
        } : pose));
      }
    } else {
      next.delete(name);
      if (selectedName === name) setSelectedName(next.has(option.anchor) ? option.anchor : [...next][0]);
    }
    setIncludedNames(next);
  }

  function memberControl(part: Component, typeLabel?: string) {
    const chosenAsset = poses.find((pose) => pose.name === part.name)?.asset ?? part.asset;
    const model = partModel(chosenAsset ?? part.name);
    const sameModel = option.preview.filter((item) => item.type === part.type && item.asset === part.asset);
    const number = sameModel.length > 1 ? ` ${sameModel.indexOf(part) + 1}` : "";
    const name = `${model}${number}`;
    const kind = `${typeLabel ?? ""}${number}`;
    const choices = part.type === "mount" && showAllMounts
      ? supportOptions.allMounts : supportOptions[part.type as SupportType] ?? [];
    const models = part.asset && choices.length
      ? [part.asset, ...choices.filter((asset) => asset !== part.asset)] : [];
    const included = includedNames.has(part.name);
    // No mount fits (and "Show all" is off): offer nothing rather than a misfit.
    if (part.type === "mount" && !included && choices.length === 0) return null;
    const canRemove = part.name !== option.anchor && includedNames.size > 1;
    const modelSelect = models.length > 1 ? <select aria-label={t("assembly_support_model", { kind })}
      value={chosenAsset ?? ""} onChange={(event) => {
        const asset = event.currentTarget.value;
        rememberChange();
        setPoses((current) => current.map((pose) => pose.name === part.name ? { ...pose, asset } : pose));
        if (included) setSelectedName(part.name);
      }}>
      {models.map((asset) => <option key={asset} value={asset}>{partModel(asset)}</option>)}
    </select> : null;
    return <div className="assembly-editor-support" key={part.name}>
      {typeLabel && <span className="assembly-editor-support-type">{kind}</span>}
      {included && modelSelect}
      <div className="assembly-editor-support-actions">
        {included ? <>
          <button type="button" aria-pressed={selectedName === part.name}
            className={selectedName === part.name ? "selected" : ""}
            onClick={() => setSelectedName(part.name)}>{name}</button>
          {canRemove && <button type="button" aria-label={t("assembly_remove_member", { name })}
            onClick={() => toggleMember(part.name, false)}>×</button>}
        </> : <>
          <button type="button" className="assembly-editor-support-add"
            aria-label={t("assembly_add_member", { name })}
            onClick={() => toggleMember(part.name, true)}>+</button>
          {modelSelect ?? <span className="assembly-editor-support-name">{name}</span>}
        </>}
      </div>
    </div>;
  }

  function commitCoordinate(name: string, axis: Axis, raw: string) {
    const value = Number(raw);
    if (raw.trim()) changePosition(name, axis, value);
    const key = `${name}:${axis}`;
    setCoordinateEdits((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  return <div className="assembly-editor-backdrop" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <div ref={dialog} className="assembly-editor" role="dialog" aria-modal="true"
      aria-label={title} tabIndex={-1}
      onKeyDownCapture={(event) => {
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key !== "z" && key !== "y") return;
        event.preventDefault(); event.stopPropagation();
        if (key === "y" || event.shiftKey) redo();
        else undo();
      }}
      onKeyDown={(event) => {
        // The builder is modal: no key reaches the bench's shortcuts behind it
        // (Delete would remove the reopened group, arrows would nudge it).
        event.stopPropagation();
        if (event.key === "Escape") { onClose(); return; }
        const target = event.target as HTMLElement;
        if ((event.key === "Delete" || event.key === "Backspace")
          && !["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) {
          event.preventDefault();
          toggleMember(selectedName, false);   // the main part is never removed
        }
      }}>
      <header className="assembly-editor-header">
        <div><span className="assembly-editor-kicker">{t("assembly_editor_kicker", {
          project: projectName,
        })}</span>
          <h2>{title}</h2></div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t("close")}>✕</button>
      </header>
      <div className="assembly-editor-body">
        <section className="assembly-editor-parts" aria-label={t("assembly_compatible")}>
          <h3>{t("assembly_optic")}</h3>
          {option.preview.filter((part) => part.name === option.anchor).map((part) => memberControl(part))}
          <h3>{t("assembly_compatible")}</h3>
          {mounts.length > 0 && (!supportOptions.mountless
            || mounts.some((part) => includedNames.has(part.name))) && <>
            {supportOptions.mount.length === 0 && !showAllMounts
              && <p className="assembly-editor-note">{t("assembly_no_fitting_mount")}</p>}
            {mounts.map((part) => memberControl(part, t("assembly_part_mount")))}
            <label className="assembly-editor-check">
              <input type="checkbox" checked={showAllMounts}
                onChange={(event) => setShowAllMounts(event.currentTarget.checked)} />
              {t("assembly_show_all_mounts")}
            </label>
          </>}
          {holders.map((part) => memberControl(part, t("assembly_part_holder")))}
          {posts.map((part) => memberControl(part, t("assembly_part_post")))}
        </section>
        <section className="assembly-editor-view" aria-label={t("assembly_canvas")}>
          <div className="assembly-editor-view-toolbar">
            <div className="assembly-editor-views" role="group" aria-label={t("assembly_view_plane")}>
              {VIEWS.map((item) => {
                const name = t(item.label);
                return <button type="button" key={item.key}
                  aria-label={`${name} (${item.axes.map((axis) => AXIS_LABEL[axis]).join("–")})`}
                  aria-pressed={view === item.key} className={view === item.key ? "selected" : ""}
                  onClick={() => { setView(item.key); setPanOffset([0, 0]); }}>
                  <ViewAxes axes={item.axes} />
                  <span className="assembly-editor-view-name">{name}</span>
                </button>;
              })}
            </div>
            <div className="assembly-editor-history" role="group" aria-label={t("assembly_history")}>
              <button type="button" disabled={history.current.past.length === 0} onClick={undo}>↶ {t("undo")}</button>
              <button type="button" disabled={history.current.future.length === 0} onClick={redo}>↷ {t("redo")}</button>
            </div>
          </div>
          {(preview.loading || preview.unavailable) && <div className="assembly-editor-detail-status">
            <span role="status">{t(preview.loading ? "assembly_hi_loading" : "assembly_hi_error")}</span>
            {preview.unavailable && <button type="button" onClick={preview.retry}>{t("assembly_retry_preview")}</button>}
          </div>}
          <div className={`assembly-editor-canvas${isPanning ? " panning" : ""}${panMode ? " pan-mode" : ""}`}
            onPointerDownCapture={(event) => {
              if (event.button !== 0 || !(event.target instanceof HTMLCanvasElement)) return;
              pan.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
                offset: panOffset, zoom: previewZoom.current };
              setIsPanning(true);
            }}>
            <Canvas frameloop="demand" orthographic
              camera={{ position: [500, 0, 80], up: [0, 0, 1], zoom: MAX_PREVIEW_ZOOM }}
              gl={{ antialias: true }}>
              <ViewCamera view={view} frameKey={frameKey} frameRevision={frameRevision}
                zoomFactor={zoomFactor} panOffset={panOffset} zoomRef={previewZoom} dragging={dragging} />
              <ambientLight intensity={2.4} />
              <directionalLight position={[100, -80, 180]} intensity={2.1} />
              <group name="assembly-preview">{rendered.map((part) => <group key={part.name}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  if (event.button !== 0 || panMode) return;
                  startDrag(part.name, event.clientX, event.clientY);
                }}>
                <Component3D c={part} selected={part.name === selectedName} interactive={false}
                  showSelectionRing={false}
                  onSelect={() => {}} onMove={() => {}} setRef={() => {}} />
              </group>)}</group>
            </Canvas>
            <span className="assembly-editor-axis">{t("assembly_view_axis", {
              axes: activeView.axes.map((axis) => AXIS_LABEL[axis]).join("-"),
            })}</span>
            <div className="assembly-editor-zoom" role="group" aria-label={t("assembly_zoom")}>
              <button type="button" aria-label={t("assembly_zoom_out")}
                disabled={zoomFactor <= MIN_ZOOM_FACTOR}
                onClick={() => setZoomFactor((current) => Math.max(MIN_ZOOM_FACTOR, +(current / ZOOM_STEP).toFixed(2)))}>−</button>
              <span>{Math.round(zoomFactor * 100)}%</span>
              <button type="button" aria-label={t("assembly_zoom_in")}
                disabled={zoomFactor >= MAX_ZOOM_FACTOR}
                onClick={() => setZoomFactor((current) => Math.min(MAX_ZOOM_FACTOR, +(current * ZOOM_STEP).toFixed(2)))}>+</button>
              <button type="button" aria-pressed={panMode} onClick={() => setPanMode((current) => !current)}>
                {t("assembly_pan")}
              </button>
              <button type="button" disabled={zoomFactor === 1 && panOffset[0] === 0 && panOffset[1] === 0}
                onClick={() => { setZoomFactor(1); setPanOffset([0, 0]); setPanMode(false); }}>
                {t("assembly_fit_view")}
              </button>
            </div>
          </div>
          <p className="assembly-editor-view-hint">{t("assembly_view_hint")}</p>
        </section>
        <section className="assembly-editor-controls" aria-label={t("assembly_settings")}>
          <h3>{partModel(selected.asset ?? byName.get(selected.name)?.asset ?? selected.name)}</h3>
          <details className="assembly-editor-precision">
            <summary>{t("assembly_precision")}</summary>
            <div className="assembly-editor-precision-fields">
              <label>{t("assembly_move_step")}
                <select aria-label={t("assembly_move_step")} value={step} onChange={(event) => setStep(Number(event.target.value))}>
                  {[0.1, 1, 5].map((n) => <option key={n} value={n}>{t("assembly_step_mm", { n })}</option>)}
                </select>
              </label>
              <div className="assembly-editor-nudge" aria-label={t("assembly_nudge")}>
                {activeView.axes.map((axis) => <div key={axis}>
                  <span>{t("assembly_axis", { axis: AXIS_LABEL[axis] })}</span>
                  <button type="button" aria-label={`${AXIS_LABEL[axis]} -${step} mm`}
                    disabled={selected.name === option.anchor && axis !== "z"}
                    onClick={() => changePosition(selected.name, axis, +(selected[axis] - step).toFixed(2))}>−</button>
                  <button type="button" aria-label={`${AXIS_LABEL[axis]} +${step} mm`}
                    disabled={selected.name === option.anchor && axis !== "z"}
                    onClick={() => changePosition(selected.name, axis, +(selected[axis] + step).toFixed(2))}>+</button>
                </div>)}
              </div>
              <div className="assembly-editor-coordinates">
                {(["x", "y", "z"] as Axis[]).map((axis) => <label key={axis}>{AXIS_LABEL[axis]} (mm)
                  <input type="number" aria-label={`${AXIS_LABEL[axis]} (mm)`} step="0.1"
                    disabled={selected.name === option.anchor && axis !== "z"}
                    value={coordinateEdits[`${selected.name}:${axis}`] ?? String(selected[axis])}
                    onChange={(event) => setCoordinateEdits((current) => ({ ...current,
                      [`${selected.name}:${axis}`]: event.target.value }))}
                    onBlur={(event) => commitCoordinate(selected.name, axis, event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
                </label>)}
              </div>
              <p>{t("assembly_anchor_hint")}</p>
            </div>
          </details>
          <button type="button" className="assembly-editor-reset" disabled={matchesPreset}
            onClick={resetToPreset}>{t("assembly_reset")}</button>
          <p>{t(verified ? "assembly_layout_verified" : "assembly_layout_auto")}</p>
        </section>
      </div>
      <footer className="assembly-editor-actions">
        <button type="button" className="assembly-editor-confirm"
          disabled={!includedNames.has(option.anchor)}
          onClick={() => onConfirm(draft, rendered)}>
          ✓ {t(initialDraft ? "assembly_save" : "assembly_confirm")}
        </button>
      </footer>
    </div>
  </div>;
}

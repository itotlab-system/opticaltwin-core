/**
 * Admin CAD import and edit: upload a STEP (or open a catalogue part), put it
 * where it belongs relative to the beam, choose how it looks, and add it to
 * the catalogue (backend/cad_import.py).
 *
 * Only reachable when the server has OT_ADMIN_PASSWORD set; the first use in a
 * browser asks for it.
 *
 * Two kinds of change, handled differently:
 * - **Placement** — the part's zero point and which way it faces. Done by
 *   hand in the preview (drag it, click a point to make it the zero point,
 *   turn it by quarter turns, snap it to its centre), shown at once, and only
 *   then sent ("Apply"): the server turns it into the recipe's axis / roll /
 *   origin and converts again, so the catalogue sync can rebuild it later.
 * - **Look** — colours, transparency, metal/matte, for the whole part or for
 *   the selected sub-parts. Drawn here at once (`cadLook.ts`) and converted
 *   only when the part is added.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, type ThreeEvent } from "@react-three/fiber";
import { Bounds, Edges, Line, OrbitControls, TransformControls } from "@react-three/drei";
import { api, type CadImportGroup, type CadImportJob, type CadRecipe } from "../api";
import {
  LOOK_PRESETS,
  applyLook,
  effectiveRecipe,
  hexToRgb,
  isOneColour,
  rgbToHex,
  withMeshValue,
  withValue,
  withoutLook,
  type Rgb,
} from "../cadLook";
import { forgetPartModel } from "../partModels";
import { useSettings } from "../settings";
import type { Component, ComponentMesh } from "../types";

const POLL_MS = 700;
const BEAM_HALF_LENGTH_MM = 120;
const DEG = Math.PI / 180;
const noop = () => {};
const message = (e: unknown) => String((e as Error)?.message ?? e);

type Tool = "select" | "origin" | "move";

/** A placement the admin made in the preview and has not applied yet. */
type Pending = { position: THREE.Vector3; quaternion: THREE.Quaternion };
const NO_PENDING = (): Pending => ({
  position: new THREE.Vector3(),
  quaternion: new THREE.Quaternion(),
});
const isPending = (p: Pending) =>
  p.position.lengthSq() > 1e-8 || 1 - Math.abs(p.quaternion.w) > 1e-8;

// Quick colours for the selected target (0..1 RGB, as the recipe stores them).
const SWATCHES: { label: string; rgb: Rgb }[] = [
  { label: "black", rgb: [0.03, 0.03, 0.03] },
  { label: "anodized", rgb: [0.051269, 0.051269, 0.051269] },
  { label: "grey", rgb: [0.35, 0.36, 0.38] },
  { label: "aluminium", rgb: [0.72, 0.74, 0.78] },
  { label: "white", rgb: [0.92, 0.92, 0.92] },
  { label: "brass", rgb: [0.78, 0.62, 0.3] },
  { label: "red", rgb: [0.75, 0.1, 0.1] },
  { label: "blue", rgb: [0.12, 0.3, 0.75] },
  { label: "glass", rgb: [0.75, 0.88, 0.95] },
];

/** A model number taken from the file name, cut down to what the server accepts. */
function nameFromFile(filename: string): string {
  return filename
    .replace(/\.(step|stp)$/i, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 64);
}

const attrNum = (c: Component, key: string) =>
  typeof c.attrs[key] === "number" ? (c.attrs[key] as number) : 0;

/**
 * How the bench poses the converted model: the same chain Component3D applies
 * (geometry offset, then the model rotation about its rotation centre). The
 * mesh points are in the model's own frame, which is the frame the server's
 * transform route speaks.
 */
function modelPose(c: Component): THREE.Matrix4 {
  const centre = new THREE.Vector3(...(c.rotationCenter ?? [0, 0, 0]));
  const [rx, ry, rz] = c.modelRotation ?? [0, 0, 0];
  return new THREE.Matrix4()
    .makeTranslation(
      attrNum(c, "geometryOffsetX_mm"),
      attrNum(c, "geometryOffsetY_mm"),
      attrNum(c, "geometryOffsetZ_mm"),
    )
    .multiply(new THREE.Matrix4().makeTranslation(centre.x, centre.y, centre.z))
    .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx * DEG, ry * DEG, rz * DEG)))
    .multiply(new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
}

/** The pending placement, re-expressed in the model's own frame for the server. */
function pendingInModelFrame(c: Component, pending: Pending) {
  const pose = modelPose(c);
  const moved = new THREE.Matrix4().compose(
    pending.position, pending.quaternion, new THREE.Vector3(1, 1, 1),
  );
  const m = pose.clone().invert().multiply(moved).multiply(pose);
  const e = m.elements; // column-major
  const rotation = [0, 1, 2].map((row) => [0, 1, 2].map((col) => e[col * 4 + row]));
  return { rotation, translation: [e[12], e[13], e[14]] };
}

function MeshView({
  data, type, selected, onPick, onHover,
}: {
  data: ComponentMesh;
  type: string;
  selected: boolean;
  onPick: (event: ThreeEvent<MouseEvent>) => void;
  onHover: (over: boolean) => void;
}) {
  const geometry = useMemo(() => {
    const result = new THREE.BufferGeometry();
    result.setAttribute("position", new THREE.Float32BufferAttribute(data.points.flat(), 3));
    result.setIndex(data.indices);
    result.computeVertexNormals();
    return result;
  }, [data.points, data.indices]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const mirror = type === "mirror";
  const glass = data.opacity < 1;
  return (
    <mesh
      geometry={geometry}
      onClick={onPick}
      onPointerOver={(e) => { e.stopPropagation(); onHover(true); }}
      onPointerOut={() => onHover(false)}
    >
      <meshStandardMaterial
        color={new THREE.Color(...data.color)}
        metalness={data.metalness ?? (mirror ? 0.9 : 0)}
        roughness={data.roughness ?? (mirror ? 0.08 : glass ? 0.03 : 0.35)}
        transparent={glass}
        opacity={data.opacity}
        depthWrite={!glass}
        side={data.doubleSided ? THREE.DoubleSide : THREE.FrontSide}
      />
      {/* An outline, not a tint: a tint mixes with the colour being chosen,
          and red under a blue highlight reads as purple. */}
      {selected && <Edges threshold={20} color="#4c8dff" lineWidth={2} />}
    </mesh>
  );
}

function Preview({
  component, fitKey, tool, pending, selected, onPending, onMeshClick, onClearSelection,
}: {
  component: Component;
  /** Changes when a new conversion arrives: the camera is fitted to it then only. */
  fitKey: string;
  tool: Tool;
  pending: Pending;
  selected: string[];
  onPending: (next: Pending) => void;
  onMeshClick: (name: string, point: THREE.Vector3, additive: boolean) => void;
  onClearSelection: () => void;
}) {
  const [mover, setMover] = useState<THREE.Group | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const pose = useMemo(() => modelPose(component), [component]);
  const cursor = tool === "origin" ? "crosshair" : tool === "move" ? "grab" : "pointer";
  return (
    <Canvas
      className="cad-import-canvas"
      camera={{ position: [180, -240, 140], up: [0, 0, 1], fov: 40, near: 0.1, far: 10000 }}
      style={{ cursor: hovered ? cursor : "default" }}
      onPointerMissed={() => tool === "select" && onClearSelection()}
    >
      <ambientLight intensity={0.7} />
      <directionalLight position={[200, -300, 400]} intensity={1.6} />
      <directionalLight position={[-200, 200, -100]} intensity={0.5} />
      {/* The beam, and the zero point every placement is measured from. */}
      <Line
        points={[[-BEAM_HALF_LENGTH_MM, 0, 0], [BEAM_HALF_LENGTH_MM, 0, 0]]}
        color="#ff3b30" lineWidth={2}
      />
      <mesh position={[BEAM_HALF_LENGTH_MM, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
        <coneGeometry args={[4, 12, 16]} />
        <meshBasicMaterial color="#ff3b30" />
      </mesh>
      <axesHelper args={[30]} />
      <mesh>
        <sphereGeometry args={[1.6, 16, 12]} />
        <meshBasicMaterial color="#ffd60a" depthTest={false} transparent />
      </mesh>
      <Bounds key={fitKey} fit clip margin={1.4}>
        <group
          ref={setMover}
          position={pending.position}
          quaternion={pending.quaternion}
        >
          <group matrixAutoUpdate={false} matrix={pose}>
            {component.meshes?.map((mesh, index) => (
              <MeshView
                key={mesh.name ?? index}
                data={mesh}
                type={component.type}
                selected={!!mesh.name && selected.includes(mesh.name)}
                onHover={(over) => setHovered(over ? (mesh.name ?? "") : null)}
                onPick={(event) => {
                  if (tool === "move") return;
                  event.stopPropagation();
                  onMeshClick(
                    mesh.name ?? "",
                    event.point.clone(),
                    event.shiftKey || event.ctrlKey || event.metaKey,
                  );
                }}
              />
            ))}
          </group>
        </group>
      </Bounds>
      {tool === "move" && mover && (
        <TransformControls
          object={mover}
          mode="translate"
          space="world"
          size={0.8}
          onMouseUp={() => onPending({
            position: mover.position.clone(),
            quaternion: mover.quaternion.clone(),
          })}
        />
      )}
      <OrbitControls makeDefault />
    </Canvas>
  );
}

/** A 0..1 slider that can also be "not set" (the converter's default). */
function UnitSlider({
  label, value, fallback, onChange,
}: {
  label: string;
  value: number | undefined;
  /** Shown, faded, when the recipe does not set it. */
  fallback: number;
  onChange: (value: number | undefined) => void;
}) {
  const { t } = useSettings();
  return (
    <label className={"cad-slider" + (value === undefined ? " unset" : "")}>
      <span className="cad-slider-head">
        {label}
        <span className="cad-slider-value">
          {value === undefined ? t("look_default") : value.toFixed(2)}
        </span>
        {value !== undefined && (
          <button type="button" className="cad-reset" title={t("look_reset")}
            onClick={(e) => { e.preventDefault(); onChange(undefined); }}>↺</button>
        )}
      </span>
      <input
        type="range" min={0} max={1} step={0.01} value={value ?? fallback}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export default function CadImportDialog({
  editAsset,
  onClose,
  onImported,
}: {
  /** Open this catalogue part instead of asking for a new STEP. */
  editAsset?: string;
  onClose: () => void;
  /** The part's asset id, once it is in the catalogue. */
  onImported: (asset: string, edited: boolean) => void;
}) {
  const { t } = useSettings();
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [groups, setGroups] = useState<CadImportGroup[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [group, setGroup] = useState("");
  const [name, setName] = useState("");
  const [job, setJob] = useState<CadImportJob | null>(null);
  // The admin's recipe as edited here; the server's copy is job.recipe.
  const [recipe, setRecipe] = useState<CadRecipe>({});
  const [tool, setTool] = useState<Tool>("select");
  const [pending, setPending] = useState<Pending>(NO_PENDING);
  const [selected, setSelected] = useState<string[]>([]);
  const [hoverRow, setHoverRow] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The job id survives a close mid-conversion, so the upload is discarded.
  const jobId = useRef<string | null>(null);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    api.adminStatus().then((status) => setAdmin(status.admin)).catch(() => setAdmin(false));
  }, []);

  useEffect(() => {
    if (!admin) return;
    api.cadImportGroups().then((body) => {
      setGroups(body.groups);
      setGroup((current) => current || body.groups[0]?.group || "");
    }).catch((e) => setError(message(e)));
    if (editAsset && !jobId.current) {
      api.cadEditPart(editAsset)
        .then(async ({ job: id }) => {
          jobId.current = id;
          setJob(await api.cadImportJob(id));
        })
        .catch((e) => setError(message(e)));
    }
  }, [admin, editAsset]);

  // Start from the server's recipe once per job (an edited part's own fixes).
  useEffect(() => {
    if (!job || loadedFor.current === job.job) return;
    loadedFor.current = job.job;
    setRecipe(job.recipe);
  }, [job]);

  // Poll while the server converts (or lands the part); each answer replaces the job.
  const waiting = job?.status === "converting" || job?.committing;
  useEffect(() => {
    if (!waiting || !job) return;
    const timer = window.setInterval(async () => {
      try {
        const fresh = await api.cadImportJob(job.job);
        if (fresh.status === "committed" && fresh.asset) {
          jobId.current = null;
          forgetPartModel(fresh.asset);
          onImported(fresh.asset, job.existing);
          return;
        }
        // The new conversion already includes the applied placement.
        if (fresh.status === "ready") setPending(NO_PENDING());
        setJob(fresh);
      } catch (e) {
        setError(message(e));
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting, job, onImported]);

  function close() {
    if (jobId.current) void api.cadImportCancel(jobId.current).catch(noop);
    onClose();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  });

  async function unlock() {
    setError("");
    if (await api.adminLogin(password)) setAdmin(true);
    else setError(t("cad_admin_wrong"));
  }

  async function upload() {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const { job: id } = await api.cadImport(file, group, name.trim());
      jobId.current = id;
      setJob(await api.cadImportJob(id));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  // ---- placement ---------------------------------------------------------

  const placementPending = isPending(pending);

  function turn(axis: "x" | "y" | "z", sign: 1 | -1) {
    const q = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(axis === "x" ? 1 : 0, axis === "y" ? 1 : 0, axis === "z" ? 1 : 0),
      (sign * Math.PI) / 2,
    );
    setPending((p) => ({
      position: p.position.clone().applyQuaternion(q),
      quaternion: q.clone().multiply(p.quaternion),
    }));
  }

  /** Bounds of the part as it is drawn now (pending placement included). */
  function drawnBounds(): THREE.Box3 | null {
    const meshes = job?.preview?.meshes;
    if (!meshes?.length || !job?.preview) return null;
    const matrix = new THREE.Matrix4()
      .compose(pending.position, pending.quaternion, new THREE.Vector3(1, 1, 1))
      .multiply(modelPose(job.preview));
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    for (const mesh of meshes) {
      for (const p of mesh.points) box.expandByPoint(point.set(p[0], p[1], p[2]).applyMatrix4(matrix));
    }
    return box;
  }

  function snapToCentre(keepBeamAxis: boolean) {
    const box = drawnBounds();
    if (!box) return;
    const centre = box.getCenter(new THREE.Vector3());
    if (keepBeamAxis) centre.x = 0;
    setPending((p) => ({ position: p.position.clone().sub(centre), quaternion: p.quaternion }));
  }

  function setMoveAt(index: number, value: number) {
    if (!Number.isFinite(value)) return;
    setPending((p) => {
      const position = p.position.clone();
      position.setComponent(index, value);
      return { position, quaternion: p.quaternion };
    });
  }

  async function applyPlacement() {
    if (!job?.preview) return;
    setError("");
    try {
      const { rotation, translation } = pendingInModelFrame(job.preview, pending);
      const body = await api.cadImportTransform(job.job, recipe, rotation, translation);
      setRecipe(body.recipe);
      setJob({ ...job, recipe: body.recipe, status: "converting", error: "" });
    } catch (e) {
      setError(message(e));
    }
  }

  async function resetPlacement() {
    if (!job) return;
    setError("");
    const next = { ...recipe };
    delete next.forward_axis;
    delete next.roll_deg;
    delete next.origin;
    try {
      const { converting } = await api.cadImportRecipe(job.job, next);
      setRecipe(next);
      setPending(NO_PENDING());
      setJob({ ...job, recipe: next, status: converting ? "converting" : job.status, error: "" });
    } catch (e) {
      setError(message(e));
    }
  }

  // ---- look --------------------------------------------------------------

  const groupRecipe = job?.groupRecipe;
  const look = useMemo(
    () => (groupRecipe ? effectiveRecipe(groupRecipe, recipe) : recipe),
    [groupRecipe, recipe],
  );
  const oneColour = isOneColour(look);
  // Largest first: the housing is what one usually wants to recolour.
  const subparts = useMemo(
    () => [...(job?.preview?.meshes ?? [])]
      .filter((mesh) => mesh.name)
      .sort((a, b) => b.indices.length - a.indices.length),
    [job?.preview],
  );
  const targetParts = selected.length > 0;

  /**
   * Per-sub-part rules need the STEP's colour regions: one colour for the
   * whole part merges them. Leaving one-colour mode keeps every sub-part the
   * colour it was, so only the selected ones change.
   */
  const perPart = useCallback((r: CadRecipe): CadRecipe => {
    if (!isOneColour(effectiveRecipe(groupRecipe ?? {}, r))) return r;
    const colour = (r.color ?? groupRecipe?.color) as Rgb;
    const next: CadRecipe = { ...r };
    delete next.color;
    // A group default of one colour has to be switched off explicitly.
    if (groupRecipe?.ignore_step_colors) next.ignore_step_colors = false;
    else delete next.ignore_step_colors;
    next.mesh_colors = Object.fromEntries(subparts.map((m) => [m.name!, colour]));
    return next;
  }, [groupRecipe, subparts]);

  function setColour(rgb: Rgb) {
    if (targetParts) {
      setRecipe((r) => selected.reduce(
        (acc, meshName) => withMeshValue(acc, "mesh_colors", meshName, rgb), perPart(r),
      ));
    } else {
      setRecipe((r) => {
        const next = { ...r, ignore_step_colors: true, color: rgb };
        delete next.mesh_colors;
        delete next.mesh_opacity;
        return next;
      });
    }
  }

  function setOpacity(value: number | undefined) {
    if (targetParts) {
      setRecipe((r) => selected.reduce(
        (acc, meshName) => withMeshValue(acc, "mesh_opacity", meshName, value), perPart(r),
      ));
    } else {
      setRecipe((r) => withValue(r, "opacity", value));
    }
  }

  function applyPreset(id: string) {
    const preset = LOOK_PRESETS.find((p) => p.id === id)!;
    if (!targetParts) {
      setRecipe((r) => preset.apply(r));
      return;
    }
    // On sub-parts a preset is its colour (and, for glass, transparency);
    // metal/matte stays a whole-part setting, as in the converter.
    const styled = preset.apply({});
    setRecipe((r) => selected.reduce((acc, meshName) => {
      let next = withMeshValue(acc, "mesh_colors", meshName, styled.color ?? undefined);
      next = withMeshValue(next, "mesh_opacity", meshName, styled.opacity);
      return next;
    }, perPart(r)));
  }

  function resetTarget() {
    if (!targetParts) {
      setRecipe((r) => withoutLook(r));
      return;
    }
    setRecipe((r) => selected.reduce((acc, meshName) => withMeshValue(
      withMeshValue(acc, "mesh_colors", meshName, undefined), "mesh_opacity", meshName, undefined,
    ), r));
  }

  function toggleSelected(meshName: string, additive: boolean) {
    setSelected((current) => {
      if (!additive) return current.length === 1 && current[0] === meshName ? [] : [meshName];
      return current.includes(meshName)
        ? current.filter((n) => n !== meshName)
        : [...current, meshName];
    });
  }

  function onMeshClick(meshName: string, point: THREE.Vector3, additive: boolean) {
    if (tool === "origin") {
      // That point becomes the zero point: move the part so it lands there.
      setPending((p) => ({ position: p.position.clone().sub(point), quaternion: p.quaternion }));
      return;
    }
    if (meshName) toggleSelected(meshName, additive);
  }

  const preview = useMemo(
    () => (job?.preview ? applyLook(job.preview, look, hoverRow) : null),
    [job?.preview, look, hoverRow],
  );
  const firstSelected = subparts.find((m) => m.name === selected[0]);
  const targetColour: Rgb = targetParts
    ? (recipe.mesh_colors?.[selected[0]] ?? (oneColour ? look.color! : firstSelected?.color ?? [0.5, 0.5, 0.5]))
    : (oneColour ? look.color! : [0.5, 0.5, 0.5]);
  const targetOpacity = targetParts ? recipe.mesh_opacity?.[selected[0]] : recipe.opacity;

  const ready = job?.status === "ready" && !job.committing;
  const fitKey = `${job?.job}-${job?.recipe.forward_axis}-${job?.recipe.roll_deg}-${JSON.stringify(job?.recipe.origin)}`;

  async function commit() {
    if (!job?.preview) return;
    setError("");
    setBusy(true);
    try {
      // A placement made in the preview but not applied yet is applied now:
      // the button used to stay disabled until "Apply", with only a small
      // note saying why, and it read as a button that did nothing.
      let final = recipe;
      if (placementPending) {
        const { rotation, translation } = pendingInModelFrame(job.preview, pending);
        final = (await api.cadImportTransform(job.job, recipe, rotation, translation)).recipe;
        setRecipe(final);
      }
      await api.cadImportCommit(job.job, final);
      setJob({ ...job, recipe: final, status: "converting", committing: true });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-back cad-import-back" onClick={close}>
      <div
        className={"cad-import" + (job || editAsset ? " full" : "")} role="dialog" aria-modal="true"
        aria-labelledby="cad-import-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="cad-import-head">
          <h2 id="cad-import-title">
            {job?.existing || editAsset ? t("cad_edit_title") : t("cad_import_title")}
            {job && <span className="cad-import-part">{job.group}/{job.name}</span>}
          </h2>
          <button type="button" className="icon-btn" onClick={close} title={t("close")}>✕</button>
        </header>

        {admin === false && (
          <div className="folder-new">
            <input
              autoFocus type="password" aria-label={t("cad_admin_password")}
              placeholder={t("cad_admin_password")} value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void unlock()}
            />
            <button className="primary" disabled={!password} onClick={() => void unlock()}>
              {t("cad_admin_unlock")}
            </button>
          </div>
        )}

        {admin && !job && !editAsset && (
          <div className="cad-import-form">
            <label>
              {t("cad_file")}
              <input
                type="file" accept=".step,.stp,.STEP,.STP"
                onChange={(e) => {
                  const picked = e.target.files?.[0] ?? null;
                  setFile(picked);
                  if (picked && !name) setName(nameFromFile(picked.name));
                }}
              />
            </label>
            <label>
              {t("cad_group")}
              <select value={group} onChange={(e) => setGroup(e.target.value)}>
                {groups.map((g) => (
                  <option key={g.group} value={g.group}>{g.group} ({g.type})</option>
                ))}
              </select>
            </label>
            <label>
              {t("cad_name")}
              <input className="cad-name" value={name} maxLength={64}
                onChange={(e) => setName(e.target.value)} />
              <span className="cad-import-hint">{t("cad_name_hint")}</span>
            </label>
            <button
              className="primary" disabled={!file || !group || !name.trim() || busy}
              onClick={() => void upload()}
            >
              {t("cad_upload")}
            </button>
          </div>
        )}

        {job && (
          <div className="cad-import-body">
            <div className="cad-import-view">
              <div className="cad-tools" role="toolbar" aria-label={t("cad_section_placement")}>
                <div className="seg">
                  {(["select", "origin", "move"] as Tool[]).map((id) => (
                    <button key={id} type="button" className={tool === id ? "on" : ""}
                      aria-pressed={tool === id} title={t(`cad_tool_${id}_hint`)}
                      onClick={() => setTool(id)}>
                      {t(`cad_tool_${id}`)}
                    </button>
                  ))}
                </div>
                <span className="cad-tool-hint">{t(`cad_tool_${tool}_hint`)}</span>
              </div>
              {preview && job.status !== "failed" && (
                <Preview
                  component={preview}
                  fitKey={fitKey}
                  tool={tool}
                  pending={pending}
                  selected={selected}
                  onPending={setPending}
                  onMeshClick={onMeshClick}
                  onClearSelection={() => setSelected([])}
                />
              )}
              {(job.status === "converting" || job.committing) && (
                <div className="cad-import-wait overlay">
                  {job.committing ? t("cad_landing") : t("cad_converting")}
                </div>
              )}
              {job.status === "failed" && (
                <div className="cad-import-wait err">{t("cad_failed")}: {job.error}</div>
              )}
              <p className="cad-import-hint view-hint">{t("cad_orient_hint")}</p>
            </div>

            <aside className="cad-import-panel">
              {job.existing && (job.usedIn?.length ?? 0) > 0 && (
                <p className="cad-import-warn">
                  {t("cad_used_in", { n: job.usedIn!.length })}
                  <span>{job.usedIn!.join(", ")}</span>
                </p>
              )}

              <section>
                <h3>{t("cad_section_placement")}</h3>
                {job.pose && (
                  <p className="cad-import-hint">
                    {t("cad_pose_now", { axis: job.pose.forwardAxis, roll: job.pose.rollDeg })}
                  </p>
                )}
                <div className="cad-row">
                  <span className="cad-row-label">{t("cad_turn")}</span>
                  {(["x", "y", "z"] as const).map((axis) => (
                    <span key={axis} className="cad-turn">
                      <button type="button" title={t("cad_turn_hint", { axis: axis.toUpperCase(), deg: -90 })}
                        onClick={() => turn(axis, -1)}>↺</button>
                      <b>{axis.toUpperCase()}</b>
                      <button type="button" title={t("cad_turn_hint", { axis: axis.toUpperCase(), deg: 90 })}
                        onClick={() => turn(axis, 1)}>↻</button>
                    </span>
                  ))}
                </div>
                <div className="cad-row">
                  <span className="cad-row-label">{t("cad_snap")}</span>
                  <button type="button" onClick={() => snapToCentre(false)}>{t("cad_snap_centre")}</button>
                  <button type="button" onClick={() => snapToCentre(true)}>{t("cad_snap_beam")}</button>
                </div>
                <label className="cad-move">
                  {t("cad_move")}
                  <span>
                    {(["X", "Y", "Z"] as const).map((axis, i) => (
                      <input
                        key={axis} type="number" step="0.5"
                        value={Number(pending.position.getComponent(i).toFixed(3))}
                        aria-label={`${t("cad_move")} ${axis}`}
                        onChange={(e) => setMoveAt(i, Number(e.target.value))}
                      />
                    ))}
                  </span>
                </label>
                <div className="cad-row">
                  <button
                    type="button" className={placementPending ? "primary" : ""}
                    disabled={!placementPending || !ready}
                    onClick={() => void applyPlacement()}
                  >
                    {t("cad_apply")}
                  </button>
                  <button type="button" disabled={!placementPending}
                    onClick={() => setPending(NO_PENDING())}>{t("cad_undo_pending")}</button>
                  <button type="button" className="look-clear" disabled={!ready}
                    onClick={() => void resetPlacement()}>{t("cad_reset_placement")}</button>
                </div>
              </section>

              <section>
                <h3>{t("cad_section_look")}</h3>
                <div className="cad-target">
                  {targetParts
                    ? <>{t("cad_target_parts", { n: selected.length })}
                        <button type="button" className="link" onClick={() => setSelected([])}>{t("cad_target_whole_btn")}</button></>
                    : t("cad_target_whole")}
                </div>
                <div className="look-presets">
                  {LOOK_PRESETS.map((preset) => (
                    <button
                      key={preset.id} type="button" className="look-preset"
                      disabled={targetParts && preset.id === "step"}
                      onClick={() => applyPreset(preset.id)}
                    >
                      <span className="look-swatch" style={{ background: preset.swatch }} />
                      {t(preset.label)}
                    </button>
                  ))}
                </div>
                <div className="cad-swatches">
                  {SWATCHES.map((swatch) => (
                    <button
                      key={swatch.label} type="button" className="cad-swatch"
                      title={swatch.label} aria-label={`${t("look_colour")} ${swatch.label}`}
                      style={{ background: rgbToHex(swatch.rgb) }}
                      onClick={() => setColour(swatch.rgb)}
                    />
                  ))}
                  <input
                    type="color" value={rgbToHex(targetColour)}
                    aria-label={t("look_colour")} title={t("look_custom_colour")}
                    onChange={(e) => setColour(hexToRgb(e.target.value))}
                  />
                </div>
                <UnitSlider label={t("look_opacity")} value={targetOpacity} fallback={1}
                  onChange={setOpacity} />
                <UnitSlider label={`${t("look_metalness")} · ${t("look_whole_only")}`}
                  value={recipe.metalness} fallback={0}
                  onChange={(v) => setRecipe((r) => withValue(r, "metalness", v))} />
                <UnitSlider label={`${t("look_roughness")} · ${t("look_whole_only")}`}
                  value={recipe.roughness} fallback={0.35}
                  onChange={(v) => setRecipe((r) => withValue(r, "roughness", v))} />
                <button type="button" className="look-clear" onClick={resetTarget}>
                  {targetParts ? t("look_reset_parts") : t("look_reset_all")}
                </button>
              </section>

              <section>
                <h3>
                  {t("cad_section_parts")} <span className="x-hint">{subparts.length}</span>
                  <span className="cad-parts-actions">
                    <button type="button" className="link"
                      onClick={() => setSelected(subparts.map((m) => m.name!))}>{t("cad_select_all")}</button>
                    <button type="button" className="link" onClick={() => setSelected([])}>{t("cad_select_none")}</button>
                  </span>
                </h3>
                <p className="cad-import-hint">{t("cad_parts_hint")}</p>
                <ul className="subpart-list" onMouseLeave={() => setHoverRow(null)}>
                  {subparts.map((mesh, index) => {
                    const meshName = mesh.name!;
                    const drawn = preview?.meshes?.find((m) => m.name === meshName);
                    const edited = recipe.mesh_colors?.[meshName] !== undefined
                      || recipe.mesh_opacity?.[meshName] !== undefined;
                    return (
                      <li key={meshName}>
                        <button
                          type="button"
                          className={"subpart" + (selected.includes(meshName) ? " sel" : "")}
                          aria-pressed={selected.includes(meshName)}
                          onMouseEnter={() => setHoverRow(meshName)}
                          onClick={(e) => toggleSelected(meshName, e.shiftKey || e.ctrlKey || e.metaKey)}
                        >
                          <span className="look-swatch" style={{
                            background: rgbToHex((drawn?.color ?? mesh.color) as Rgb),
                            opacity: Math.max(0.25, drawn?.opacity ?? 1),
                          }} />
                          <span className="subpart-name">
                            {t("cad_part_n", { n: index + 1 })}
                            <small>{meshName}</small>
                          </span>
                          {edited && <span className="subpart-edited" title={t("cad_part_edited")}>●</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </aside>
          </div>
        )}

        {error && <p className="cad-import-error">{error}</p>}

        <footer className="cad-import-actions">
          {placementPending && (
            <span className="cad-import-hint">{t("cad_pending_on_commit")}</span>
          )}
          <button className="backbtn" onClick={close}>{t("cad_cancel")}</button>
          {job && (
            <button
              className="primary"
              disabled={!ready || busy}
              title={ready ? undefined : t("cad_wait_conversion")}
              onClick={() => void commit()}
            >
              {job.existing ? t("cad_save") : t("cad_commit")}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

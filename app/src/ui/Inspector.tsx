import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import type {
  BeamNode,
  Board,
  Component,
  ComponentGroup,
  ComponentUpdate,
} from "../types";
import { useSettings } from "../settings";
import { modelLabel } from "../modelPicker";
import { colorFor } from "./typeColor";
import { displayName } from "./partLabels";
import { displayType } from "./Outliner";
import GroupInspector from "./GroupInspector";
import { FigureInspector, LabelInspector } from "./LabelInspector";

const AXES: Array<{ k: keyof Component; tkey: string; step: number }> = [
  { k: "x", tkey: "field_x", step: 25 },
  { k: "y", tkey: "field_y", step: 25 },
  { k: "z", tkey: "field_z", step: 5 },
  { k: "rotX", tkey: "field_rotx", step: 15 },
  { k: "rotY", tkey: "field_roty", step: 15 },
  { k: "rotZ", tkey: "field_rotz", step: 15 },
];

const nodeRef = (n: BeamNode) => (typeof n === "string" ? n : n.ref);
const nodePin = (n: BeamNode) => (typeof n === "string" ? undefined : n.pin);
const oneDecimal = (value: number) => Math.round(value * 10) / 10;

type InspectorTab = "part" | "label" | "figure";
type PartProps = ComponentProps<typeof PartInspector>;

/**
 * The right-hand panel, in three tabs: Part — the selected part, as it
 * always was; Label — the selected figure label and the labelling actions;
 * Figure — the picture as a whole. Like PowerPoint's Format pane, the options
 * sit in one named place beside the bench instead of floating over it.
 */
export default function Inspector({
  labels, figure, ...part
}: PartProps & {
  labels: ComponentProps<typeof LabelInspector>;
  figure: ComponentProps<typeof FigureInspector>;
}) {
  const { t } = useSettings();
  const [tab, setTab] = useState<InspectorTab>("part");
  const labelId = labels.callout?.id ?? null;
  // Follow what the user is doing: picking a label or entering 図注 mode shows
  // the Label tab, picking a part outside that mode shows the Part tab.
  useEffect(() => { if (labelId || labels.calloutMode) setTab("label"); },
    [labelId, labels.calloutMode]);
  const partName = part.component?.name ?? null;
  useEffect(() => { if (partName && !labels.calloutMode) setTab("part"); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [partName]);

  const tabs: { id: InspectorTab; label: string }[] = [
    { id: "part", label: t("inspector_tab_part") },
    { id: "label", label: t("inspector_tab_label") },
    { id: "figure", label: t("inspector_tab_figure") },
  ];
  return (
    <>
      <div className="insp-tabs" role="tablist">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            role="tab"
            data-testid={`inspector-tab-${id}`}
            aria-selected={tab === id}
            className={tab === id ? "on" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "part" && <PartInspector {...part} />}
      {tab === "label" && <LabelInspector {...labels} />}
      {tab === "figure" && <FigureInspector {...figure} />}
    </>
  );
}

function PartInspector({
  component, prev, onEdit, onDelete, onDuplicate, beamPath, onPinBeamNode, footer,
  selection, group, components, onNudge, onCreateGroup, onUngroup, onRenameGroup,
  board, boardModels, onChangeBoardModel, modelOptions, onChangeModel, onEditAssembly,
}: {
  component: Component | null;
  prev: Component | null;
  onEdit: (field: "x" | "y" | "z" | "rotX" | "rotY" | "rotZ", value: number) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  beamPath: BeamNode[][];
  onPinBeamNode: (segment: number, node: number, position: [number, number, number] | null) => void;
  footer?: ReactNode;
  selection: string[];
  group: ComponentGroup | null;
  components: Component[];
  onNudge: (updates: ComponentUpdate[]) => void;
  onCreateGroup: () => void;
  onUngroup: () => void;
  onRenameGroup: (id: string, name: string) => void;
  board: Board | null;
  boardModels: string[];
  onChangeBoardModel: (asset: string) => void;
  /** Assets the selected part may be swapped to — empty unless holder/post. */
  modelOptions: string[];
  onChangeModel: (asset: string) => void;
  onEditAssembly?: () => void;
}) {
  const { t } = useSettings();

  // More than one part selected: edit them as a rigid body, not one by one.
  if (selection.length > 1) {
    return (
      <div className="inspector">
        <GroupInspector
          group={group}
          selection={selection}
          components={components}
          onNudge={onNudge}
          onCreateGroup={onCreateGroup}
          onUngroup={onUngroup}
          onRename={onRenameGroup}
          onDelete={onDelete}
          onDuplicate={onDuplicate}
          onEditAssembly={onEditAssembly}
        />
        {footer}
      </div>
    );
  }

  if (!component) {
    return (
      <div className="inspector">
        <div className="section-title">{t("inspector_title")}</div>
        <div className="empty">{t("inspector_select")}</div>
        {board?.model && boardModels.length > 0 && (
          <div className="fieldgrid">
            <div className="field board-model-field">
              <label>{t("board_model_number")}</label>
              <select
                value={board.model.asset ?? ""}
                onChange={(event) => onChangeBoardModel(event.target.value)}
              >
                {boardModels.map((asset) => (
                  <option key={asset} value={asset}>
                    {asset.split("/").pop()?.replace(/-Step\.usda$/, "")}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        {footer}
      </div>
    );
  }

  // Find all beam nodes that reference this component (segment, nodeIndex, isPinned)
  const beamNodes: { seg: number; idx: number; pinned: boolean }[] = [];
  beamPath.forEach((seg, si) =>
    seg.forEach((n, ni) => {
      if (nodeRef(n) === component.name)
        beamNodes.push({ seg: si, idx: ni, pinned: !!nodePin(n) });
    })
  );

  const dist =
    prev &&
    Math.hypot(component.x - prev.x, component.y - prev.y, component.z - prev.z);

  return (
    <div className="inspector">
      <div className="insp-head">
        <div className="nm" title={component.name}>{displayName(component.name)}</div>
        <div className="insp-type-row">
          <span className="type-chip" style={{ background: colorFor(component.type) }} />
          <span className="ty">{displayType(component.type)}</span>
        </div>
      </div>
      {/* Swappable model, for the parts that have one (holders, posts). It used
          to float over the bench in 3D on every selection; here it stays in one
          predictable place and covers nothing. */}
      {modelOptions.length > 0 && (
        <div className="fieldgrid">
          <div className="field model-field">
            <label htmlFor="model-picker">{t("model_number")}</label>
            <select
              id="model-picker"
              value={component.asset ?? ""}
              onChange={(event) => onChangeModel(event.target.value)}
            >
              {modelOptions.map((asset) => (
                <option key={asset} value={asset}>{modelLabel(asset)}</option>
              ))}
            </select>
          </div>
        </div>
      )}
      <div className="fieldgrid">
        {AXES.map(({ k, tkey }) => (
          <div className="field" key={k}>
            <label>{t(tkey)}</label>
            <input
              type="number"
              step={0.1}
              disabled={component.type === "post"
                && typeof component.attrs.pairedHolder === "string"
                && k !== "z"}
              value={oneDecimal(component[k] as number)}
              onChange={(e) => {
                const value = parseFloat(e.target.value);
                onEdit(
                  k as "x" | "y" | "z" | "rotX" | "rotY" | "rotZ",
                  oneDecimal(isNaN(value) ? 0 : value),
                );
              }}
            />
          </div>
        ))}
      </div>
      <div className="dist">{t("rotation_shortcuts")}</div>
      {dist != null && (
        <div className="dist">{t("distance", { d: dist.toFixed(1), name: prev!.name })}</div>
      )}

      {/* Beam node pin controls — shown only when this component is in the beam path */}
      {beamNodes.length > 0 && (
        <>
          <div className="section-title">{t("beam_nodes")}</div>
          <div className="props">
            {beamNodes.map(({ seg, idx, pinned }) => (
              <div className="prop" key={`${seg}-${idx}`}>
                <span className="k">{t("beam_node_label", { seg: seg + 1, node: idx + 1 })}</span>
                <button
                  className={pinned ? "primary" : "ghost"}
                  style={{ fontSize: 11, padding: "3px 9px" }}
                  title={pinned ? t("beam_node_unpin_hint") : t("beam_node_pin_hint")}
                  aria-pressed={pinned}
                  onClick={() =>
                    onPinBeamNode(seg, idx, pinned ? null : [component.x, component.y, component.z])
                  }
                >
                  {pinned ? t("beam_node_pinned") : t("beam_node_pin")}
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-title">{t("properties")}</div>
      <div className="props">
        {Object.entries(component.attrs).map(([k, v]) => (
          <div className="prop" key={k}>
            <span className="k">{k}</span>
            <span className="v">
              {typeof v === "number" ? Number(v.toFixed(2)) : String(v)}
            </span>
          </div>
        ))}
      </div>
      <div className="row-actions">
        <button className="ghost" onClick={onDuplicate}>
          {t("duplicate_component")}
        </button>
        <span className="key-hint">Ctrl+D</span>
      </div>
      <div className="row-actions">
        <button className="danger" onClick={onDelete}>
          {t("remove_component")}
        </button>
        <span className="key-hint">Del</span>
      </div>
      {footer}
    </div>
  );
}

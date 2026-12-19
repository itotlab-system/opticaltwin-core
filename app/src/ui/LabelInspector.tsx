import { useEffect, useState } from "react";
import {
  BOX_COLORS, CALLOUT_STYLE, clampFont, DEFAULT_FONT_PX, LEADER_COLORS,
} from "../callouts";
import { useSettings } from "../settings";
import type { Component, FigureCallout } from "../types";
import { displayName } from "./partLabels";
import { SwatchRow } from "./CalloutLayer";

/**
 * The Inspector's Label tab: everything about the selected figure label, in
 * one predictable place beside the bench (PowerPoint's Format pane), plus the
 * whole-figure actions. The small buttons on the label itself stay as a
 * shortcut; this is where every option has a name.
 */
export function LabelInspector({
  callout, target, labelCount, partCount, calloutMode,
  onChange, onDelete, onLabelAll, onApplyToAll, onToggleMode,
}: {
  callout: FigureCallout | null;
  target: Component | null;
  labelCount: number;
  /** Optics on the bench that a figure would label. */
  partCount: number;
  calloutMode: boolean;
  onChange: (next: FigureCallout) => void;
  onDelete: (id: string) => void;
  onLabelAll: () => void;
  onApplyToAll: (id: string) => void;
  onToggleMode: () => void;
}) {
  const { t } = useSettings();
  const [text, setText] = useState(callout?.text ?? "");
  useEffect(() => { setText(callout?.text ?? ""); }, [callout?.id, callout?.text]);

  const commitText = () => {
    if (callout && text !== callout.text) onChange({ ...callout, text });
  };
  const fontPx = clampFont(callout?.fontPx ?? DEFAULT_FONT_PX);

  return (
    <div className="inspector label-inspector">
      <div className="section-title">{t("label_all_title")}</div>
      <div className="label-actions">
        <button
          className="primary"
          data-testid="label-all"
          disabled={labelCount >= partCount}
          onClick={onLabelAll}
        >
          {t("label_all_parts")}
        </button>
        <button
          className={calloutMode ? "active" : "ghost"}
          aria-pressed={calloutMode}
          onClick={onToggleMode}
        >
          {calloutMode ? t("label_mode_on") : t("label_mode_off")}
        </button>
        <div className="dist">{t("label_count", { n: labelCount, total: partCount })}</div>
      </div>

      {!callout ? (
        <div className="empty">{t("label_select_hint")}</div>
      ) : (
        <>
          <div className="section-title">{t("label_selected")}</div>
          {target && (
            <div className="dist" title={target.name}>
              {t("label_points_at", { name: displayName(target.name) })}
            </div>
          )}
          <div className="fieldgrid">
            <div className="field label-text-field">
              <label htmlFor="label-text">{t("label_text")}</label>
              <textarea
                id="label-text"
                data-testid="label-text"
                rows={Math.min(4, Math.max(1, text.split("\n").length))}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onBlur={commitText}
                onKeyDown={(e) => {
                  e.stopPropagation();   // typing is not a viewport shortcut
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    commitText();
                  }
                  if (e.key === "Escape") setText(callout.text);
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="label-size">{t("label_size")}</label>
              <input
                id="label-size"
                type="number"
                min={8}
                max={48}
                step={1}
                value={fontPx}
                onChange={(e) => {
                  const value = parseFloat(e.target.value);
                  if (!isNaN(value)) onChange({ ...callout, fontPx: clampFont(value) });
                }}
              />
            </div>
          </div>
          <div className="label-styles">
            <label className="label-check">
              <input
                type="checkbox"
                data-testid="label-leader"
                checked={!callout.noLeader}
                onChange={(e) => onChange({ ...callout, noLeader: !e.target.checked })}
              />
              {t("label_leader")}
            </label>
            <SwatchRow
              title={t("callout_line")}
              colors={LEADER_COLORS}
              value={callout.lineColor ?? CALLOUT_STYLE.leader}
              onPick={(value) => onChange({ ...callout, lineColor: value })}
            />
            <SwatchRow
              title={t("callout_box")}
              colors={BOX_COLORS}
              value={callout.boxColor ?? CALLOUT_STYLE.boxFill}
              onPick={(value) => onChange({ ...callout, boxColor: value })}
            />
            <label className="label-check">
              <input
                type="checkbox"
                checked={!!callout.hidden}
                onChange={(e) => onChange({ ...callout, hidden: e.target.checked })}
              />
              {t("label_hidden")}
            </label>
          </div>
          <div className="row-actions">
            <button
              className="ghost"
              data-testid="label-apply-all"
              disabled={labelCount < 2}
              onClick={() => onApplyToAll(callout.id)}
            >
              {t("label_apply_all")}
            </button>
          </div>
          <div className="row-actions">
            <button className="danger" onClick={() => onDelete(callout.id)}>
              {t("callout_delete")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The Figure tab: settings that belong to the picture as a whole rather than
 * to one label. Print size, the caption and the export options join it in the
 * next steps.
 */
export function FigureInspector({
  labelsVisible, onToggleLabels, onExport, canExport,
}: {
  labelsVisible: boolean;
  onToggleLabels: () => void;
  onExport: () => void;
  canExport: boolean;
}) {
  const { t } = useSettings();
  return (
    <div className="inspector">
      <div className="section-title">{t("figure_tab_title")}</div>
      <div className="label-styles">
        <label className="label-check">
          <input type="checkbox" checked={labelsVisible} onChange={onToggleLabels} />
          {t("figure_show_labels")}
        </label>
      </div>
      <div className="row-actions">
        <button className="primary" disabled={!canExport} onClick={onExport}>
          {t("figure_export")}
        </button>
      </div>
      <div className="empty">{t("figure_tab_soon")}</div>
    </div>
  );
}

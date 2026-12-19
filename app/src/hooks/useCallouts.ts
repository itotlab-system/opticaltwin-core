import { useState, type Dispatch, type SetStateAction } from "react";
import { api } from "../api";
import {
  calloutCodes, calloutStyle, createCalloutId, defaultCalloutText,
  isLabelledPart, JOURNAL_STYLE,
} from "../callouts";
import type { BeamSegment, Component, FigureCallout, ProjectData } from "../types";

// Figure callouts (the paper-figure labels). The labels themselves live in
// `data`, not in a state of their own, so that every full payload — a delete,
// an undo, a reload — brings the authoritative list with it. Held separately
// they went stale the moment a labelled part was deleted, and the next drag
// then saved a label pointing at nothing. This hook holds only the UI state
// around them and the edits.
export function useCallouts({
  current,
  callouts,
  components,
  beam,
  setData,
}: {
  current: string | null;
  callouts: FigureCallout[];
  components: Component[];
  beam: BeamSegment[];
  setData: Dispatch<SetStateAction<ProjectData | null>>;
}) {
  // When on, clicking a part labels it instead of selecting it.
  const [calloutMode, setCalloutMode] = useState(false);
  const [selectedCalloutId, setSelectedCalloutId] = useState<string | null>(null);
  // The whole layer on/off, on top of each label's own `hidden` flag. A bench
  // being *arranged* wants the parts unobstructed; the labels are for the
  // figure. What is on screen is what gets exported, so this switches both.
  const [calloutsVisible, setCalloutsVisible] = useState(true);

  async function saveCallouts(next: FigureCallout[]) {
    setData((d) => (d ? { ...d, callouts: next } : d));   // optimistic
    if (!current) return;
    const r = await api.updateCallouts(current, next);
    setData((d) => (
      d ? { ...d, callouts: r.callouts, canUndo: r.canUndo, canRedo: r.canRedo } : d
    ));
  }

  // A new label starts in the journal look with its short code ("L2"), placed
  // just above its part; the user drags it wherever the picture needs.
  function newCallout(name: string, codes: Map<string, string>): FigureCallout {
    const component = components.find((c) => c.name === name);
    return {
      id: createCalloutId(),
      target: name,
      text: codes.get(name) ?? defaultCalloutText(component),
      dx: 0,
      dy: -40,
      ...JOURNAL_STYLE,
    };
  }

  function addCalloutFor(name: string) {
    // One label per part: a second click on an already-labelled part selects
    // the label it has instead of stacking an identical box on top of it.
    const existing = callouts.find((c) => c.target === name);
    if (existing) {
      setSelectedCalloutId(existing.id);
      return;
    }
    const callout = newCallout(name, calloutCodes(components, beam));
    void saveCallouts([...callouts, callout]);
    setSelectedCalloutId(callout.id);
  }

  /** Label every optic that has no label yet — one undo step for the lot. */
  function labelAllParts() {
    const codes = calloutCodes(components, beam);
    const labelled = new Set(callouts.map((c) => c.target));
    const added = components
      .filter((c) => isLabelledPart(c) && !labelled.has(c.name))
      .map((c) => newCallout(c.name, codes));
    if (added.length) void saveCallouts([...callouts, ...added]);
    return added.length;
  }

  /** Give every label the size, colours and line setting of one of them. */
  function applyStyleToAll(id: string) {
    const source = callouts.find((c) => c.id === id);
    if (!source) return;
    const style = calloutStyle(source);
    void saveCallouts(callouts.map((c) => ({ ...c, ...style })));
  }

  function updateCallout(next: FigureCallout) {
    void saveCallouts(callouts.map((c) => (c.id === next.id ? next : c)));
  }

  function deleteCallout(id: string) {
    setSelectedCalloutId((prev) => (prev === id ? null : prev));
    void saveCallouts(callouts.filter((c) => c.id !== id));
  }

  return {
    calloutMode, setCalloutMode,
    selectedCalloutId, setSelectedCalloutId,
    calloutsVisible, setCalloutsVisible,
    saveCallouts, addCalloutFor, labelAllParts, applyStyleToAll,
    updateCallout, deleteCallout,
  };
}

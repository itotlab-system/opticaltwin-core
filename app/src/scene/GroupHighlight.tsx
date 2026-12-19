import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { Component } from "../types";
import { groupBounds } from "../groups";

/**
 * The selected group, shown by its own shape: each member's silhouette is
 * traced in the group colour, as Blender outlines a selection. It replaced a
 * dashed box around the members, which on a folded bench took in parts outside
 * the group and was mostly empty space on a sparse one.
 *
 * The trace is an inverted hull: every member mesh gets a child that shares its
 * geometry, pushed out a few pixels along the normals and drawn back faces only,
 * so just a rim shows around the part. That costs one more draw of the group's
 * own meshes, nothing for the rest of the bench (a postprocessing outline
 * re-renders the whole scene for its depth test), and being a child of the mesh
 * it moves with every drag for free.
 *
 * Drawn only while a group is selected (showing every group was noise), so a
 * snapshot, which clears the selection first, never contains it.
 */
export function GroupHighlight({ refs, members, color, faint }: {
  refs: MutableRefObject<Record<string, THREE.Group | null>>;
  /** Parts to trace; empty draws nothing. */
  members: string[];
  color: string;
  /** Drilled into the group: trace it lightly, so the part being edited
   *  (tinted as a selection) stands out from the rest of its group. */
  faint: boolean;
}) {
  const size = useThree((s) => s.size);
  const material = useMemo(() => outlineMaterial(color, faint ? 1.5 : 3, faint ? 0.55 : 1),
    [color, faint]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    material.uniforms.size.value.set(size.width, size.height);
  }, [material, size]);

  // Hull per traced mesh. CAD models arrive after the part does, so members
  // are walked every frame and a hull is added to any mesh still without one.
  const hulls = useRef(new Map<THREE.Mesh, THREE.Mesh>());

  // Hulls of parts that left the selection go at once rather than on the next
  // frame, so a snapshot taken right after the selection is dropped cannot
  // catch a stale outline.
  useEffect(() => {
    for (const [mesh, hull] of hulls.current) {
      if (!ownedBy(mesh, refs.current, members)) {
        mesh.remove(hull);
        hulls.current.delete(mesh);
      }
    }
  }, [members, refs]);

  // A new material (colour or faintness changed) is swapped onto the hulls.
  useEffect(() => {
    for (const hull of hulls.current.values()) hull.material = material;
  }, [material]);

  useEffect(() => {
    const all = hulls.current;
    return () => {
      for (const [mesh, hull] of all) mesh.remove(hull);
      all.clear();
    };
  }, []);

  useFrame(() => {
    for (const name of members) {
      refs.current[name]?.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || mesh.userData.groupHull || hulls.current.has(mesh)) return;
        if (!mesh.geometry.getAttribute("normal")) return;
        const hull = new THREE.Mesh(mesh.geometry, material);
        hull.userData.groupHull = true;
        hull.raycast = () => {};           // clicks go to the part, not its rim
        mesh.add(hull);
        hulls.current.set(mesh, hull);
      });
    }
  });

  return null;
}

/** Whether a mesh sits inside one of the `members` parts. */
function ownedBy(
  mesh: THREE.Object3D,
  refs: Record<string, THREE.Group | null>,
  members: string[],
): boolean {
  const roots = new Set(members.map((name) => refs[name]).filter(Boolean));
  for (let o: THREE.Object3D | null = mesh; o; o = o.parent) {
    if (roots.has(o as THREE.Group)) return true;
  }
  return false;
}

/** Back faces pushed out along the normal by `px` screen pixels, flat colour. */
function outlineMaterial(color: string, px: number, opacity: number) {
  return new THREE.ShaderMaterial({
    uniforms: {
      color: { value: new THREE.Color(color) },
      opacity: { value: opacity },
      thickness: { value: px },
      size: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: /* glsl */ `
      uniform float thickness;
      uniform vec2 size;
      void main() {
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        vec3 n = (projectionMatrix * modelViewMatrix * vec4(normal, 0.0)).xyz;
        // Constant width on screen whatever the zoom: offset in clip space,
        // scaled by w so the perspective divide brings it back to pixels.
        clip.xy += normalize(n.xy + 1e-6) * thickness * 2.0 / size * clip.w;
        gl_Position = clip;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float opacity;
      void main() { gl_FragColor = vec4(color, opacity); }`,
    side: THREE.BackSide,
    // Nudged away from the camera, so the hull loses to the part's own faces
    // wherever both are drawn and only shows past its silhouette. Without it
    // the rim speckles through flat faces of detailed CAD models.
    polygonOffset: true,
    polygonOffsetFactor: 4,
    polygonOffsetUnits: 4,
    transparent: opacity < 1,
    toneMapped: false,
  });
}

/** The group's name, floating above its members while it is selected. */
export function GroupLabel({
  components, members, color, label, selected, setRef,
}: {
  components: Component[];
  members: string[];
  color: string;
  label?: string;
  selected: boolean;
  // Exposes the wrapper so a group drag carries the label along with the
  // parts instead of leaving it behind until the move is saved.
  setRef?: (ref: THREE.Group | null) => void;
}) {
  if (!selected || !label) return null;
  const bounds = groupBounds(components, members);
  if (!bounds) return null;
  const [x0, y0] = bounds.min;
  const [x1, y1, z1] = bounds.max;

  return (
    <group ref={setRef}>
      {/* drei's default z-index is in the millions, which floated the label
          over the part browser and the 2D builder; keep it under dialogs. */}
      <Html position={[(x0 + x1) / 2, (y0 + y1) / 2, z1 + 30]} center
            zIndexRange={[20, 10]} style={{ pointerEvents: "none" }}>
        <div className="group-label sel" style={{ borderColor: color, color }}>
          {label}
        </div>
      </Html>
    </group>
  );
}

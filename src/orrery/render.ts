// The orrery renderer. Host-agnostic: takes a mount element, graph data, and an
// options bag (palette, rotate speed, bloom, toggles, optional click callback)
// and returns a handle to resize/destroy. No Obsidian imports, so Vantage or any
// host can call it.
//
// The layout freezes after an off-screen warmup. We draw the edges ourselves as
// ONE LineSegments built once the layout settles; hover only brightens the hovered
// node's incident endpoint gradients (a tiny buffer write). Optional node dragging runs a
// manually stepped 3D D3 simulation, so link springs and charge forces pull the
// rest of the graph along. One requestAnimationFrame loop owns pointer updates,
// physics ticks, mesh movement, and edge-buffer uploads; it stops after release
// damping reaches rest.
import ForceGraph3D, {
  type ForceGraph3DInstance,
  type NodeObject,
  type LinkObject,
} from "3d-force-graph";
import {
  forceCenter,
  forceLink,
  forceManyBody,
  forceSimulation,
  type Simulation,
} from "d3-force-3d";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import * as THREE from "three";
import SpriteText from "three-spritetext";
import { hash01 } from "./colors";
import { makeNebula, makeStarfield, makeHaze } from "./backdrop";
import { InteractionFrameCoordinator } from "./interaction-frame";
import { writeEdgeGradient } from "./edge-gradient";
import { graphViewNodeSize } from "./node-size";
import {
  formatInteractionPerformance,
  InteractionPerformanceTracker,
} from "./performance-metrics";
import { interactionChargeTheta, maximumNodeSpeed } from "./physics-quality";
import { cameraPositionForTarget } from "./camera-focus";
import type { OrreryData, OrreryHandle, OrreryNode, OrreryOptions } from "./types";

type ON = NodeObject & OrreryNode;
type OL = LinkObject<ON>;
type PhysicsForceName = "charge" | "link" | "center";
type PhysicsForceTimings = Record<PhysicsForceName, number>;
type SimulationForce = {
  (alpha: number): void;
  initialize?: (...args: unknown[]) => void;
};

const EDGE_SEGMENTS = 6; // micro-segments per gently-curved edge
const REST_ALPHA = 0.32; // baked into the additive resting edge colour
const HOVER_ALPHA = 0.9; // baked into the bright (incident) edge colour
const LABEL_COLOR = "#aab4c8"; // light slate label text
const LABEL_HEIGHT = 4; // label world height (uniform world size; scales with camera distance)
const LABEL_GAP = 2; // world gap below the node
const DRAG_START_DISTANCE_SQ = 4; // 2 CSS px: ignore hand tremor
const AUTO_ROTATE_RESUME_MS = 900; // let OrbitControls damping settle first
const DRAG_ALPHA_TARGET = 0.18; // sustained force while the pointer is held
const DRAG_REHEAT_ALPHA = 0.24; // enough response without rearranging the galaxy
const DRAG_RELEASE_ALPHA = 0.12; // visible but controlled post-release rebound
const DRAG_ALPHA_MIN = 0.003; // stop once the layout is visually still
const DRAG_ALPHA_DECAY = 0.035;
const DRAG_VELOCITY_DECAY = 0.35;
const DRAG_VELOCITY_SETTLE_ALPHA = 0.025;
const DRAG_VELOCITY_SETTLE_SPEED = 0.035;
const DRAG_VELOCITY_SETTLE_FRAMES = 6;
// Core Graph's size formula returns an 8-30 pixel radius. 0.3 maps that curve
// to a 2.4-9 world-unit radius, preserving Orrery's existing spatial scale.
const GRAPH_VIEW_SIZE_TO_WORLD = 0.3;
const GRAVITY_STRENGTH_MIN = 0;
const GRAVITY_STRENGTH_MAX = 2;
const GRAVITY_STRENGTH_STEP = 0.05;
const FOCUS_MIN_DISTANCE = 80;
const FOCUS_RADIUS_MULTIPLIER = 10;
const FOCUS_TRANSITION_MS = 650;

function timedPhysicsForce(
  force: unknown,
  name: PhysicsForceName,
  timings: PhysicsForceTimings,
  isMeasuring: () => boolean
): SimulationForce {
  const original = force as SimulationForce;
  const timed = ((alpha: number) => {
    if (!isMeasuring()) {
      original(alpha);
      return;
    }
    const startedAt = performance.now();
    try {
      original(alpha);
    } finally {
      timings[name] += performance.now() - startedAt;
    }
  }) as SimulationForce;
  timed.initialize = (...args: unknown[]) => original.initialize?.(...args);
  return timed;
}

// Calculate the stable control point for a gently bowed edge. Callers provide
// scratch vectors so the hot drag path creates no temporary Three.js objects.
function setCurveControlPoint(
  a: THREE.Vector3,
  b: THREE.Vector3,
  rotation: number,
  out: THREE.Vector3,
  dir: THREE.Vector3,
  axis: THREE.Vector3,
  perp: THREE.Vector3
): void {
  dir.subVectors(b, a);
  const len = dir.length();
  out.addVectors(a, b).multiplyScalar(0.5);
  if (len < 1e-6) return;

  axis.copy(dir).multiplyScalar(1 / len);
  perp.set(0, 1, 0).cross(axis);
  if (perp.lengthSq() < 1e-6) perp.set(1, 0, 0).cross(axis);
  perp.normalize().applyAxisAngle(axis, rotation);
  out.addScaledVector(perp, 0.3 * len);
}

function setQuadraticPoint(
  a: THREE.Vector3,
  control: THREE.Vector3,
  b: THREE.Vector3,
  t: number,
  out: THREE.Vector3
): void {
  const u = 1 - t;
  const aWeight = u * u;
  const controlWeight = 2 * u * t;
  const bWeight = t * t;
  out.set(
    aWeight * a.x + controlWeight * control.x + bWeight * b.x,
    aWeight * a.y + controlWeight * control.y + bWeight * b.y,
    aWeight * a.z + controlWeight * control.z + bWeight * b.z
  );
}

export function renderOrrery(
  mount: HTMLElement,
  data: OrreryData,
  options: OrreryOptions
): OrreryHandle {
  // Host-agnostic public entry point: an empty graph would throw in the hub
  // reduce below, so return an inert handle for any host that does not pre-guard.
  if (!data.nodes.length) {
    return { resize() {}, focusNode: () => false, destroy() {} };
  }

  const color = options.colorForGroup;
  let gravityStrength = Math.min(
    GRAVITY_STRENGTH_MAX,
    Math.max(GRAVITY_STRENGTH_MIN, options.gravityStrength)
  );
  const groupById = new Map<string, string>();
  for (const n of data.nodes) groupById.set(n.id, n.group);
  // Link endpoints are always in-scope nodes (the data builder only emits links
  // between them), so the "(root)" fallback is belt-and-suspenders.
  const groupOf = (id: string) => groupById.get(id) ?? "(root)";

  const BASE_OP = 0.92;
  const DIM_OP = 0.08;

  // Captured BEFORE graphData() mutates link.source/target into node refs: raw
  // string endpoints drive both the node-dim adjacency and the custom edges.
  const linkPairs: [string, string][] = data.links.map((l) => [l.source, l.target]);
  const edgeRotations = linkPairs.map(
    ([source, target]) => hash01(`${source}->${target}`) * Math.PI * 2
  );
  const adjacency = new Map<string, Set<string>>();
  for (const [s, t] of linkPairs) {
    if (!adjacency.has(s)) adjacency.set(s, new Set());
    if (!adjacency.has(t)) adjacency.set(t, new Set());
    adjacency.get(s)!.add(t);
    adjacency.get(t)!.add(s);
  }
  // The initial force engine and the interaction engine mutate these same live
  // node objects, keeping the renderer and physics model on one source of truth.
  const nodeById = new Map<string, ON>();
  for (const n of data.nodes as unknown as ON[]) nodeById.set(n.id, n);

  // The ForceGraph3D constructor is not generic, so we assert the parametrized
  // instance type once here; that makes every accessor callback below receive our
  // ON/OL types instead of `any`.
  const graph = new ForceGraph3D(mount, {
    controlType: "orbit",
  }) as unknown as ForceGraph3DInstance<ON, OL>;
  graph.showNavInfo(false);
  graph.backgroundColor(options.background);
  // Native DragControls in 3d-force-graph can emit a dragend without a matching
  // initialization in Obsidian/Electron. Pointer ownership is handled below;
  // the same D3 force model is stepped manually and deterministically.
  graph.enableNodeDrag(false);
  graph.linkVisibility(false); // we draw edges ourselves (instant recolour)
  graph.graphData(data as unknown as { nodes: ON[]; links: OL[] });
  // Hover name tooltip only when labels are off (with labels on it is redundant).
  graph.nodeLabel((n) => (options.showLabels ? "" : n.label));
  graph.nodeColor((n) => color(n.group));
  graph.nodeVal((n) => graphViewNodeSize(n.deg));
  graph.warmupTicks(220); // settle the layout off-screen before first paint
  graph.cooldownTicks(0); // freeze after warmup; drag enables a bounded reheat
  graph.onNodeClick((n) => options.onNodeClick?.(n));

  const controls = graph.controls() as {
    enabled: boolean;
    autoRotate: boolean;
    autoRotateSpeed: number;
    enableDamping: boolean;
    dampingFactor: number;
    rotateSpeed: number;
    zoomSpeed: number;
    panSpeed: number;
    screenSpacePanning: boolean;
    zoomToCursor: boolean;
    addEventListener(type: "start" | "end", listener: () => void): void;
    removeEventListener(type: "start" | "end", listener: () => void): void;
  };
  let destroyed = false;
  let autoRotateTimer: number | null = null;
  let pendingFocusId: string | null = null;

  // OrbitControls damping gives camera rotation a short, physical-feeling tail
  // instead of mapping every mouse sample directly to a visible camera jump.
  // Auto-rotation pauses for all manual gestures and resumes only after that
  // inertia has settled, so the camera never fights the user's hand.
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.8;
  controls.panSpeed = 0.65;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = true;
  controls.autoRotate = options.rotateSpeed > 0;
  controls.autoRotateSpeed = options.rotateSpeed;

  const cancelAutoRotateResume = () => {
    if (autoRotateTimer === null) return;
    window.clearTimeout(autoRotateTimer);
    autoRotateTimer = null;
  };
  const pauseAutoRotate = () => {
    cancelAutoRotateResume();
    controls.autoRotate = false;
  };
  const resumeAutoRotateLater = () => {
    cancelAutoRotateResume();
    if (options.rotateSpeed <= 0) return;
    autoRotateTimer = window.setTimeout(() => {
      autoRotateTimer = null;
      if (!destroyed && controls.enabled) controls.autoRotate = true;
    }, AUTO_ROTATE_RESUME_MS);
  };
  const onControlsStart = () => pauseAutoRotate();
  const onControlsEnd = () => resumeAutoRotateLater();
  controls.addEventListener("start", onControlsStart);
  controls.addEventListener("end", onControlsEnd);

  const focusDirection = new THREE.Vector3();
  function focusNode(id: string): boolean {
    const node = nodeById.get(id);
    if (!node) return false;
    if (
      typeof node.x !== "number" ||
      typeof node.y !== "number" ||
      typeof node.z !== "number" ||
      !Number.isFinite(node.x) ||
      !Number.isFinite(node.y) ||
      !Number.isFinite(node.z)
    ) {
      pendingFocusId = id;
      return true;
    }

    pendingFocusId = null;
    pauseAutoRotate();
    graph.camera().getWorldDirection(focusDirection);
    const target = { x: node.x, y: node.y, z: node.z };
    const radius =
      graphViewNodeSize(node.deg) * GRAPH_VIEW_SIZE_TO_WORLD * options.nodeScale;
    const distance = Math.max(
      FOCUS_MIN_DISTANCE,
      radius * FOCUS_RADIUS_MULTIPLIER
    );
    graph.cameraPosition(
      cameraPositionForTarget(target, focusDirection, distance),
      target,
      FOCUS_TRANSITION_MS
    );
    resumeAutoRotateLater();
    return true;
  }

  // Camera up front (0s transition) at a distance scaled by node count, from a
  // random point on the surrounding sphere. initialZoom pulls back (<1)/in (>1).
  const baseDist = Math.min(2600, 250 + Math.sqrt(data.nodes.length) * 40);
  const dist = baseDist / Math.max(0.1, options.initialZoom);
  const u = Math.random();
  const v = Math.random();
  const theta = 2 * Math.PI * u;
  const phi = Math.acos(2 * v - 1);
  graph.cameraPosition(
    {
      x: dist * Math.sin(phi) * Math.cos(theta),
      y: dist * Math.sin(phi) * Math.sin(theta),
      z: dist * Math.cos(phi),
    },
    { x: 0, y: 0, z: 0 },
    0
  );

  // "Planet" nodes: additive spheres so dense regions self-brighten into hot
  // cores. One shared geometry; per-node materials so hover can dim each one.
  const sphereGeo = new THREE.SphereGeometry(1, 16, 16);
  const nodeMeshes = new Map<string, THREE.Mesh>();
  graph.nodeThreeObject((n) => {
    const r =
      graphViewNodeSize(n.deg) *
      GRAPH_VIEW_SIZE_TO_WORLD *
      options.nodeScale;
    const mat = new THREE.MeshBasicMaterial({
      color: color(n.group),
      transparent: true,
      opacity: BASE_OP,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(sphereGeo, mat);
    mesh.scale.setScalar(r);
    nodeMeshes.set(n.id, mesh);
    if (options.showLabels) {
      // Child sprite just under the node. The /r cancels the parent sphere's
      // scale so every label is the same world height.
      const label = new SpriteText(n.label, LABEL_HEIGHT / r, LABEL_COLOR);
      label.position.y = -(1 + LABEL_GAP / r);
      mesh.add(label);
    }
    return mesh;
  });

  // ---- custom edge layer: one LineSegments, built once the layout freezes ----
  let edgeColorAttr: THREE.BufferAttribute | null = null;
  let edgeColorArr: Float32Array | null = null;
  let edgePosAttr: THREE.BufferAttribute | null = null;
  let edgePosArr: Float32Array | null = null;
  let edgeObj: THREE.LineSegments | null = null;
  const edgeVertRange: Array<[number, number]> = []; // edge -> [startVertex, count]
  const edgeSourceColors: Array<THREE.Color | undefined> = [];
  const edgeTargetColors: Array<THREE.Color | undefined> = [];
  const nodeEdgeColors = new Map<string, THREE.Color>();
  const incidentEdges = new Map<string, number[]>(); // nodeId -> edge indices
  const nodePos = new Map<string, THREE.Vector3>(); // live edge-endpoint positions
  const edgeSourcePos: Array<THREE.Vector3 | undefined> = [];
  const edgeTargetPos: Array<THREE.Vector3 | undefined> = [];
  // Shared geometry scratch: edge rebuilding is sequential, so six vectors are
  // enough for every edge and eliminate per-move garbage collection.
  const edgeControl = new THREE.Vector3();
  const edgeDir = new THREE.Vector3();
  const edgeAxis = new THREE.Vector3();
  const edgePerp = new THREE.Vector3();
  const edgePoint0 = new THREE.Vector3();
  const edgePoint1 = new THREE.Vector3();

  function buildEdges(): void {
    if (edgeObj) return; // build exactly once, even if engine-stop ever re-fires
    for (const n of data.nodes as unknown as ON[]) {
      if (
        typeof n.x === "number" &&
        typeof n.y === "number" &&
        typeof n.z === "number"
      ) {
        nodePos.set(n.id, new THREE.Vector3(n.x, n.y, n.z));
      }
    }
    const positions: number[] = [];
    const colors: number[] = [];
    let vert = 0;
    linkPairs.forEach(([sId, tId], ei) => {
      const a = nodePos.get(sId);
      const b = nodePos.get(tId);
      edgeSourcePos[ei] = a;
      edgeTargetPos[ei] = b;
      if (!a || !b) {
        edgeVertRange[ei] = [vert, 0];
        return;
      }
      let sourceColor = nodeEdgeColors.get(sId);
      if (!sourceColor) {
        sourceColor = new THREE.Color(color(groupOf(sId)));
        nodeEdgeColors.set(sId, sourceColor);
      }
      let targetColor = nodeEdgeColors.get(tId);
      if (!targetColor) {
        targetColor = new THREE.Color(color(groupOf(tId)));
        nodeEdgeColors.set(tId, targetColor);
      }
      edgeSourceColors[ei] = sourceColor;
      edgeTargetColors[ei] = targetColor;
      setCurveControlPoint(
        a,
        b,
        edgeRotations[ei],
        edgeControl,
        edgeDir,
        edgeAxis,
        edgePerp
      );
      const startVert = vert;
      for (let s = 0; s < EDGE_SEGMENTS; s++) {
        setQuadraticPoint(
          a,
          edgeControl,
          b,
          s / EDGE_SEGMENTS,
          edgePoint0
        );
        setQuadraticPoint(
          a,
          edgeControl,
          b,
          (s + 1) / EDGE_SEGMENTS,
          edgePoint1
        );
        positions.push(
          edgePoint0.x,
          edgePoint0.y,
          edgePoint0.z,
          edgePoint1.x,
          edgePoint1.y,
          edgePoint1.z
        );
        colors.push(0, 0, 0, 0, 0, 0);
        vert += 2;
      }
      edgeVertRange[ei] = [startVert, vert - startVert];
      if (!incidentEdges.has(sId)) incidentEdges.set(sId, []);
      if (!incidentEdges.has(tId)) incidentEdges.set(tId, []);
      incidentEdges.get(sId)!.push(ei);
      incidentEdges.get(tId)!.push(ei);
    });

    const geo = new THREE.BufferGeometry();
    edgePosArr = new Float32Array(positions);
    edgePosAttr = new THREE.BufferAttribute(edgePosArr, 3);
    // Positions change only during a bounded force reheat after node dragging.
    edgePosAttr.setUsage(
      options.enableDrag ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage
    );
    geo.setAttribute("position", edgePosAttr);
    edgeColorArr = new Float32Array(colors);
    for (let ei = 0; ei < edgeVertRange.length; ei++) {
      writeEdgeGradientFor(ei, REST_ALPHA);
    }
    edgeColorAttr = new THREE.BufferAttribute(edgeColorArr, 3);
    edgeColorAttr.setUsage(THREE.DynamicDrawUsage); // rewritten live on hover
    geo.setAttribute("color", edgeColorAttr);
    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    edgeObj = new THREE.LineSegments(geo, mat);
    edgeObj.frustumCulled = false; // one object spanning the whole graph
    graph.scene().add(edgeObj);
  }

  // Repaint only incident edges (O(incident)); their source-to-target gradient
  // stays intact while the caller changes brightness.
  function writeEdgeGradientFor(ei: number, intensity: number): void {
    if (!edgeColorArr) return;
    const range = edgeVertRange[ei];
    const source = edgeSourceColors[ei];
    const target = edgeTargetColors[ei];
    if (!range || range[1] === 0 || !source || !target) return;
    writeEdgeGradient(edgeColorArr, range[0], range[1] / 2, source, target, intensity);
  }

  function writeEdgeGradients(indices: number[], intensity: number): void {
    for (const ei of indices) {
      writeEdgeGradientFor(ei, intensity);
    }
  }

  // Rewrite one edge's vertex positions from the current nodePos (live drag).
  function writeEdgeGeom(ei: number): void {
    if (!edgePosArr) return;
    const a = edgeSourcePos[ei];
    const b = edgeTargetPos[ei];
    const range = edgeVertRange[ei];
    if (!a || !b || !range || range[1] === 0) return;
    setCurveControlPoint(
      a,
      b,
      edgeRotations[ei],
      edgeControl,
      edgeDir,
      edgeAxis,
      edgePerp
    );
    let o = range[0] * 3;
    for (let s = 0; s < EDGE_SEGMENTS; s++) {
      setQuadraticPoint(
        a,
        edgeControl,
        b,
        s / EDGE_SEGMENTS,
        edgePoint0
      );
      setQuadraticPoint(
        a,
        edgeControl,
        b,
        (s + 1) / EDGE_SEGMENTS,
        edgePoint1
      );
      edgePosArr[o++] = edgePoint0.x;
      edgePosArr[o++] = edgePoint0.y;
      edgePosArr[o++] = edgePoint0.z;
      edgePosArr[o++] = edgePoint1.x;
      edgePosArr[o++] = edgePoint1.y;
      edgePosArr[o++] = edgePoint1.z;
    }
  }
  function syncNodePositions(updateMeshes: boolean): void {
    for (const n of data.nodes as unknown as ON[]) {
      if (
        typeof n.x !== "number" ||
        typeof n.y !== "number" ||
        typeof n.z !== "number"
      ) {
        continue;
      }
      if (updateMeshes) {
        nodeMeshes.get(n.id)?.position.set(n.x, n.y, n.z);
      }
      const position = nodePos.get(n.id);
      if (position) position.set(n.x, n.y, n.z);
      else nodePos.set(n.id, new THREE.Vector3(n.x, n.y, n.z));
    }
  }

  function updateAllEdgeGeom(nodePositionsAreCurrent = false): void {
    if (!edgePosAttr) return;
    if (!nodePositionsAreCurrent) syncNodePositions(false);
    edgePosAttr.clearUpdateRanges();
    for (let ei = 0; ei < linkPairs.length; ei++) writeEdgeGeom(ei);
    // Every simulated node may move because charge and link forces propagate
    // through the graph, so the whole shared position buffer is intentionally
    // uploaded once per physics frame (never once per pointer sample).
    edgePosAttr.needsUpdate = true;
  }

  // Hover: dim non-neighbour nodes + brighten incident endpoint gradients. The
  // galaxy keeps rotating; no work happens while a drag is in progress.
  let hoverId: string | null = null;
  let dragId: string | null = null;
  graph.onNodeHover((n) => {
    if (dragId) return; // ignore hover mid-drag
    const id = n ? n.id : null;
    if (id === hoverId) return; // nothing changed

    if (edgeColorAttr) {
      if (hoverId) writeEdgeGradients(incidentEdges.get(hoverId) ?? [], REST_ALPHA);
      hoverId = id;
      if (hoverId) writeEdgeGradients(incidentEdges.get(hoverId) ?? [], HOVER_ALPHA);
      edgeColorAttr.needsUpdate = true;
    } else {
      hoverId = id;
    }

    const keep = hoverId ? adjacency.get(hoverId) : null;
    nodeMeshes.forEach((mesh, mid) => {
      const on = !hoverId || mid === hoverId || (keep ? keep.has(mid) : false);
      (mesh.material as THREE.MeshBasicMaterial).opacity = on ? BASE_OP : DIM_OP;
    });
    mount.classList.toggle("orrery-pro-cursor-pointer", !!hoverId);
  });

  // ---- force-reactive 3D drag (optional) -------------------------------
  // Pointer projection stays under our control; d3-force-3d supplies the same
  // link-spring, Barnes-Hut charge, and damping model used by the graph engine.
  const dom = graph.renderer().domElement;
  mount.classList.toggle("orrery-pro-node-drag-enabled", options.enableDrag);

  type PhysicsLink = { source: ON; target: ON };
  type FixedPosition = {
    fx: number | null | undefined;
    fy: number | null | undefined;
    fz: number | null | undefined;
  };
  const physicsNodes = data.nodes as unknown as ON[];
  const physicsLinks: PhysicsLink[] = [];
  for (const [source, target] of linkPairs) {
    const sourceNode = nodeById.get(source);
    const targetNode = nodeById.get(target);
    if (sourceNode && targetNode) {
      physicsLinks.push({ source: sourceNode, target: targetNode });
    }
  }

  let physicsSimulation: Simulation<ON> | null = null;
  let interactionFrames: InteractionFrameCoordinator | null = null;
  let dragPointerId: number | null = null;
  let dragInitialFixed: FixedPosition | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let latestPointerX = 0;
  let latestPointerY = 0;
  let dragMoved = false;
  let dragPositionDirty = false;
  let resumeAutoRotateAfterPhysics = false;
  let isVisible = true;
  let velocitySettleFrames = 0;
  let velocitySettled = false;
  let measuringPhysicsForces = false;
  const physicsForceTimings: PhysicsForceTimings = {
    charge: 0,
    link: 0,
    center: 0,
  };

  const camera = graph.camera();
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const dragPlane = new THREE.Plane();
  const planeHit = new THREE.Vector3();
  const grabOffset = new THREE.Vector3();
  const nodeWorld = new THREE.Vector3();
  const cameraDirection = new THREE.Vector3();
  const dragTargetWorld = new THREE.Vector3();
  const dragTargetLocal = new THREE.Vector3();
  const dragParentInverse = new THREE.Matrix4();
  let meshList: THREE.Object3D[] = [];
  const meshToId = new Map<THREE.Object3D, string>();
  let dragHasParent = false;

  function clearHoverVisuals(): void {
    if (hoverId && edgeColorAttr) {
      writeEdgeGradients(incidentEdges.get(hoverId) ?? [], REST_ALPHA);
      edgeColorAttr.needsUpdate = true;
    }
    hoverId = null;
    nodeMeshes.forEach((mesh) => {
      (mesh.material as THREE.MeshBasicMaterial).opacity = BASE_OP;
    });
    mount.classList.remove("orrery-pro-cursor-pointer");
  }

  function resetVelocitySettleState(): void {
    velocitySettleFrames = 0;
    velocitySettled = false;
  }

  function zeroPhysicsVelocities(): void {
    for (const node of physicsNodes) {
      node.vx = 0;
      node.vy = 0;
      node.vz = 0;
    }
  }

  function updateVelocitySettleState(simulation: Simulation<ON>): void {
    if (
      dragId ||
      simulation.alpha() > DRAG_VELOCITY_SETTLE_ALPHA
    ) {
      resetVelocitySettleState();
      return;
    }

    if (maximumNodeSpeed(physicsNodes) <= DRAG_VELOCITY_SETTLE_SPEED) {
      velocitySettleFrames += 1;
      velocitySettled = velocitySettleFrames >= DRAG_VELOCITY_SETTLE_FRAMES;
      return;
    }

    resetVelocitySettleState();
  }

  function resetPhysicsForceTimings(): void {
    physicsForceTimings.charge = 0;
    physicsForceTimings.link = 0;
    physicsForceTimings.center = 0;
  }

  function ensurePhysicsSimulation(): Simulation<ON> {
    if (physicsSimulation) return physicsSimulation;

    zeroPhysicsVelocities();

    const interactionLink = forceLink<ON, PhysicsLink>(physicsLinks)
      .id((node) => node.id)
      .distance(60);
    const interactionCharge = forceManyBody()
      .strength(-140)
      .theta(interactionChargeTheta(physicsNodes.length));
    const interactionCenter = forceCenter(0, 0, 0).strength(0.01);

    physicsSimulation = forceSimulation<ON>(physicsNodes, 3)
      .alphaMin(DRAG_ALPHA_MIN)
      .alphaDecay(DRAG_ALPHA_DECAY)
      .velocityDecay(DRAG_VELOCITY_DECAY)
      .force(
        "link",
        timedPhysicsForce(
          interactionLink,
          "link",
          physicsForceTimings,
          () => measuringPhysicsForces
        )
      )
      .force(
        "charge",
        timedPhysicsForce(
          interactionCharge,
          "charge",
          physicsForceTimings,
          () => measuringPhysicsForces
        )
      )
      .force(
        "center",
        timedPhysicsForce(
          interactionCenter,
          "center",
          physicsForceTimings,
          () => measuringPhysicsForces
        )
      )
      .stop()
      .alpha(0);

    return physicsSimulation;
  }

  function finishPhysics(): void {
    if (!physicsSimulation) return;
    physicsSimulation.alphaTarget(0);
    if (
      !dragId &&
      (velocitySettled || physicsSimulation.alpha() <= physicsSimulation.alphaMin())
    ) {
      physicsSimulation.alpha(0);
      zeroPhysicsVelocities();
    }
    if (resumeAutoRotateAfterPhysics) {
      resumeAutoRotateAfterPhysics = false;
      resumeAutoRotateLater();
    }
  }

  function scaledDragAlpha(base: number): number {
    return Math.min(1, base * gravityStrength);
  }

  function stopPhysicsMotion(): void {
    resetVelocitySettleState();
    if (physicsSimulation) {
      physicsSimulation.alphaTarget(0).alpha(0);
      zeroPhysicsVelocities();
    }
    interactionFrames?.cancel();
    finishPhysics();
  }

  function setGravityStrengthLive(next: number): void {
    const previous = gravityStrength;
    gravityStrength = Math.min(
      GRAVITY_STRENGTH_MAX,
      Math.max(GRAVITY_STRENGTH_MIN, next)
    );

    const simulation = physicsSimulation;
    if (gravityStrength === 0) {
      stopPhysicsMotion();
      if (dragPositionDirty) scheduleInteractionFrame();
      return;
    }
    if (!simulation) return;

    if (dragId) {
      simulation.alphaTarget(scaledDragAlpha(DRAG_ALPHA_TARGET));
      simulation.alpha(
        Math.max(simulation.alpha(), scaledDragAlpha(DRAG_REHEAT_ALPHA))
      );
      scheduleInteractionFrame();
      return;
    }

    if (previous > 0 && simulation.alpha() > simulation.alphaMin()) {
      simulation.alpha(
        Math.min(1, simulation.alpha() * (gravityStrength / previous))
      );
      scheduleInteractionFrame();
    }
  }

  // Canvas-level control: input changes the live force immediately; change
  // persists only after the thumb is released, avoiding a disk write per sample.
  const gravityControl = document.createElement("div");
  gravityControl.className = "orrery-pro-gravity-control";
  const gravityLabel = document.createElement("span");
  gravityLabel.className = "orrery-pro-gravity-label";
  gravityLabel.textContent = "引力";
  const gravitySlider = document.createElement("input");
  gravitySlider.className = "orrery-pro-gravity-slider";
  gravitySlider.type = "range";
  gravitySlider.min = String(GRAVITY_STRENGTH_MIN * 100);
  gravitySlider.max = String(GRAVITY_STRENGTH_MAX * 100);
  gravitySlider.step = String(GRAVITY_STRENGTH_STEP * 100);
  gravitySlider.value = String(Math.round(gravityStrength * 100));
  gravitySlider.disabled = !options.enableDrag;
  gravitySlider.setAttribute("aria-label", "3D 拖拽引力强度");
  const gravityOutput = document.createElement("output");
  gravityOutput.className = "orrery-pro-gravity-output";
  gravityOutput.textContent = `${Math.round(gravityStrength * 100)}%`;
  gravityControl.title = options.enableDrag
    ? "调整拖拽时其他节点受力的强弱"
    : "请先在插件设置中启用节点拖拽";
  gravityControl.append(gravityLabel, gravitySlider, gravityOutput);

  const onGravityInput = () => {
    const next = Number(gravitySlider.value) / 100;
    setGravityStrengthLive(next);
    gravityOutput.textContent = `${Math.round(gravityStrength * 100)}%`;
  };
  const onGravityCommit = () => {
    try {
      const result = options.onGravityStrengthCommit?.(gravityStrength);
      if (result) {
        void result.catch((error) =>
          console.error("[Orrery Pro] Could not save gravity strength", error)
        );
      }
    } catch (error) {
      console.error("[Orrery Pro] Could not save gravity strength", error);
    }
  };
  const stopControlPointer = (event: PointerEvent) => event.stopPropagation();
  gravitySlider.addEventListener("input", onGravityInput);
  gravitySlider.addEventListener("change", onGravityCommit);
  gravityControl.addEventListener("pointerdown", stopControlPointer);
  mount.append(gravityControl);

  const performanceTracker = options.showPerformanceStats
    ? new InteractionPerformanceTracker()
    : null;
  const performancePanel = options.showPerformanceStats
    ? document.createElement("div")
    : null;
  let lastPerformancePaintAt = Number.NEGATIVE_INFINITY;
  if (performancePanel) {
    performancePanel.className = "orrery-pro-performance-stats";
    performancePanel.setAttribute(
      "aria-label",
      "Orrery interaction performance statistics"
    );
    performancePanel.textContent = "Interaction sampling\nDrag a planet to begin";
    mount.append(performancePanel);
  }

  function scheduleInteractionFrame(): void {
    interactionFrames?.schedule();
  }

  function interactionNeedsFrame(): boolean {
    const simulation = physicsSimulation;
    return (
      dragPositionDirty ||
      (gravityStrength > 0 &&
        ((!!dragId && dragMoved) ||
          (!!simulation &&
            !velocitySettled &&
            simulation.alpha() > simulation.alphaMin())))
    );
  }

  function paintPerformanceStats(frameTimestamp: number): void {
    if (!performancePanel || !performanceTracker) return;
    if (frameTimestamp - lastPerformancePaintAt < 250) return;
    lastPerformancePaintAt = frameTimestamp;
    performancePanel.textContent = formatInteractionPerformance(
      performanceTracker.snapshot()
    );
  }

  function stepInteractionFrame(frameTimestamp: number): void {
    const measure = performanceTracker !== null;
    const totalStartedAt = measure ? performance.now() : 0;
    const dragPositionChanged = applyDragPosition();
    const simulation = physicsSimulation;
    const simulationTicked =
      !!simulation &&
      gravityStrength > 0 &&
      ((!!dragId && dragMoved) || simulation.alpha() > simulation.alphaMin());

    let physicsMs = 0;
    let chargeMs = 0;
    let linkMs = 0;
    let centerMs = 0;
    if (simulationTicked) {
      const startedAt = measure ? performance.now() : 0;
      if (measure) {
        resetPhysicsForceTimings();
        measuringPhysicsForces = true;
      }
      try {
        simulation.tick();
      } finally {
        if (measure) {
          measuringPhysicsForces = false;
          physicsMs = performance.now() - startedAt;
          chargeMs = physicsForceTimings.charge;
          linkMs = physicsForceTimings.link;
          centerMs = physicsForceTimings.center;
        }
      }
      updateVelocitySettleState(simulation);
    }
    if (!dragPositionChanged && !simulationTicked) return;

    // Node transforms and the shared edge buffer are committed together after
    // the force tick. This keeps every rendered edge endpoint on the same
    // simulation snapshot as its planet and uploads the edge buffer once.
    const nodeSyncStartedAt = measure ? performance.now() : 0;
    syncNodePositions(true);
    const nodeSyncMs = measure ? performance.now() - nodeSyncStartedAt : 0;
    const edgeStartedAt = measure ? performance.now() : 0;
    updateAllEdgeGeom(true);
    const edgeMs = measure ? performance.now() - edgeStartedAt : 0;
    syncHazePosition();

    if (performanceTracker) {
      performanceTracker.record({
        timestamp: frameTimestamp,
        totalMs: performance.now() - totalStartedAt,
        physicsMs,
        chargeMs,
        linkMs,
        centerMs,
        nodeSyncMs,
        edgeMs,
      });
      paintPerformanceStats(frameTimestamp);
    }
  }

  interactionFrames = new InteractionFrameCoordinator({
    driver: {
      request: (callback) => window.requestAnimationFrame(callback),
      cancel: (handle) => window.cancelAnimationFrame(handle),
    },
    canRun: () => !destroyed && isVisible,
    step: stepInteractionFrame,
    shouldContinue: interactionNeedsFrame,
    onIdle: finishPhysics,
  });

  function wakePhysics(): void {
    resetVelocitySettleState();
    if (gravityStrength === 0) {
      if (physicsSimulation) {
        physicsSimulation.alphaTarget(0).alpha(0);
        zeroPhysicsVelocities();
      }
      scheduleInteractionFrame();
      return;
    }
    const simulation = ensurePhysicsSimulation();
    simulation.alphaTarget(scaledDragAlpha(DRAG_ALPHA_TARGET));
    simulation.alpha(
      Math.max(simulation.alpha(), scaledDragAlpha(DRAG_REHEAT_ALPHA))
    );
    scheduleInteractionFrame();
  }

  function setRay(clientX: number, clientY: number): boolean {
    const rect = dom.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    return true;
  }

  function onPointerDown(e: PointerEvent): void {
    if (
      !options.enableDrag ||
      e.button !== 0 ||
      !e.isPrimary ||
      !edgePosAttr ||
      dragId
    ) {
      return;
    }
    if (!meshList.length) {
      meshList = [...nodeMeshes.values()];
      nodeMeshes.forEach((mesh, id) => meshToId.set(mesh, id));
    }
    if (!setRay(e.clientX, e.clientY)) return;
    const hit = raycaster.intersectObjects(meshList, false)[0];
    if (!hit) return;
    const id = meshToId.get(hit.object);
    const node = id ? nodeById.get(id) : undefined;
    const mesh = id ? nodeMeshes.get(id) : undefined;
    if (!id || !node || !mesh) return;

    dragId = id;
    dragPointerId = e.pointerId;
    dragInitialFixed = { fx: node.fx, fy: node.fy, fz: node.fz };
    dragStartX = latestPointerX = e.clientX;
    dragStartY = latestPointerY = e.clientY;
    dragMoved = false;
    dragPositionDirty = false;

    mesh.updateWorldMatrix(true, false);
    nodeWorld.setFromMatrixPosition(mesh.matrixWorld);
    camera.getWorldDirection(cameraDirection);
    dragPlane.setFromNormalAndCoplanarPoint(cameraDirection, nodeWorld);
    if (raycaster.ray.intersectPlane(dragPlane, planeHit)) {
      grabOffset.copy(nodeWorld).sub(planeHit);
    } else {
      grabOffset.set(0, 0, 0);
    }

    const parent = mesh.parent;
    dragHasParent = !!parent;
    if (parent) {
      parent.updateWorldMatrix(true, false);
      dragParentInverse.copy(parent.matrixWorld).invert();
    }

    pauseAutoRotate();
    controls.enabled = false;
    clearHoverVisuals();
    mount.classList.add("orrery-pro-force-dragging");
    try {
      dom.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is best-effort; document-level pointerup still cleans up.
    }
  }

  function applyDragPosition(): boolean {
    if (!dragPositionDirty) return false;
    dragPositionDirty = false;
    if (!dragId || !dragMoved) return false;
    if (!setRay(latestPointerX, latestPointerY)) return false;
    if (!raycaster.ray.intersectPlane(dragPlane, planeHit)) return false;

    dragTargetWorld.copy(planeHit).add(grabOffset);
    dragTargetLocal.copy(dragTargetWorld);
    if (dragHasParent) dragTargetLocal.applyMatrix4(dragParentInverse);

    const node = nodeById.get(dragId);
    if (!node) return false;

    node.x = node.fx = dragTargetLocal.x;
    node.y = node.fy = dragTargetLocal.y;
    node.z = node.fz = dragTargetLocal.z;
    return true;
  }

  function onPointerMove(e: PointerEvent): void {
    if (!dragId || dragPointerId !== e.pointerId) return;
    const coalesced = e.getCoalescedEvents?.() ?? [];
    const sample = coalesced[coalesced.length - 1] ?? e;
    latestPointerX = sample.clientX;
    latestPointerY = sample.clientY;

    if (!dragMoved) {
      const dx = latestPointerX - dragStartX;
      const dy = latestPointerY - dragStartY;
      if (dx * dx + dy * dy < DRAG_START_DISTANCE_SQ) return;
      dragMoved = true;
    }

    if (e.cancelable) e.preventDefault();
    dragPositionDirty = true;
    wakePhysics();
  }

  function restoreDraggedNode(node: ON): void {
    const fixed = dragInitialFixed;
    if (!fixed || fixed.fx == null) delete node.fx;
    else node.fx = fixed.fx;
    if (!fixed || fixed.fy == null) delete node.fy;
    else node.fy = fixed.fy;
    if (!fixed || fixed.fz == null) delete node.fz;
    else node.fz = fixed.fz;
  }

  function finishDrag(
    e: PointerEvent,
    applyFinalPosition: boolean,
    releaseCapture: boolean
  ): void {
    if (!dragId || dragPointerId !== e.pointerId) return;

    if (applyFinalPosition && dragMoved) {
      latestPointerX = e.clientX;
      latestPointerY = e.clientY;
      dragPositionDirty = true;
      interactionFrames?.flush(performance.now());
    } else {
      interactionFrames?.cancel();
      dragPositionDirty = false;
    }

    const node = nodeById.get(dragId);
    if (node) restoreDraggedNode(node);

    const shouldSettle =
      dragMoved && gravityStrength > 0 && !!physicsSimulation;
    dragId = null;
    dragPointerId = null;
    dragInitialFixed = null;
    dragMoved = false;
    controls.enabled = true;
    clearHoverVisuals();
    mount.classList.remove("orrery-pro-force-dragging");

    if (shouldSettle && physicsSimulation) {
      resetVelocitySettleState();
      physicsSimulation.alphaTarget(0);
      physicsSimulation.alpha(
        Math.max(
          physicsSimulation.alpha(),
          scaledDragAlpha(DRAG_RELEASE_ALPHA)
        )
      );
      resumeAutoRotateAfterPhysics = true;
      scheduleInteractionFrame();
    } else {
      resumeAutoRotateLater();
    }

    if (releaseCapture) {
      try {
        if (dom.hasPointerCapture(e.pointerId)) {
          dom.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Capture may already have been released by the browser.
      }
    }
  }

  const onPointerUp = (e: PointerEvent) => finishDrag(e, true, true);
  const onPointerCancel = (e: PointerEvent) => finishDrag(e, false, true);
  const onLostPointerCapture = (e: PointerEvent) =>
    finishDrag(e, false, false);

  dom.addEventListener("pointerdown", onPointerDown, true);
  dom.addEventListener("pointermove", onPointerMove, { passive: false });
  dom.addEventListener("pointerup", onPointerUp);
  dom.addEventListener("pointercancel", onPointerCancel);
  dom.addEventListener("lostpointercapture", onLostPointerCapture);

  // Stronger repulsion + a link distance gives planet-like spacing. Slightly
  // lower velocity decay leaves a visible but controlled elastic response.
  graph.d3VelocityDecay(0.35);
  const charge = graph.d3Force("charge") as unknown as
    | { strength(s: number): unknown }
    | undefined;
  if (charge) charge.strength(-140);
  const linkForce = graph.d3Force("link") as unknown as
    | { distance(d: number): unknown }
    | undefined;
  if (linkForce) linkForce.distance(60);

  // Backdrop.
  if (options.showNebula) graph.scene().add(makeNebula());
  if (options.showStarfield) graph.scene().add(makeStarfield());
  let haze: THREE.Points | null = null;
  if (options.showHaze) {
    haze = makeHaze();
    graph.scene().add(haze);
  }
  // Highest-degree node = the visual "core" the haze sits on.
  const hub = (data.nodes as unknown as ON[]).reduce(
    (a, b) => (b.deg > a.deg ? b : a),
    (data.nodes as unknown as ON[])[0]
  );
  function syncHazePosition(): void {
    if (
      haze &&
      typeof hub.x === "number" &&
      typeof hub.y === "number" &&
      typeof hub.z === "number"
    ) {
      haze.position.set(hub.x, hub.y, hub.z);
    }
  }

  // The built-in engine is only responsible for the off-screen initial layout.
  // Interaction physics has its own manually stepped frame loop above.
  graph.onEngineStop(() => {
    buildEdges();
    updateAllEdgeGeom();
    syncHazePosition();
    if (pendingFocusId) focusNode(pendingFocusId);
  });

  // UnrealBloomPass tuned so ONLY the bright neon cores bloom.
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(mount.clientWidth || 800, mount.clientHeight || 600),
    options.bloomStrength,
    0.5,
    0.28
  );
  graph.postProcessingComposer().addPass(bloom);
  graph.scene().add(new THREE.AmbientLight(0xffffff, 0.5));

  graph.width(mount.clientWidth || 800);
  graph.height(mount.clientHeight || 600);

  // Pause the render loop whenever the orrery is hidden (background tab, scrolled
  // out of view), so a view left open stops pegging the GPU. Resume when it
  // comes back.
  const visObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      isVisible = e.isIntersecting;
      if (isVisible) {
        graph.resumeAnimation();
        if (interactionNeedsFrame()) scheduleInteractionFrame();
      } else {
        graph.pauseAnimation();
        interactionFrames?.cancel();
      }
    }
  });
  visObserver.observe(mount);

  return {
    resize(width: number, height: number) {
      if (destroyed) return;
      graph.width(width || 800);
      graph.height(height || 600);
    },
    focusNode,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      pendingFocusId = null;
      cancelAutoRotateResume();
      controls.removeEventListener("start", onControlsStart);
      controls.removeEventListener("end", onControlsEnd);
      visObserver.disconnect();
      interactionFrames?.destroy();
      physicsSimulation?.stop();
      dom.removeEventListener("pointerdown", onPointerDown, true);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("pointercancel", onPointerCancel);
      dom.removeEventListener("lostpointercapture", onLostPointerCapture);
      gravitySlider.removeEventListener("input", onGravityInput);
      gravitySlider.removeEventListener("change", onGravityCommit);
      gravityControl.removeEventListener("pointerdown", stopControlPointer);
      gravityControl.remove();
      performancePanel?.remove();
      mount.classList.remove(
        "orrery-pro-node-drag-enabled",
        "orrery-pro-force-dragging",
        "orrery-pro-cursor-pointer"
      );
      if (edgeObj) {
        edgeObj.geometry.dispose();
        (edgeObj.material as THREE.Material).dispose();
      }
      sphereGeo.dispose();
      graph._destructor();
    },
  };
}

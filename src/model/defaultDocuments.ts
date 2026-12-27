/** The documents a new project, emitter, strip or mesh starts from. */

import {
  createEmptyGraph,
  type EditorGraph,
  type GraphConnection,
  type GraphNode,
  type GraphOutputBinding,
} from "../domain/graphModel";
import { GraphKind } from "../domain/nodePalette";
import { DEFAULT_RENDER_HOST, type RenderHost } from "../domain/sinkIdentity";
import { ensureSinks } from "../domain/sinks";
import { STUDIO_SCENE_NAME } from "./assets";
import type { EditorState, EmitterDoc, TimelineState, VfxDoc, VfxMeshDoc } from "./editorState";
import { IDENTITY_TRANSFORM } from "./transform";

/** A fresh document's timeline settings: length in seconds and frame rate. */
export const DEFAULT_TIMELINE: TimelineState = { duration: 5, fps: 30, loop: true };

/** Assembles an authored graph from its authored nodes and bindings, then adds sinks. */
function buildGraph(
  kind: GraphKind,
  nodes: readonly GraphNode[],
  outputBindings: readonly GraphOutputBinding[],
  connections: readonly GraphConnection[] = [],
  host: RenderHost = DEFAULT_RENDER_HOST,
): EditorGraph {
  const base: EditorGraph = {
    ...createEmptyGraph(),
    nodes: Object.fromEntries(nodes.map((node) => [node.id, node])),
    connections,
    outputBindings,
  };
  return ensureSinks(base, kind, host);
}

/**
 * A starter emitter with a visible effect: a lifetime and a sphere spawn volume on the behavior
 * sink, a constant color on albedo, and a burst when the timeline starts.
 */
export function createDefaultEmitter(id: string, name: string): EmitterDoc {
  const renderGraph = buildGraph(
    GraphKind.Render,
    [
      {
        id: "n_albedo",
        type: "constant",
        parameters: { type: "vec4", value: [0.55, 0.68, 0.95, 1] },
        position: { x: 168, y: 96 },
      },
      // A camera-facing rotation => particleTransform makes the default plane a billboard.
      // (The pipeline is geometry-agnostic; billboarding is an explicit node, not a builtin.)
      {
        id: "n_lookat",
        type: "look-at-camera",
        parameters: { roll: 0 },
        position: { x: 168, y: 264 },
      },
      {
        id: "n_transform",
        type: "compose-transform",
        parameters: { position: [0, 0, 0], scale: [1, 1, 1] },
        position: { x: 408, y: 264 },
      },
    ],
    [
      { slot: "albedo", from: { nodeId: "n_albedo", socketKey: "out" } },
      { slot: "particleTransform", from: { nodeId: "n_transform", socketKey: "out" } },
    ],
    [
      {
        id: "c_lookat_transform",
        from: { nodeId: "n_lookat", socketKey: "out" },
        to: { nodeId: "n_transform", socketKey: "rotation" },
      },
    ],
  );

  const behaviorGraph = buildGraph(
    GraphKind.Behavior,
    [
      {
        id: "n_pos",
        type: "random-sphere-point",
        parameters: { radius: 1.5, center: [0, 0, 0], surfaceOnly: false },
        position: { x: 168, y: 72 },
      },
      {
        id: "n_life",
        type: "lifetime",
        parameters: { min: 2, max: 2 },
        position: { x: 168, y: 264 },
      },
    ],
    [
      { slot: "lifetime", from: { nodeId: "n_life", socketKey: "value" }, phase: "spawn" },
      { slot: "position", from: { nodeId: "n_pos", socketKey: "position" }, phase: "spawn" },
    ],
  );

  return {
    id,
    name,
    renderGraph,
    behaviorGraph,
    tracks: [],
    events: [{ id: "event_1", kind: "burst", time: 0, count: 32 }],
    reactions: [],
    transform: IDENTITY_TRANSFORM,
    transformTracks: [],
    liveChannels: [],
    liveParams: [],
  };
}

/**
 * The trail graph an emitter starts with when its trail is turned on: a flat color on the surface
 * sink, the ribbon width and history left at the sink's defaults.
 */
export function createDefaultTrailGraph(): EditorGraph {
  return buildGraph(
    GraphKind.Render,
    [
      {
        id: "n_trail_albedo",
        type: "constant",
        parameters: { type: "vec4", value: [0.55, 0.68, 0.95, 0.6] },
        position: { x: 168, y: 96 },
      },
    ],
    [{ slot: "albedo", from: { nodeId: "n_trail_albedo", socketKey: "out" } }],
    [],
    "trail",
  );
}

/**
 * The ribbon graph an emitter starts with when its ribbon is turned on: a flat color on the
 * surface sink, the width and UV left at the sink's defaults.
 */
export function createDefaultRibbonGraph(): EditorGraph {
  return buildGraph(
    GraphKind.Render,
    [
      {
        id: "n_ribbon_albedo",
        type: "constant",
        parameters: { type: "vec4", value: [0.95, 0.68, 0.4, 0.6] },
        position: { x: 168, y: 96 },
      },
    ],
    [{ slot: "albedo", from: { nodeId: "n_ribbon_albedo", socketKey: "out" } }],
    [],
    "ribbon",
  );
}

/** A fresh VFX group: identity transform, no animation - the container every emitter sits under. */
export function createDefaultVfx(id: string): VfxDoc {
  return { id, transform: IDENTITY_TRANSFORM, transformTracks: [] };
}

/** An emitter with only the sink nodes, nothing wired and no events. */
export function createEmptyEmitter(id: string, name: string): EmitterDoc {
  return {
    id,
    name,
    renderGraph: buildGraph(GraphKind.Render, [], []),
    behaviorGraph: buildGraph(GraphKind.Behavior, [], []),
    tracks: [],
    events: [],
    reactions: [],
    transform: IDENTITY_TRANSFORM,
    transformTracks: [],
    liveChannels: [],
    liveParams: [],
  };
}

/** A starter mesh: a plane with a constant color on albedo, no behavior graph and no events. */
export function createDefaultVfxMesh(id: string, name: string): VfxMeshDoc {
  // A mesh material projects from the graph's transform outputs, never from the object's own
  // matrix, so the world matrix is wired in from the start: the mesh then follows its transform,
  // its keyframes and the effect's placement in the host scene.
  const renderGraph = buildGraph(
    GraphKind.Render,
    [
      {
        id: "n_albedo",
        type: "constant",
        parameters: { type: "vec4", value: [0.82, 0.82, 0.86, 1] },
        position: { x: 168, y: 120 },
      },
      {
        id: "n_world",
        type: "world-matrix",
        parameters: {},
        position: { x: 168, y: 312 },
      },
    ],
    [
      { slot: "albedo", from: { nodeId: "n_albedo", socketKey: "out" } },
      { slot: "vertexTransform", from: { nodeId: "n_world", socketKey: "out" } },
    ],
    [],
    "mesh",
  );
  return {
    id,
    name,
    renderGraph,
    tracks: [],
    transform: IDENTITY_TRANSFORM,
    transformTracks: [],
    liveChannels: [],
    liveParams: [],
  };
}

/** A blank document: a VFX group holding one empty emitter, which is the active one. No meshes. */
export function createInitialState(): EditorState {
  const emitter = createEmptyEmitter("emitter_1", "Emitter");
  return {
    source: {
      name: "",
      scene: {
        vfx: createDefaultVfx("vfx_1"),
        emitters: [emitter],
        activeEmitterId: emitter.id,
        meshes: [],
        activeGraphKind: "emitter",
      },
      assets: [],
      environments: [],
      activeEnvironmentName: undefined,
      scenes: [],
      activeSceneName: STUDIO_SCENE_NAME,
      meshAssets: [],
      volumeAssets: [],
      palette: [],
      timeline: DEFAULT_TIMELINE,
    },
    derived: {},
  };
}

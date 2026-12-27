/**
 * Turns whatever `loadSource()` returns (a valid document, or corrupt/absent storage) into a valid
 * {@link EditorState}, defaulting every missing or malformed field so a garbled localStorage entry
 * can never crash startup - it falls back to a fresh document instead.
 */

import { createEmptyGraph, type EditorGraph, type GraphNode } from "../domain/graphModel";
import {
  DEFAULT_RENDER_HOST,
  GraphKind,
  metaForNode,
  NON_STRIP_SURFACE_SLOTS,
  PARTICLE_ONLY_SURFACE_SLOTS,
  type RenderHost,
  type StripHost,
} from "../domain/nodePalette";
import { withValidReactions } from "../domain/reactions";
import { ensureSinks } from "../domain/sinks";
import { readSpriteSheetSettings } from "../domain/spriteSheet";
import { isSceneName, type SceneAsset, STUDIO_SCENE_NAME } from "../model/assets";
import {
  seedIdentifierCounterFromRawSource,
  seedIdentifierCounterFromSource,
} from "../model/commands/documentIdentifiers";
import { createDefaultVfx } from "../model/defaultDocuments";
import {
  type EditorState,
  type EmitterDoc,
  emitterGraphs,
  type EntityMinQuality,
  meshGraphs,
  type SourceState,
  type VfxDoc,
  type VfxMeshDoc,
} from "../model/editorState";
import { withDeclaredTimelineValues } from "../model/timelineValues";
import { asOptionalString, isRecord } from "../util/guards";
import {
  normalizeAssets,
  normalizeFileAssets,
  normalizeMeshAssets,
  normalizePalette,
  normalizeScenes,
  normalizeVolumeAssets,
} from "./loadAssets";
import {
  normalizeEvents,
  normalizeLiveChannels,
  normalizeLiveParams,
  normalizeReactions,
  normalizeTimeline,
  normalizeTracks,
  normalizeTransform,
  normalizeTransformTracks,
} from "./loadTimeline";
import { hydrateSource, loadSource } from "./localStore";
import { decodeSourcePayloads } from "./payloadCodec";
import type { LoadedPreset } from "./presets";
import {
  isNewerProject,
  type StoredProject,
  unwrapProject,
  upgradeProject,
} from "./projectEnvelope";

/** The state the editor starts with, and the preset it was loaded from when nothing valid was in
 *  storage. */
export interface InitialState {
  readonly state: EditorState;
  readonly preset: LoadedPreset | undefined;
}

/** `loadFallback` is called (and awaited) only when nothing valid is in storage, so a returning
 *  user with an existing document never pays for it. */
export async function loadInitialState(
  loadFallback: () => Promise<LoadedPreset>,
): Promise<InitialState> {
  const restored = await restoreSource();
  if (restored !== undefined) {
    return startingWith(restored, undefined);
  }
  const preset = await loadFallback();
  return startingWith(preset.source, preset);
}

function startingWith(source: SourceState, preset: LoadedPreset | undefined): InitialState {
  seedIdentifierCounterFromSource(source);
  return { state: { source, derived: {} }, preset };
}

/** The persisted document, defended down to a valid source, or `undefined` to start fresh. */
async function restoreSource(): Promise<SourceState | undefined> {
  try {
    const stored = unwrapProject(loadSource());
    if (isNewerProject(stored)) {
      // Unlike a file, refusing it would lose it: the next autosave writes over it.
      console.warn(
        `The saved document is from a later editor (${stored.editor ?? "unknown"}); keeping what this one reads`,
      );
    }
    const normalized = await readStoredSource(stored);
    return normalized === undefined ? undefined : await hydrateSource(normalized);
  } catch (error) {
    // Filling the asset payloads back in can still throw: start fresh rather than brick the editor.
    console.warn("Discarding an unreadable saved document; starting fresh", error);
    return undefined;
  }
}

/** The valid source a stored project holds, upgraded to the current format with its payloads
 *  decoded, or `undefined` - also when an upgrade step or the normalization throws on a damaged
 *  body. */
export async function readStoredSource(stored: StoredProject): Promise<SourceState | undefined> {
  try {
    const body = await decodeSourcePayloads(upgradeProject(stored));
    // Seed from the raw body *before* normalizing: normalization can itself backfill a missing id
    // (see seedIdentifierCounterFromRawSource's doc), so seeding only afterward is too late.
    seedIdentifierCounterFromRawSource(body);
    return normalizeSource(body);
  } catch (error) {
    console.warn("A stored project failed to load", error);
    return undefined;
  }
}

/** Guarantees a persisted graph's structural containers so a missing/non-object field can't crash
 *  {@link ensureSinks}. Node/connection *contents* are trusted as-is - a bad one is a graph error. */
function normalizeGraph(
  raw: unknown,
  kind: GraphKind,
  host: RenderHost = DEFAULT_RENDER_HOST,
): EditorGraph {
  const empty = createEmptyGraph();
  const record = isRecord(raw) ? raw : {};
  const graph: EditorGraph = {
    nodes: isRecord(record["nodes"]) ? (record["nodes"] as EditorGraph["nodes"]) : empty.nodes,
    connections: Array.isArray(record["connections"])
      ? (record["connections"] as EditorGraph["connections"])
      : empty.connections,
    outputBindings: Array.isArray(record["outputBindings"])
      ? (record["outputBindings"] as EditorGraph["outputBindings"])
      : empty.outputBindings,
    attributes: Array.isArray(record["attributes"])
      ? (record["attributes"] as EditorGraph["attributes"])
      : empty.attributes,
    comments: Array.isArray(record["comments"])
      ? (record["comments"] as EditorGraph["comments"])
      : empty.comments,
  };
  return withDefaultParameters(ensureSinks(graph, kind, host), kind, host);
}

/** The graph with every parameter its nodes' schemas declare and a node lacks set to its default,
 *  so a parameter added after the project was saved reads and shows as that default. */
function withDefaultParameters(graph: EditorGraph, kind: GraphKind, host: RenderHost): EditorGraph {
  let nodes: Record<string, GraphNode> | undefined;
  for (const [id, node] of Object.entries(graph.nodes)) {
    if (!isRecord(node) || !isRecord(node.parameters)) {
      continue;
    }
    const metadata = metaForNode(kind, node, graph.attributes, host);
    if (metadata === undefined) {
      continue;
    }
    const missing = Object.entries(metadata.params).filter(([key]) => !(key in node.parameters));
    if (missing.length === 0) {
      continue;
    }
    nodes ??= { ...graph.nodes };
    nodes[id] = {
      ...node,
      parameters: {
        ...node.parameters,
        ...Object.fromEntries(missing.map(([key, parameter]) => [key, parameter.default])),
      },
    };
  }
  return nodes === undefined ? graph : { ...graph, nodes };
}

/** Normalizes a persisted document to the current source shape; anything unrecognized (not a
 *  scene, or a scene with no valid emitter) returns `undefined`, so the caller starts fresh. */
export function normalizeSource(raw: unknown): SourceState | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const scene = raw["scene"];
  if (!isRecord(scene)) {
    return undefined;
  }
  const rawEmitters = Array.isArray(scene["emitters"]) ? scene["emitters"] : [];
  // Reactions last, across the whole scene: a source must survive, and none may close a cycle.
  const emitters = withValidReactions(
    rawEmitters
      .map(normalizeEmitter)
      .filter((emitter): emitter is EmitterDoc => emitter !== undefined),
  );
  const meshes = normalizeMeshes(scene["meshes"]);
  // An effect may be meshes only, but not nothing at all.
  if (emitters.length === 0 && meshes.length === 0) {
    return undefined;
  }
  const active = emitters.find((emitter) => emitter.id === scene["activeEmitterId"]);
  const activeMesh = meshes.find((mesh) => mesh.id === scene["activeMeshId"]);
  const activeMeshId = activeMesh?.id ?? meshes[0]?.id;
  // The graph editor targets a mesh when it was persisted as such AND a mesh survives, or when no
  // emitter does; a dangling "vfxMesh" (all meshes dropped) falls back to the active emitter.
  const activeGraphKind =
    activeMeshId !== undefined && (scene["activeGraphKind"] === "vfxMesh" || emitters.length === 0)
      ? "vfxMesh"
      : "emitter";
  const scenes = normalizeScenes(raw["scenes"]);
  return {
    name: typeof raw["name"] === "string" ? raw["name"] : "",
    ...(raw["sharedPrograms"] === true ? { sharedPrograms: true } : {}),
    ...(raw["webgl2Only"] === true ? { webgl2Only: true } : {}),
    scene: {
      vfx: normalizeVfx(scene["vfx"]),
      emitters,
      activeEmitterId: active?.id ?? emitters[0]?.id,
      meshes,
      // A scene may hold zero meshes, so `activeMeshId` stays undefined when none survive; otherwise
      // it falls to the first surviving mesh if the persisted active id has gone stale.
      activeMeshId,
      activeGraphKind,
    },
    assets: normalizeAssets(raw["assets"]),
    environments: normalizeFileAssets(raw["environments"]),
    activeEnvironmentName: asOptionalString(raw["activeEnvironmentName"]),
    scenes,
    activeSceneName: normalizeActiveSceneName(raw["activeSceneName"], scenes),
    meshAssets: normalizeMeshAssets(raw["meshAssets"]),
    volumeAssets: normalizeVolumeAssets(raw["volumeAssets"]),
    palette: normalizePalette(raw["palette"]),
    timeline: normalizeTimeline(raw["timeline"]),
    ...normalizeSpriteSheet(raw["spriteSheet"]),
  };
}

/** The sprite sheet settings when all of them are sound, else none. */
function normalizeSpriteSheet(raw: unknown): Pick<SourceState, "spriteSheet"> {
  const spriteSheet = readSpriteSheetSettings(raw);
  return spriteSheet === undefined ? {} : { spriteSheet };
}

function normalizeMeshes(raw: unknown): readonly VfxMeshDoc[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map(normalizeVfxMesh).filter((mesh): mesh is VfxMeshDoc => mesh !== undefined);
}

/** Drops mesh render-graph bindings to a particle-only surface slot (e.g. `particleTransform`): a
 *  mesh has no such target output, so a stale binding would fail to compile. */
function pruneParticleOnlyBindings(graph: EditorGraph): EditorGraph {
  const kept = graph.outputBindings.filter(
    (binding) => !PARTICLE_ONLY_SURFACE_SLOTS.has(binding.slot),
  );
  return kept.length === graph.outputBindings.length ? graph : { ...graph, outputBindings: kept };
}

/** Drops strip-graph bindings to a slot the strip targets lack (the particle transforms). */
function pruneNonStripBindings(graph: EditorGraph): EditorGraph {
  const kept = graph.outputBindings.filter((binding) => !NON_STRIP_SURFACE_SLOTS.has(binding.slot));
  return kept.length === graph.outputBindings.length ? graph : { ...graph, outputBindings: kept };
}

/** A persisted trail or ribbon graph: normalized on its host, minus what a strip has no place for. */
function normalizeStripGraph(raw: unknown, host: StripHost): EditorGraph {
  return pruneNonStripBindings(normalizeGraph(raw, GraphKind.Render, host));
}

function normalizeVfxMesh(value: unknown): VfxMeshDoc | undefined {
  if (!isRecord(value) || typeof value["id"] !== "string") {
    return undefined;
  }
  const name = value["name"];
  const mesh: VfxMeshDoc = {
    id: value["id"],
    name: typeof name === "string" && name.trim() !== "" ? name : "Mesh",
    renderGraph: pruneParticleOnlyBindings(
      normalizeGraph(value["renderGraph"], GraphKind.Render, "mesh"),
    ),
    tracks: normalizeTracks(value["tracks"]),
    transform: normalizeTransform(value["transform"]),
    transformTracks: normalizeTransformTracks(value["transformTracks"]),
    liveChannels: normalizeLiveChannels(value["liveChannels"]),
    liveParams: normalizeLiveParams(value["liveParams"]),
    // Omitted (not `false`) when not hidden, so a document saved before mute existed round-trips
    // byte-for-byte and `exactOptionalPropertyTypes` never sees an explicit `undefined` assignment.
    ...(value["hidden"] === true ? { hidden: true } : {}),
    ...normalizeMinQuality(value["minQuality"]),
  };
  return withDeclaredTimelineValues(mesh, meshGraphs(mesh));
}

/** The active scene's name when a built-in or an uploaded scene has it, else the studio. */
function normalizeActiveSceneName(raw: unknown, scenes: readonly SceneAsset[]): string {
  return typeof raw === "string" && isSceneName(raw, scenes) ? raw : STUDIO_SCENE_NAME;
}

function normalizeEmitter(value: unknown): EmitterDoc | undefined {
  if (!isRecord(value) || typeof value["id"] !== "string") {
    return undefined;
  }
  const name = value["name"];
  const emitter: EmitterDoc = {
    id: value["id"],
    name: typeof name === "string" && name.trim() !== "" ? name : "Emitter",
    renderGraph: normalizeGraph(value["renderGraph"], GraphKind.Render),
    behaviorGraph: normalizeGraph(value["behaviorGraph"], GraphKind.Behavior),
    // Omitted when the emitter has no trail or ribbon, like `hidden` below.
    ...(isRecord(value["trailGraph"])
      ? { trailGraph: normalizeStripGraph(value["trailGraph"], "trail") }
      : {}),
    ...(isRecord(value["ribbonGraph"])
      ? { ribbonGraph: normalizeStripGraph(value["ribbonGraph"], "ribbon") }
      : {}),
    tracks: normalizeTracks(value["tracks"]),
    events: normalizeEvents(value["events"]),
    reactions: normalizeReactions(value["reactions"]),
    transform: normalizeTransform(value["transform"]),
    transformTracks: normalizeTransformTracks(value["transformTracks"]),
    liveChannels: normalizeLiveChannels(value["liveChannels"]),
    liveParams: normalizeLiveParams(value["liveParams"]),
    ...(value["liveEvents"] === true ? { liveEvents: true } : {}),
    // See normalizeVfxMesh: omitted (not `false`) when not hidden, for a byte-for-byte round-trip.
    ...(value["hidden"] === true ? { hidden: true } : {}),
    ...normalizeMinQuality(value["minQuality"]),
  };
  return withDeclaredTimelineValues(emitter, emitterGraphs(emitter));
}

/** An entity's `minQuality` field: omitted for every level, an unknown value included. */
function normalizeMinQuality(value: unknown): { readonly minQuality?: EntityMinQuality } {
  return value === "medium" || value === "high" ? { minQuality: value } : {};
}

/** Restores the VFX group; a missing one gets the default. */
function normalizeVfx(raw: unknown): VfxDoc {
  if (!isRecord(raw) || typeof raw["id"] !== "string") {
    return createDefaultVfx("vfx_1");
  }
  return {
    id: raw["id"],
    transform: normalizeTransform(raw["transform"]),
    transformTracks: normalizeTransformTracks(raw["transformTracks"]),
  };
}

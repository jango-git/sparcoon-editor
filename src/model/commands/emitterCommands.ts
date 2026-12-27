/** Emitter edits. Add, remove, move and select are structural, rename is a view edit. */

import type { FXQualityLevel } from "sparcoon";

import type { EditorGraph, GraphNode } from "../../domain/graphModel";
import { isSink } from "../../domain/sinks";
import {
  createDefaultEmitter,
  createDefaultRibbonGraph,
  createDefaultTrailGraph,
} from "../defaultDocuments";
import { canRemoveObject, type EmitterDoc, emitterGraphs, withMinQuality } from "../editorState";
import { type StripName, stripSlot } from "../graphSlots";
import type { Store } from "../store";
import { withDeclaredTimelineValues } from "../timelineValues";
import { nextIdentifier } from "./identifier";
import { commitScene, uniqueName } from "./sceneObjects.Internal";

/**
 * Re-mints every node/connection/comment id in `graph` (sinks keep their fixed ids), remapping
 * refs - a fresh emitter reuses the default template, so without this its ids (`n_albedo`, ...) would collide.
 */
export function withFreshIds(graph: EditorGraph): EditorGraph {
  const idMap = new Map<string, string>();
  const nodes: Record<string, GraphNode> = {};
  for (const node of Object.values(graph.nodes)) {
    const id = isSink(node) ? node.id : nextIdentifier("node");
    idMap.set(node.id, id);
    nodes[id] = { ...node, id };
  }
  const remap = (nodeId: string): string => idMap.get(nodeId) ?? nodeId;
  return {
    ...graph,
    nodes,
    connections: graph.connections.map((connection) => ({
      ...connection,
      id: nextIdentifier("conn"),
      from: { ...connection.from, nodeId: remap(connection.from.nodeId) },
      to: { ...connection.to, nodeId: remap(connection.to.nodeId) },
    })),
    outputBindings: graph.outputBindings.map((binding) => ({
      ...binding,
      from: { ...binding.from, nodeId: remap(binding.from.nodeId) },
    })),
    comments: graph.comments.map((comment) => ({ ...comment, id: nextIdentifier("comment") })),
  };
}

/**
 * Adds a fresh emitter (seeded with the default visible effect, its own freshly-minted node
 * ids) to the end of the scene and makes it the active one. Returns the new emitter's id.
 */
export function addEmitter(store: Store): string {
  const scene = store.getSource().scene;
  const id = nextIdentifier("emitter");
  const seed = createDefaultEmitter(id, uniqueName("Emitter", scene.emitters));
  const emitter: EmitterDoc = {
    ...seed,
    renderGraph: withFreshIds(seed.renderGraph),
    behaviorGraph: withFreshIds(seed.behaviorGraph),
    // The seed's default event carries a literal id; re-mint it so emitters never share one.
    events: seed.events.map((event) => ({ ...event, id: nextIdentifier("event") })),
  };
  commitScene(
    store,
    {
      ...scene,
      emitters: [...scene.emitters, emitter],
      activeEmitterId: id,
      activeGraphKind: "emitter",
    },
    "structural",
  );
  return id;
}

/**
 * Removes emitter `id` (no-op if it is the scene's last object, or unknown) - an effect of meshes
 * only is fine. If it was active, selection falls to its neighbour (the previous emitter, or the new
 * head if it was first); with no emitter left, the graph editor moves to a mesh.
 */
export function removeEmitter(store: Store, id: string): void {
  const scene = store.getSource().scene;
  if (!canRemoveObject(scene)) {
    return;
  }
  const index = scene.emitters.findIndex((emitter) => emitter.id === id);
  if (index === -1) {
    return;
  }
  // Reactions to its particles' deaths go with it.
  const emitters = scene.emitters
    .filter((emitter) => emitter.id !== id)
    .map((emitter) =>
      emitter.reactions.some((reaction) => reaction.source === id)
        ? { ...emitter, reactions: emitter.reactions.filter((r) => r.source !== id) }
        : emitter,
    );
  const activeEmitterId =
    scene.activeEmitterId === id ? (emitters[index - 1] ?? emitters[0])?.id : scene.activeEmitterId;
  const next = { ...scene, emitters, activeEmitterId };
  commitScene(
    store,
    activeEmitterId === undefined
      ? {
          ...next,
          activeMeshId: scene.activeMeshId ?? scene.meshes[0]?.id,
          activeGraphKind: "vfxMesh",
        }
      : next,
    "structural",
  );
}

/**
 * Moves emitter `id` to `index` among the emitters, the others keeping their order. Emitters are
 * drawn in this order, the first one under the rest. No-op if unknown or already there.
 */
export function moveEmitter(store: Store, id: string, index: number): void {
  const scene = store.getSource().scene;
  const moved = scene.emitters.find((emitter) => emitter.id === id);
  if (moved === undefined) {
    return;
  }
  const emitters = scene.emitters.filter((emitter) => emitter !== moved);
  emitters.splice(index, 0, moved);
  if (emitters.every((emitter, position) => emitter === scene.emitters[position])) {
    return;
  }
  commitScene(store, { ...scene, emitters }, "structural");
}

/**
 * Toggles emitter `id`'s outline/preview visibility. Editor-only (never reaches the TS export),
 * so it commits as a view edit; {@link SceneEmitters.applySceneTransforms} applies it. No-op if unknown.
 */
export function toggleEmitterHidden(store: Store, id: string): void {
  const scene = store.getSource().scene;
  if (!scene.emitters.some((emitter) => emitter.id === id)) {
    return;
  }
  commitScene(
    store,
    {
      ...scene,
      emitters: scene.emitters.map((emitter) =>
        emitter.id === id ? { ...emitter, hidden: emitter.hidden !== true } : emitter,
      ),
    },
    "view",
  );
}

/**
 * Shows emitter `id` from quality `level` on (see `EntityMinQuality`). A view edit: the preview
 * applies it in place, nothing recompiles. No-op if unknown or unchanged.
 */
export function setEmitterMinQuality(store: Store, id: string, level: FXQualityLevel): void {
  const scene = store.getSource().scene;
  const emitter = scene.emitters.find((candidate) => candidate.id === id);
  if (emitter === undefined || (emitter.minQuality ?? "low") === level) {
    return;
  }
  commitScene(
    store,
    {
      ...scene,
      emitters: scene.emitters.map((candidate) =>
        candidate.id === id ? withMinQuality(candidate, level) : candidate,
      ),
    },
    "view",
  );
}

/** The graph each strip starts with when it is turned on. */
const DEFAULT_STRIP_GRAPHS: Readonly<Record<StripName, () => EditorGraph>> = {
  trail: createDefaultTrailGraph,
  ribbon: createDefaultRibbonGraph,
};

/**
 * Turns emitter `id`'s trail or ribbon (`strip`) on (seeded with its default graph) or off (its
 * graph is dropped - an undo brings it back). Structural: the preview rebuilds the strip. No-op if
 * unknown or already in that state.
 */
export function setEmitterStrip(
  store: Store,
  id: string,
  strip: StripName,
  enabled: boolean,
): void {
  const slot = stripSlot(strip);
  const scene = store.getSource().scene;
  const emitter = scene.emitters.find((candidate) => candidate.id === id);
  if (emitter === undefined || (emitter[slot] !== undefined) === enabled) {
    return;
  }
  commitScene(
    store,
    {
      ...scene,
      emitters: scene.emitters.map((candidate) => {
        if (candidate.id !== id) {
          return candidate;
        }
        if (enabled) {
          return { ...candidate, [slot]: withFreshIds(DEFAULT_STRIP_GRAPHS[strip]()) };
        }
        const { [slot]: removed, ...rest } = candidate;
        void removed;
        // The strip's Timeline Values go with it, unless another graph declares the same name.
        return withDeclaredTimelineValues(rest, emitterGraphs(rest));
      }),
    },
    "structural",
  );
}

/** Makes emitter `id` the active graph owner. No-op if already active or unknown. */
export function selectEmitter(store: Store, id: string): void {
  const scene = store.getSource().scene;
  const alreadyActive = scene.activeEmitterId === id && scene.activeGraphKind === "emitter";
  if (alreadyActive || !scene.emitters.some((emitter) => emitter.id === id)) {
    return;
  }
  commitScene(store, { ...scene, activeEmitterId: id, activeGraphKind: "emitter" }, "structural");
}

/** Renames emitter `id`. A blank name is a no-op. */
export function renameEmitter(store: Store, id: string, name: string): void {
  const trimmed = name.trim();
  const scene = store.getSource().scene;
  if (trimmed === "" || !scene.emitters.some((emitter) => emitter.id === id)) {
    return;
  }
  commitScene(
    store,
    {
      ...scene,
      emitters: scene.emitters.map((emitter) =>
        emitter.id === id ? { ...emitter, name: trimmed } : emitter,
      ),
    },
    "view",
  );
}

/**
 * One owner's graph as the agent edits it. The handle holds only the address (owner id + graph
 * name) and re-resolves it on every call. Every write first focuses the owner, because the model's
 * graph commands edit the active owner (it is the same thing a click on the object does).
 */

import { assetPicksOf, pickedAssetNames } from "../domain/assetPicks";
import type { AttributeTypeName, EditorGraph, GraphPosition } from "../domain/graphModel";
import type { FXNodeMeta } from "../domain/nodePalette";
import {
  ATTRIBUTE_TYPES,
  isMeshExcludedRenderNode,
  isSinkType,
  isStripExcludedRenderNode,
  isStripHost,
  metaFor,
} from "../domain/nodePalette";
import { graphSignals } from "../domain/sinkMeta";
import { FX_ASSET_KINDS } from "../engine/core/nodes/FXAssetKind";
import {
  addAttribute,
  addCatalogNode,
  addSignal,
  connectSockets,
  disconnectInput,
  moveNodes,
  removeAttribute,
  removeNode,
  removeSignal,
  renameSignal,
  replaceNodeParams,
  updateNodeParams,
} from "../model/commands";
import type { SourceState } from "../model/editorState";
import { libraryAssetNames } from "../model/selectors";
import type { Store } from "../model/store";
import {
  focusOwner,
  type GraphTarget,
  parseGraphName,
  resolveGraph,
  targetGraph,
} from "./address.Internal";
import { copyPlainData, requireFiniteNumber, requireKnownKeys } from "./arguments.Internal";
import { describeNodeType, type NodeTypeInfo } from "./catalog";
import { AgentError } from "./errors";
import {
  placedNodeMeta,
  requireNode,
  requireParameterKeys,
  requireSocket,
} from "./references.Internal";
import type { EditSession } from "./transaction.Internal";
import { type GraphName, type GraphView, graphView, type SocketAddress } from "./views";

export interface AddNodeOptions {
  readonly params?: Readonly<Record<string, unknown>>;
  /** Graph-space position; omitted, the node is stacked below the graph's existing nodes. */
  readonly position?: GraphPosition;
}

export interface GraphHandle {
  get(): GraphView;
  /** A placed node's sockets and parameters as they are right now (sink slots, attribute slots). */
  describeNode(nodeId: string): NodeTypeInfo;
  /** Adds a node of a catalog type with its default parameters, then `params`. Returns its id. */
  addNode(type: string, options?: AddNodeOptions): string;
  removeNode(nodeId: string): void;
  /**
   * Sets parameters on a node and returns its id. Choosing a `custom-attribute` node's attribute
   * replaces the node (edges kept), so the returned id can differ from `nodeId`; pass the
   * attribute's `name` and `type` together, as the canvas's attribute picker does. Picking a
   * volume for an `sdf-sample` also sets its box and distance encoding from the volume's bake,
   * unless the patch sets them too. A mesh point node's `attributes` lists the vertex attributes it
   * gives, `{ name, type }` as `assets.list()` shows them of its mesh: each adds an output of its
   * name, and one left out of the list takes its wires with it. The patch is checked against the
   * node as it reshapes it, so a surface sink's `geometry: "variants"` and its `variants` list go in
   * one call.
   */
  setParams(nodeId: string, patch: Readonly<Record<string, unknown>>): string;
  moveNodes(
    moves: readonly { readonly id: string; readonly x: number; readonly y: number }[],
  ): void;
  /** Wires an output into an input, replacing what fed it. Sink inputs are the graph's outputs. */
  connect(from: SocketAddress, to: SocketAddress): void;
  /** Breaks the wire feeding an input (no-op when nothing feeds it). */
  disconnect(to: SocketAddress): void;
  /** Declares a per-particle attribute (behavior graph only). */
  addAttribute(name: string, type: AttributeTypeName): void;
  removeAttribute(name: string): void;
  /**
   * Declares a signal (behavior graph only): Update gains a `signal:<name>` input, and a particle
   * raises the signal on each update where that input is above 0.5. Reactions of other emitters
   * fire on it with `on: { signal: name }`.
   */
  addSignal(name: string): void;
  /** Renames a signal, and the reactions on it with it. */
  renameSignal(oldName: string, newName: string): void;
  /** Removes a signal and the wire raising it. Reactions on it stay and never fire. */
  removeSignal(name: string): void;
}

/** Vertical spacing between auto-placed nodes, in graph units. */
const AUTO_PLACE_STEP = 192;
const AUTO_PLACE_ORIGIN: GraphPosition = { x: 168, y: 72 };

/** Below the lowest non-sink node, in the column of the leftmost one. */
function autoPosition(graph: EditorGraph): GraphPosition {
  const placed = Object.values(graph.nodes).filter((node) => !isSinkType(node.type));
  if (placed.length === 0) {
    return AUTO_PLACE_ORIGIN;
  }
  return {
    x: Math.min(...placed.map((node) => node.position.x)),
    y: Math.max(...placed.map((node) => node.position.y)) + AUTO_PLACE_STEP,
  };
}

function requirePosition(position: GraphPosition): GraphPosition {
  return {
    x: requireFiniteNumber("position.x", position.x),
    y: requireFiniteNumber("position.y", position.y),
  };
}

export function createGraphHandle(
  session: EditSession,
  ownerId: string,
  graphName: string,
): GraphHandle {
  const graph: GraphName = parseGraphName(graphName);
  // Fail fast on a bad address; every call still re-resolves (the owner may go away later).
  resolveGraph(session.source(), ownerId, graph);

  const requireBehavior = (what = "Attributes"): void => {
    if (graph !== "behavior") {
      throw new AgentError("invalid_argument", `${what} live on the behavior graph.`);
    }
  };
  const requireSignal = (store: Store, name: string): GraphTarget => {
    requireBehavior("Signals");
    const target = resolveGraph(store.getSource(), ownerId, graph);
    if (!graphSignals(targetGraph(store.getSource(), target)).includes(name)) {
      throw new AgentError("not_found", `No signal "${name}" on this graph.`);
    }
    focusOwner(store, target.owner);
    return target;
  };

  return {
    get: () => graphView(session.source(), resolveGraph(session.source(), ownerId, graph)),

    describeNode: (nodeId): NodeTypeInfo => {
      const source = session.source();
      const target = resolveGraph(source, ownerId, graph);
      const authored = targetGraph(source, target);
      return describeNodeType(
        placedNodeMeta(source, target, authored, requireNode(authored, nodeId)),
      );
    },

    addNode: (type, options = {}) =>
      session.mutate((store) => {
        const target = resolveGraph(store.getSource(), ownerId, graph);
        const metadata = metaFor(target.kind, type);
        if (metadata === undefined) {
          throw new AgentError("not_found", `No node type "${type}" in the ${graph} graph.`);
        }
        if (target.host === "mesh" && isMeshExcludedRenderNode(metadata)) {
          throw new AgentError("invalid_argument", `Node type "${type}" needs a particle host.`);
        }
        if (isStripHost(target.host) && isStripExcludedRenderNode(metadata)) {
          throw new AgentError(
            "invalid_argument",
            `Node type "${type}" reads a surface normal, which a ${target.host} does not have.`,
          );
        }
        requireKnownKeys("options", options, ["params", "position"]);
        const params = copyPlainData("params", options.params ?? {});
        const position =
          options.position !== undefined
            ? requirePosition(options.position)
            : autoPosition(targetGraph(store.getSource(), target));
        requireParameterKeys(metadata, params);
        requireAssets(store.getSource(), metadata, params);
        focusOwner(store, target.owner);
        const id = addCatalogNode(store, target.slot, type, position);
        if (id === undefined) {
          throw new AgentError("rejected", `Node type "${type}" could not be added.`);
        }
        // A node created in this same transaction never reached the engine under its id, so even
        // an attribute choice can be set in place here.
        updateNodeParams(store, target.slot, id, params);
        return id;
      }),

    removeNode: (nodeId) =>
      session.mutate((store) => {
        const target = resolveGraph(store.getSource(), ownerId, graph);
        const node = requireNode(targetGraph(store.getSource(), target), nodeId);
        if (isSinkType(node.type)) {
          throw new AgentError("rejected", `Node "${nodeId}" is a sink and cannot be removed.`);
        }
        focusOwner(store, target.owner);
        removeNode(store, target.slot, nodeId);
      }),

    setParams: (nodeId, requested) =>
      session.mutate((store) => {
        const patch = copyPlainData("patch", requested);
        const source = store.getSource();
        const target = resolveGraph(source, ownerId, graph);
        const authored = targetGraph(source, target);
        const node = requireNode(authored, nodeId);
        const metadata = placedNodeMeta(source, target, authored, node);
        const patched = placedNodeMeta(source, target, authored, {
          ...node,
          parameters: { ...node.parameters, ...patch },
        });
        requireParameterKeys(patched, patch);
        requireAssets(source, patched, patch);
        focusOwner(store, target.owner);
        // Same policy as the canvas's attribute picker: the attribute choice can't change under a
        // stable id, so it replaces the node - for an inherited attribute, its source and type too.
        const pickers = (metadata.customParams ?? []).filter(
          (parameter) => parameter.kind === "attribute-name" || parameter.kind === "inherit-source",
        );
        const attributeKeys = [
          ...pickers.map((parameter) => parameter.key),
          ...(pickers.some((parameter) => parameter.kind === "inherit-source")
            ? Object.entries(metadata.params)
                .filter(([, parameter]) => parameter.kind === "structural")
                .map(([key]) => key)
            : []),
        ];
        if (attributeKeys.some((key) => key in patch)) {
          const newId = replaceNodeParams(store, target.slot, nodeId, patch);
          if (newId === undefined) {
            throw new AgentError("rejected", `Node "${nodeId}" could not be updated.`);
          }
          return newId;
        }
        updateNodeParams(store, target.slot, nodeId, patch);
        return nodeId;
      }),

    moveNodes: (moves) =>
      session.mutate((store) => {
        const target = resolveGraph(store.getSource(), ownerId, graph);
        const authored = targetGraph(store.getSource(), target);
        const checked = moves.map((move) => ({
          nodeId: requireNode(authored, move.id).id,
          position: requirePosition(move),
        }));
        focusOwner(store, target.owner);
        moveNodes(store, target.slot, checked);
      }),

    connect: (from, to) =>
      session.mutate((store) => {
        const source = store.getSource();
        const target = resolveGraph(source, ownerId, graph);
        const authored = targetGraph(source, target);
        const output = requireSocket(source, target, authored, from, "output");
        const input = requireSocket(source, target, authored, to, "input");
        focusOwner(store, target.owner);
        connectSockets(store, target.slot, output, input);
      }),

    disconnect: (to) =>
      session.mutate((store) => {
        const source = store.getSource();
        const target = resolveGraph(source, ownerId, graph);
        const input = requireSocket(source, target, targetGraph(source, target), to, "input");
        focusOwner(store, target.owner);
        disconnectInput(store, target.slot, input);
      }),

    addAttribute: (name, type) =>
      session.mutate((store) => {
        requireBehavior();
        if (!ATTRIBUTE_TYPES.includes(type)) {
          throw new AgentError(
            "invalid_argument",
            `Attribute type must be one of ${ATTRIBUTE_TYPES.join(", ")}.`,
          );
        }
        const target = resolveGraph(store.getSource(), ownerId, graph);
        focusOwner(store, target.owner);
        if (!addAttribute(store, target.slot, name, type)) {
          throw new AgentError(
            "rejected",
            `Attribute "${name}" was not added (invalid, reserved or already declared).`,
          );
        }
      }),

    removeAttribute: (name) =>
      session.mutate((store) => {
        requireBehavior();
        const target = resolveGraph(store.getSource(), ownerId, graph);
        if (
          !targetGraph(store.getSource(), target).attributes.some(
            (attribute) => attribute.name === name,
          )
        ) {
          throw new AgentError("not_found", `No attribute "${name}" on this graph.`);
        }
        focusOwner(store, target.owner);
        removeAttribute(store, target.slot, name);
      }),

    addSignal: (name) =>
      session.mutate((store) => {
        requireBehavior("Signals");
        focusOwner(store, resolveGraph(store.getSource(), ownerId, graph).owner);
        if (!addSignal(store, name)) {
          throw new AgentError(
            "rejected",
            `Signal "${name}" was not added (a letter, then letters, digits or "_", not declared yet).`,
          );
        }
      }),

    renameSignal: (oldName, newName) =>
      session.mutate((store) => {
        requireSignal(store, oldName);
        if (!renameSignal(store, oldName, newName)) {
          throw new AgentError(
            "rejected",
            `Signal "${oldName}" was not renamed to "${newName}" (invalid or already declared).`,
          );
        }
      }),

    removeSignal: (name) =>
      session.mutate((store) => {
        requireSignal(store, name);
        removeSignal(store, name);
      }),
  };
}

/** Every asset parameter in `patch` names assets of its kind in the content library, or none. */
function requireAssets(
  source: SourceState,
  metadata: FXNodeMeta,
  patch: Readonly<Record<string, unknown>>,
): void {
  const library = libraryAssetNames(source);
  for (const pick of assetPicksOf(metadata)) {
    if (!(pick.key in patch)) {
      continue;
    }
    const value = patch[pick.key];
    const names = pickedAssetNames(pick, value);
    if (names === undefined && pick.list) {
      throw new AgentError(
        "invalid_argument",
        `"${pick.key}" takes a list of { mesh, weight }, a mesh asset's name and a weight of 0 or more.`,
      );
    }
    const missing =
      names === undefined ? value : names.find((name) => !library[pick.kind].includes(name));
    if (missing !== undefined) {
      const { noun } = FX_ASSET_KINDS[pick.kind].missing;
      throw new AgentError("not_found", `No ${noun} asset "${String(missing)}".`);
    }
  }
}

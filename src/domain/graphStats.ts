/**
 * Node count and each node's own operations of the authored graph, taken from the engine on
 * throwaway node instances.
 */

import type { FXSimulationSpace } from "sparcoon";

import type { FXBehaviorNode } from "../engine/behavior/FXBehaviorNode";
import { particleBehaviorTargetsFor } from "../engine/behavior/FXParticleBehaviorTarget";
import { registerManualBehaviorNodes } from "../engine/behavior/nodes/FXManualBehaviorNodes";
import { collectAttributeRequests } from "../engine/core/compiler/collectAttributeRequests";
import { collectReachableNodeIds } from "../engine/core/compiler/FXGraphTraversal.Internal";
import { FXGraph } from "../engine/core/FXGraph";
import type { FXGraphNode } from "../engine/core/FXGraphNode";
import { FXNodeRegistry } from "../engine/core/live/FXNodeRegistry";
import type { FXGraphSnapshotData } from "../engine/core/live/FXSnapshotData";
import type { FXValueType, FXValueTypeId } from "../engine/core/socket/FXValueType";
import { FX_VALUE_TYPES, narrowestGenericType } from "../engine/core/socket/FXValueType";
import {
  registerStandardBehaviorNodes,
  registerStandardRenderNodes,
} from "../engine/nodes-std/index";
import { nodeOperations } from "../engine/probe/nodeOperations";
import type { FXRenderNode } from "../engine/render/FXRenderNode";
import { registerManualRenderNodes } from "../engine/render/nodes/FXManualRenderNodes";
import {
  buildMeshTarget,
  buildParticleTarget,
  buildStripTarget,
} from "../engine/render/target/FXParticleRenderTarget";
import type { EditorGraph } from "./graphModel";
import { resolveNodeType } from "./graphTypeResolution";
import { type GeometryVariant, GraphKind, metaForNode } from "./nodePalette";
import { serializeGraph } from "./serialize";
import type { RenderHost } from "./sinkMeta";

/** Built on first use and reused. */
let renderRegistry: FXNodeRegistry<FXRenderNode> | undefined;
function getRenderRegistry(): FXNodeRegistry<FXRenderNode> {
  if (renderRegistry === undefined) {
    renderRegistry = new FXNodeRegistry<FXRenderNode>();
    registerStandardRenderNodes(renderRegistry);
    registerManualRenderNodes(renderRegistry);
  }
  return renderRegistry;
}

let behaviorRegistry: FXNodeRegistry<FXBehaviorNode> | undefined;
function getBehaviorRegistry(): FXNodeRegistry<FXBehaviorNode> {
  if (behaviorRegistry === undefined) {
    behaviorRegistry = new FXNodeRegistry<FXBehaviorNode>();
    registerStandardBehaviorNodes(behaviorRegistry);
    registerManualBehaviorNodes(behaviorRegistry);
  }
  return behaviorRegistry;
}

/**
 * Mints one instance per recognized snapshot entry. Never throws: an unknown type or bad param
 * mid-edit just drops that node - this is a best-effort UI stat, not a compile gate.
 */
function mintNodes<N extends FXGraphNode>(
  registry: FXNodeRegistry<N>,
  snapshot: FXGraphSnapshotData,
): Map<string, N> {
  const nodes = new Map<string, N>();
  for (const [id, data] of Object.entries(snapshot.nodes)) {
    if (!registry.has(data.type)) {
      continue;
    }
    try {
      nodes.set(id, registry.create(data.type, data.params));
    } catch {
      // A node that fails to build is left out.
    }
  }
  return nodes;
}

/** `nodes` wired as `snapshot` wires them, in a throwaway engine `FXGraph`. */
function engineGraphOf<N extends FXGraphNode>(
  nodes: Map<string, N>,
  snapshot: FXGraphSnapshotData,
): FXGraph<N> {
  const graph = new FXGraph<N>();
  graph.ingest({
    nodes,
    connections: snapshot.connections,
    outputBindings: snapshot.outputBindings,
  });
  return graph;
}

/** The nodes of `graph` an output binding reaches: what would compile, not what merely exists.
 *  `variants` are those a particle emitter's render graph draws (see `serializeGraph`). */
export function computeReachableNodeCount(
  kind: GraphKind,
  graph: EditorGraph,
  variants: readonly GeometryVariant[] = [],
): number {
  const snapshot = serializeGraph(graph, kind, variants);
  const nodes =
    kind === GraphKind.Render
      ? mintNodes(getRenderRegistry(), snapshot)
      : mintNodes(getBehaviorRegistry(), snapshot);
  return collectReachableNodeIds(engineGraphOf<FXGraphNode>(nodes, snapshot)).size;
}

/** Whether a node of `type` is an engine node, which {@link computeNodeOperations} counts. */
export function isCountedNodeType(kind: GraphKind, type: string): boolean {
  return kind === GraphKind.Render
    ? getRenderRegistry().has(type)
    : getBehaviorRegistry().has(type);
}

/** Where a graph's nodes are counted: the host its render graph draws for and the space its
 *  emitter simulates in. */
export interface NodeOperationsSetting {
  readonly host: RenderHost;
  readonly simulationSpace: FXSimulationSpace;
}

/**
 * Each node's own scalar operations, for its header badge: what its build computes, before the
 * compile shares and moves anything (see `nodeOperations`). Every recognized node is counted,
 * wired or not, at the generic type the graph resolves it to. A node that does not build on its
 * own is left out.
 */
export function computeNodeOperations(
  kind: GraphKind,
  graph: EditorGraph,
  setting: NodeOperationsSetting,
): ReadonlyMap<string, number> {
  const snapshot = serializeGraph(graph, kind);
  if (kind === GraphKind.Behavior) {
    const nodes = mintNodes(getBehaviorRegistry(), snapshot);
    const targets = particleBehaviorTargetsFor(
      engineGraphOf(nodes, snapshot),
      false,
      undefined,
      setting.simulationSpace,
    );
    return countEachNode(kind, graph, snapshot, nodes, setting.simulationSpace, [
      ...targets.spawn.inputs,
      ...targets.update.inputs,
    ]);
  }
  const nodes = mintNodes(getRenderRegistry(), snapshot);
  const attributes = collectAttributeRequests(engineGraphOf(nodes, snapshot)).requests;
  const { host, simulationSpace } = setting;
  const target =
    host === "mesh"
      ? buildMeshTarget()
      : host === "particle"
        ? buildParticleTarget(attributes, false, simulationSpace)
        : buildStripTarget(host, attributes, simulationSpace);
  return countEachNode(kind, graph, snapshot, nodes, simulationSpace, target.inputs);
}

/** {@link computeNodeOperations} over minted `nodes`, against a target offering `targetInputs`. */
function countEachNode(
  kind: GraphKind,
  graph: EditorGraph,
  snapshot: FXGraphSnapshotData,
  nodes: ReadonlyMap<string, FXGraphNode>,
  simulationSpace: FXSimulationSpace,
  targetInputs: readonly { readonly name: string; readonly type: FXValueType }[],
): ReadonlyMap<string, number> {
  const inputs = new Map(targetInputs.map((input) => [input.name, input.type]));
  const connected = new Map<string, Set<string>>();
  for (const connection of snapshot.connections) {
    const sockets = connected.get(connection.to.nodeId) ?? new Set<string>();
    sockets.add(connection.to.socketKey);
    connected.set(connection.to.nodeId, sockets);
  }
  const counts = new Map<string, number>();
  for (const [id, node] of nodes) {
    const editorNode = graph.nodes[id];
    if (editorNode === undefined) {
      continue;
    }
    const metadata = metaForNode(kind, editorNode, graph.attributes);
    const resolvedName =
      metadata === undefined
        ? undefined
        : resolveNodeType(kind, editorNode, metadata, graph, graph.attributes, new Set());
    const count = nodeOperations(node, {
      resolvedType:
        resolvedName === undefined
          ? narrowestGenericType(metadata?.generic?.constraint)
          : FX_VALUE_TYPES[resolvedName as FXValueTypeId],
      connected: connected.get(id) ?? new Set(),
      targetInputs: inputs,
      simulationSpace,
    });
    if (count !== undefined) {
      counts.set(id, count);
    }
  }
  return counts;
}

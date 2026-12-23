/** Authored graphs as throwaway engine graphs, for what is read off one without compiling it. */

import type { FXBehaviorNode } from "../engine/behavior/FXBehaviorNode";
import { registerManualBehaviorNodes } from "../engine/behavior/nodes/FXManualBehaviorNodes";
import { FXGraph } from "../engine/core/FXGraph";
import type { FXGraphNode } from "../engine/core/FXGraphNode";
import { FXNodeRegistry } from "../engine/core/live/FXNodeRegistry";
import type { FXGraphSnapshotData } from "../engine/core/live/FXSnapshotData";
import {
  registerStandardBehaviorNodes,
  registerStandardRenderNodes,
} from "../engine/nodes-std/index";
import type { FXRenderNode } from "../engine/render/FXRenderNode";
import { registerManualRenderNodes } from "../engine/render/nodes/FXManualRenderNodes";

/** Built on first use and reused. */
let renderRegistry: FXNodeRegistry<FXRenderNode> | undefined;
export function getRenderRegistry(): FXNodeRegistry<FXRenderNode> {
  if (renderRegistry === undefined) {
    renderRegistry = new FXNodeRegistry<FXRenderNode>();
    registerStandardRenderNodes(renderRegistry);
    registerManualRenderNodes(renderRegistry);
  }
  return renderRegistry;
}

let behaviorRegistry: FXNodeRegistry<FXBehaviorNode> | undefined;
export function getBehaviorRegistry(): FXNodeRegistry<FXBehaviorNode> {
  if (behaviorRegistry === undefined) {
    behaviorRegistry = new FXNodeRegistry<FXBehaviorNode>();
    registerStandardBehaviorNodes(behaviorRegistry);
    registerManualBehaviorNodes(behaviorRegistry);
  }
  return behaviorRegistry;
}

/**
 * Mints one instance per recognized snapshot entry. Never throws: an unknown type or bad param
 * mid-edit just drops that node - this reads a graph as far as it can, and is no compile gate.
 */
export function mintNodes<N extends FXGraphNode>(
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
export function engineGraphOf<N extends FXGraphNode>(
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

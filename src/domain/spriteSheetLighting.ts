/** What in a render graph does not survive a bake whose light is left to the project showing it. */

import { collectReachableNodeIds } from "../engine/core/compiler/FXGraphTraversal.Internal";
import { FX_RENDER_LIGHTING_NODES } from "../engine/nodes-std/index";
import { engineGraphOf, getRenderRegistry, mintNodes } from "./engineGraph";
import type { EditorGraph } from "./graphModel";
import { serializeGraph } from "./serialize";

export type SeparateLightingWarning =
  /** An object without lighting is in the sheet, so it is lit too. */
  | "unlit"
  /** Emission is in the color, so the light dims it. */
  | "glow"
  /** A graph changes the lit color, and the sheet has that change before the light. */
  | "recolored";

const COLOR_SLOT = "albedo";
const EMISSION_INPUT = "emission";
const LIGHTING_TYPES: ReadonlySet<string> = new Set(
  FX_RENDER_LIGHTING_NODES.map(({ type }) => type),
);

/** The warnings on a bake without light of what `graphs` draw. */
export function separateLightingWarnings(
  graphs: readonly EditorGraph[],
): SeparateLightingWarning[] {
  return [...new Set(graphs.flatMap(graphWarnings))];
}

function graphWarnings(authored: EditorGraph): SeparateLightingWarning[] {
  const snapshot = serializeGraph(authored);
  const drawn = snapshot.outputBindings.find(({ slot }) => slot === COLOR_SLOT)?.from.nodeId;
  if (drawn === undefined) {
    return [];
  }
  const graph = engineGraphOf(mintNodes(getRenderRegistry(), snapshot), snapshot);
  const isLighting = (id: string): boolean => LIGHTING_TYPES.has(snapshot.nodes[id]?.type ?? "");
  const lighting = [...collectReachableNodeIds(graph, [COLOR_SLOT])].filter(isLighting);
  if (lighting.length === 0) {
    return ["unlit"];
  }
  const glows = lighting.some(
    (nodeId) =>
      graph.sourceOf({ nodeId, socketKey: EMISSION_INPUT }) !== undefined ||
      isBright(snapshot.nodes[nodeId]?.params?.[EMISSION_INPUT]),
  );
  return [
    ...(glows ? (["glow"] as const) : []),
    ...(isLighting(drawn) ? [] : (["recolored"] as const)),
  ];
}

/** Whether `color` is one with any light in it. */
function isBright(color: unknown): boolean {
  return Array.isArray(color) && color.slice(0, 3).some((channel) => channel !== 0);
}

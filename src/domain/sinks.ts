/**
 * Permanent sink nodes every graph carries, stored as ordinary nodes but never addable or
 * deletable.
 */

import type { EditorGraph, GraphNode, GraphPosition } from "./graphModel";
import {
  DEFAULT_GEOMETRY,
  DEFAULT_RENDER_HOST,
  DEFAULT_RENDER_MODE,
  defaultParametersFor,
  GraphKind,
  isSinkType,
  isStripHost,
  RENDER_SINK_ID,
  RENDER_SINK_TYPE,
  type RenderHost,
  sinkMeta,
  SPAWN_SINK_ID,
  SPAWN_SINK_TYPE,
  UPDATE_SINK_ID,
  UPDATE_SINK_TYPE,
} from "./nodePalette";

/** Default canvas placements: sinks sit to the right; the two behavior sinks stack. */
const SPAWN_SINK_POSITION: GraphPosition = { x: 480, y: 72 };
const UPDATE_SINK_POSITION: GraphPosition = { x: 480, y: 264 };
const RENDER_SINK_POSITION: GraphPosition = { x: 480, y: 96 };

export function isSink(node: Pick<GraphNode, "type"> | undefined): boolean {
  return node !== undefined && isSinkType(node.type);
}

/** A sink with every parameter its schema declares at its default, `parameters` over them. */
function makeSink(
  id: string,
  type: string,
  position: GraphPosition,
  parameters: Record<string, unknown> = {},
  host: RenderHost = DEFAULT_RENDER_HOST,
): GraphNode {
  const defaults = defaultParametersFor(sinkMeta(type, { renderHost: host }));
  return { id, type, parameters: { ...defaults, ...parameters }, position };
}

function createBehaviorSinks(): readonly GraphNode[] {
  return [
    makeSink(SPAWN_SINK_ID, SPAWN_SINK_TYPE, SPAWN_SINK_POSITION),
    makeSink(UPDATE_SINK_ID, UPDATE_SINK_TYPE, UPDATE_SINK_POSITION),
  ];
}

/** The surface sink for `host`: albedo + transforms + render mode, and the geometry choice on a
 *  particle or mesh host - a trail or ribbon builds its own segment quad, so its sink carries none. */
export function createRenderSink(host: RenderHost = DEFAULT_RENDER_HOST): GraphNode {
  return makeSink(
    RENDER_SINK_ID,
    RENDER_SINK_TYPE,
    RENDER_SINK_POSITION,
    isStripHost(host)
      ? { renderMode: DEFAULT_RENDER_MODE }
      : { geometry: DEFAULT_GEOMETRY, renderMode: DEFAULT_RENDER_MODE },
    host,
  );
}

function sinksFor(kind: GraphKind, host: RenderHost): readonly GraphNode[] {
  return kind === GraphKind.Render ? [createRenderSink(host)] : createBehaviorSinks();
}

/**
 * `graph` guaranteed to carry every sink its `kind` (and, for a render graph, its `host`)
 * requires, adding any missing. Idempotent: a graph that already has them is returned by the same
 * reference (matters on document load).
 */
export function ensureSinks(
  graph: EditorGraph,
  kind: GraphKind,
  host: RenderHost = DEFAULT_RENDER_HOST,
): EditorGraph {
  const required = sinksFor(kind, host);
  const missing = required.filter((sink) => graph.nodes[sink.id]?.type !== sink.type);
  if (missing.length === 0) {
    return graph;
  }
  const nodes = { ...graph.nodes };
  for (const sink of missing) {
    nodes[sink.id] = sink;
  }
  return { ...graph, nodes };
}

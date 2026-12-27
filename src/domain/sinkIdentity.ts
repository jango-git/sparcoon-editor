/** Which sinks a graph has and which entity a render graph drives. */

import { FX_STRIP_KINDS, type FXStripKind } from "sparcoon/editor";

/**
 * Reserved sink nodes. Wiring into a sink input authors an {@link EditorGraph.outputBindings}
 * entry. Behavior has two (`spawn` and `update`), render has one, the surface `$out`.
 */
export const SPAWN_SINK_TYPE = "$spawn";

export const UPDATE_SINK_TYPE = "$update";
export const RENDER_SINK_TYPE = "$out";

/** Reserved node ids the sinks occupy (spawn + update on behavior; surface on render). */
export const SPAWN_SINK_ID = "out:spawn";

export const UPDATE_SINK_ID = "out:update";
export const RENDER_SINK_ID = "out";

const SINK_TYPES: ReadonlySet<string> = new Set([
  SPAWN_SINK_TYPE,
  UPDATE_SINK_TYPE,
  RENDER_SINK_TYPE,
]);

export function isSinkType(type: string): boolean {
  return SINK_TYPES.has(type);
}

/** The behavior phase a sink writes in, or `undefined` for the render sink. */
export function sinkPhase(type: string): "spawn" | "update" | undefined {
  if (type === SPAWN_SINK_TYPE) {
    return "spawn";
  }
  if (type === UPDATE_SINK_TYPE) {
    return "update";
  }
  return undefined;
}

/**
 * Which render entity a render graph drives. A `"mesh"` has no `particleTransform` slot or
 * `sortInterval` parameter (posed by its own scene transform, no runtime emitter). A `"trail"` is
 * an emitter's trail graph: a band behind every particle, with its own `width` slot and history
 * parameters instead of geometry, sorting and shadows. A `"ribbon"` is an emitter's ribbon graph:
 * a band through its particles in birth order, with the trail's slots and its own UV parameters.
 */
export type RenderHost = "particle" | "mesh" | "trail" | "ribbon";

export const DEFAULT_RENDER_HOST: RenderHost = "particle";

/** The hosts of an emitter's strips - the graphs drawn through its particles, beside them: the
 *  runtime's kinds of strip. */
export type StripHost = FXStripKind;

/** Every strip host, in the order an emitter lists and draws them. */
export const STRIP_HOSTS: readonly StripHost[] = FX_STRIP_KINDS;

/** Whether `name` (a render host or a graph name) is a strip's (see {@link StripHost}). */
export function isStripHost(name: string): name is StripHost {
  return (STRIP_HOSTS as readonly string[]).includes(name);
}

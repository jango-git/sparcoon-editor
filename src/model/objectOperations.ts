import { RENDER_SINK_ID, SPAWN_SINK_ID, UPDATE_SINK_ID } from "../domain/sinkIdentity";
import type {
  FXKernelOperations,
  FXRenderOperations,
} from "../engine/core/codegen/operations.Internal";
import type { GraphName } from "./graphSlots";

/** The scalar operations one compiled graph runs, by the sink that ends each part of it. */
export type SinkOperations = Readonly<Record<string, number>>;

/** The scalar operations an object's compiled graphs run, by graph. A graph that has not compiled
 *  is absent. */
export type ObjectOperations = { readonly [G in GraphName]?: SinkOperations };

/** A render graph's operations under its surface sink: the CPU, vertex and fragment work summed. */
export function surfaceOperations(operations: FXRenderOperations): SinkOperations {
  return { [RENDER_SINK_ID]: operations.draw + operations.vertex + operations.fragment };
}

/** A behavior graph's operations under its spawn and update sinks, each phase's pass and particle
 *  work summed. A graph with no spawn phase has no spawn entry. */
export function behaviorOperations(
  spawn: FXKernelOperations | undefined,
  update: FXKernelOperations,
): SinkOperations {
  return {
    ...(spawn === undefined ? {} : { [SPAWN_SINK_ID]: spawn.pass + spawn.particle }),
    [UPDATE_SINK_ID]: update.pass + update.particle,
  };
}

/** Every sink of every graph of `operations`, summed. */
export function objectOperationsTotal(operations: ObjectOperations | undefined): number {
  return Object.values(operations ?? {}).reduce(
    (sum, sinks) => sum + Object.values(sinks).reduce((graphSum, count) => graphSum + count, 0),
    0,
  );
}

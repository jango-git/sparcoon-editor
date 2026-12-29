import type { FXSimulationSpace } from "sparcoon";

import type { FXAttributeRequest } from "./socket/FXAttribute";
import { FX_VALUE_TYPES } from "./socket/FXValueType";

/** How an emitter simulates, which every target its graphs compile against follows. */
export interface FXEmitterSimulation {
  /** The space its particles live in, the world when absent. */
  readonly simulationSpace?: FXSimulationSpace;
  /** How many times a birth its Kill rejects is drawn, once when absent. */
  readonly birthTries?: number;
}

/**
 * Where an emitter whose births take several tries keeps the seed of the one that was born, so that
 * its update and its render draw what the birth drew. The trailing underscore keeps the name apart
 * from every attribute a graph can declare (see `FX_ATTRIBUTE_NAME_PATTERN`).
 */
export const FX_STORED_SEED: FXAttributeRequest = { name: "seed_", type: FX_VALUE_TYPES.float };

/** Whether the emitter keeps {@link FX_STORED_SEED}: with one try the seed is the particle's id. */
export function storesSeed({ birthTries = 1 }: FXEmitterSimulation): boolean {
  return birthTries > 1;
}

/** What a particle carries beside its core state: the `attributes` its graphs declare, and the
 *  seed where the emitter stores it. */
export function carriedAttributes(
  attributes: readonly FXAttributeRequest[],
  simulation: FXEmitterSimulation,
): readonly FXAttributeRequest[] {
  return storesSeed(simulation) ? [...attributes, FX_STORED_SEED] : attributes;
}

import type { FXBehaviorArtifact } from "sparcoon";

import { FX_FUNCTIONS } from "../core/ir/FXFunctions.Internal";
import { FX_BEHAVIOR_FUNCTIONS } from "./FXBehaviorFunctions.Internal";
import type { FXCompiledKernelPhase } from "./FXCompiledKernel";

export const BUILTIN_BUFFER = "builtin";

/**
 * The kernel's one state array, every particle's slot back to back: a target's buffers lie in each
 * slot in the order the target declares them (sparcoon's `slotLayout`, which places the fields).
 */
export const SLOTS_PARAMETER = "slots";

export const FX_BEHAVIOR_ALL_FUNCTIONS = new Map([...FX_FUNCTIONS, ...FX_BEHAVIOR_FUNCTIONS]);

export type FXParticleUpdateKernel = FXBehaviorArtifact["update"];

export type FXParticleSpawnKernel = NonNullable<FXBehaviorArtifact["spawn"]>;

export const INHERITED_PARAMETER = "inherited";

export const UPDATE_KERNEL_PARAMETERS: readonly string[] = [
  SLOTS_PARAMETER,
  "count",
  "dt",
  "seed",
  "bindings",
  "emitter",
  "quality",
  "signal",
];

export const SPAWN_KERNEL_PARAMETERS: readonly string[] = [
  SLOTS_PARAMETER,
  "start",
  "count",
  "seed",
  "bindings",
  "emitter",
  INHERITED_PARAMETER,
  "quality",
];

export function bufferBaseName(name: string): string {
  return `b_${name}`;
}

export function bufferAccess(name: string, offset: number): string {
  return `${SLOTS_PARAMETER}[${bufferBaseName(name)} + ${offset.toString()}]`;
}

/** The artifact's `signals` field: the names of the signals the update raises, in the order its
 *  kernel numbers them. Absent when it raises none. */
export function signalsField(kernel: { readonly update: FXCompiledKernelPhase }): {
  readonly signals?: readonly string[];
} {
  const signals = kernel.update.signals ?? [];
  return signals.length === 0 ? {} : { signals: signals.map((signal) => signal.name) };
}

import { FX_AGE, FX_CORE_LIFECYCLE, FX_LIFETIME, FX_PARTICLE_ID_RANGE } from "sparcoon";

import { glslFloat } from "../core/codegen/printGLSL.Internal";
import type { FXValidatableOutput } from "../core/compiler/FXValidation.Internal";
import { FX_VALUE_TYPES, FX_VECTOR_COMPONENTS } from "../core/socket/FXValueType";
import { bufferAccess } from "./FXKernelShared.Internal";

/**
 * The lifecycle epilogue for both tiers. A kill sets `age = max(age, lifetime)`, so it reads as an
 * ordinary death - in the spawn, a particle dead at birth. The graph never writes `age`. Aging by
 * `dt` follows in the update's epilogue on the GPU and in the runtime (`advanceAges`) on JS.
 */

export const FX_KILL_SLOT = "kill";

/** A kill value above this kills (the slot takes a 0/1 mask, like a collider's `contact`). */
export const FX_KILL_THRESHOLD = 0.5;

/** The test, in either language, of a float expression against {@link FX_KILL_THRESHOLD}. */
export function exceedsKillThreshold(value: string): string {
  return `${value} > ${glslFloat(FX_KILL_THRESHOLD)}`;
}

/** The particle id at `sum`, an integer expression in either language, wrapped into the range ids
 *  come from. */
export function wrappedParticleId(sum: string): string {
  return `(${sum}) % ${FX_PARTICLE_ID_RANGE.toString()}`;
}

export function killSlotOutput(slot: string): FXValidatableOutput {
  return { slot, type: FX_VALUE_TYPES.float, required: false };
}

/** The JS statement killing the current particle when `kill` (a float expression) says so. */
export function killStatementJS(kill: string): string {
  const age = bufferAccess(FX_CORE_LIFECYCLE, FX_AGE);
  const lifetime = bufferAccess(FX_CORE_LIFECYCLE, FX_LIFETIME);
  return `if (${exceedsKillThreshold(kill)}) { ${age} = Math.max(${age}, ${lifetime}); }`;
}

/** What a signal slot's name starts with: `signal:<name>`, one per signal the update raises. */
export const FX_SIGNAL_SLOT_PREFIX = "signal:";

/** The update kernel's parameter receiving its signals (`FXSignalReporter`). */
export const SIGNAL_PARAMETER = "signal";

/** The update slot raising the signal `name`. */
export function signalSlot(name: string): string {
  return `${FX_SIGNAL_SLOT_PREFIX}${name}`;
}

/** The signal a slot raises, `undefined` for a slot that is no signal. */
export function signalNameOf(slot: string): string | undefined {
  return slot.startsWith(FX_SIGNAL_SLOT_PREFIX)
    ? slot.slice(FX_SIGNAL_SLOT_PREFIX.length)
    : undefined;
}

/** A signal slot as the update binds it: a float, raising above {@link FX_KILL_THRESHOLD}. */
export function signalSlotOutput(slot: string): FXValidatableOutput {
  return { slot, type: FX_VALUE_TYPES.float, required: false };
}

/**
 * The JS statement reporting the signal at `index` of the current particle when `value` (a float
 * expression) is above the threshold and the runtime listens (`signal` is given).
 */
export function signalStatementJS(value: string, index: number): string {
  return `if (${SIGNAL_PARAMETER} !== undefined && ${exceedsKillThreshold(value)}) ${SIGNAL_PARAMETER}(i, ${index.toString()});`;
}

/**
 * The JS test of a dead current particle: `age >= lifetime`, which a never-born slot's zeroed
 * lifecycle passes too. The same test as {@link deadSlotGLSL}.
 */
export function deadSlotJS(): string {
  return `${bufferAccess(FX_CORE_LIFECYCLE, FX_AGE)} >= ${bufferAccess(FX_CORE_LIFECYCLE, FX_LIFETIME)}`;
}

/** The GLSL test of a dead slot, read from the lifecycle input; see {@link deadSlotJS}. */
export function deadSlotGLSL(lifecycleIn: string): string {
  return `${lifecycleIn}.${FX_VECTOR_COMPONENTS[FX_AGE]} >= ${lifecycleIn}.${FX_VECTOR_COMPONENTS[FX_LIFETIME]}`;
}

/** The GLSL age of a newborn of `birthAge`: killed when `kill` says so (if bound), against the
 *  lifetime the spawn already wrote to `lifecycleOut`. */
export function bornLifecycleAgeGLSL(
  lifecycleOut: string,
  birthAge: string,
  kill: string | undefined,
): string {
  if (kill === undefined) {
    return birthAge;
  }
  const lifetime = `${lifecycleOut}.${FX_VECTOR_COMPONENTS[FX_LIFETIME]}`;
  return `(${exceedsKillThreshold(kill)} ? max(${birthAge}, ${lifetime}) : ${birthAge})`;
}

/** The GLSL age after this update: killed when `kill` says so (if bound), then aged. */
export function agedLifecycleAgeGLSL(
  lifecycleIn: string,
  deltaTime: string,
  kill: string | undefined,
): string {
  const age = `${lifecycleIn}.${FX_VECTOR_COMPONENTS[FX_AGE]}`;
  if (kill === undefined) {
    return `${age} + ${deltaTime}`;
  }
  const lifetime = `${lifecycleIn}.${FX_VECTOR_COMPONENTS[FX_LIFETIME]}`;
  return `(${exceedsKillThreshold(kill)} ? max(${age}, ${lifetime}) : ${age}) + ${deltaTime}`;
}

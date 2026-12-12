import type { FXSimulationSpace } from "sparcoon";
import type { FXKernelResourceNames } from "sparcoon";

import type { FXKernelOperations } from "../core/codegen/operations.Internal";
import type { FXExpr } from "../core/ir/FXExpr";
import type { FXJSHelperName } from "../core/ir/FXHelpers.Internal";
import type { FXInheritPlan } from "./FXInheritPlan";

/**
 * A value captured from outside the kernel. `value` is updated in place on edit. A `Float32Array` value is a LUT refilled in place, so an edit
 * rebinds rather than forcing a recompile.
 */
export interface FXKernelBindingDescriptor {
  value: number | Float32Array;
  /** Names the binding in the JS kernel, whose names the end build minifies; the GPU kernel ships
   *  its GLSL as strings and uses a compact generated name instead. */
  hint?: string;
  /**
   * Forces a **stable, verbatim** binding name (a param node's user-chosen slot) instead
   * of the auto-numbered `hint`. Two allocations with the same `name` share one binding, so
   * a param addressed by name survives structural edits and a timeline can drive it through
   * {@link FXEmitter.applyValues}.
   */
  name?: string;
}

export interface FXKernelBindingHandle {
  readonly name: string;
  value: number | Float32Array;
}

export interface FXKernelBufferLayout {
  readonly name: string;
  readonly stride: number;
}

/**
 * One resolved write into the packed state (a `vec3` slot yields three), resolved at compile
 * time from the target's declared offsets so the kernel builder needs no separate offset table.
 */
export interface FXKernelWrite {
  readonly buffer: string;
  readonly offset: number;
  readonly expr: string;
}

/**
 * One SSA local, accumulated in emission order, then CSE-deduped and printed into the phase
 * `body`/`preLoop` - see `FXKernelState.finalize`.
 */
export interface FXKernelLocal {
  readonly name: string;
  readonly expr: FXExpr;
}

/**
 * A structured epilogue write a custom target may declare (motion integration), printed after
 * the node writes. Default particle targets declare none - motion is an `integrate-motion` node.
 */
export interface FXKernelIntegration {
  readonly offset: number;
  readonly expr: FXExpr;
}

/**
 * The fields naming the resources a compiled phase (or a GPU program) reads - each one's asset, by
 * the name it is read under - a binding of the JS kernel, a sampler uniform of the GPU program -
 * in the field of the asset's kind (see `FX_ASSET_KINDS`). A field is absent when it names none.
 */
export type FXKernelResourceFields = FXKernelResourceNames;

/** A signal an update raises: its name and the float expression raising it. */
export interface FXKernelSignal {
  readonly name: string;
  readonly value: string;
}

/**
 * One compiled phase (spawn or update) of a behavior kernel, SSA-style like the render IR.
 * Phases run as separate invocations at different times (birth vs. per frame) and share
 * nothing but persisted particle state, so each carries its own helpers/body/writes/bindings.
 */
export interface FXCompiledKernelPhase extends FXKernelResourceFields {
  /** The helpers the phase calls. */
  readonly helpers: readonly FXJSHelperName[];
  /** Particle-invariant locals (bindings/`dt`/emitter transform/constants), hoisted before
   * the loop so they compute once per invocation rather than per particle. */
  readonly preLoop: readonly string[];
  /** Target-provided statements injected at the top of the per-element loop. */
  readonly preamble: readonly string[];
  /** Ordered statements forming the per-particle loop body. */
  readonly body: readonly string[];
  /** State writes (offset + local), applied after the body. Vec3 slots expand to three. */
  readonly writes: readonly FXKernelWrite[];
  /** Target-provided statements injected at the bottom of the loop (e.g. integration). */
  readonly epilogue: readonly string[];
  /** The bound kill value (a float expression); update phase only. */
  readonly kill?: string;
  /** The bound signals, each its name and value (a float expression), in the update phase only.
   *  A signal's place here is its index in the artifact's `signals`. */
  readonly signals?: readonly FXKernelSignal[];
  /** Captured bindings keyed by generated name; passed to the kernel at runtime. */
  readonly bindings: Readonly<Record<string, FXKernelBindingHandle>>;
  /** State buffers this phase reads/writes (name + stride), in slot order - each one's field
   *  offset in the slot comes from it (`slotLayout`). */
  readonly buffers: readonly FXKernelBufferLayout[];
  /** Buffers this phase actually writes - what tells a read of an attribute nothing writes. */
  readonly writtenBuffers: readonly string[];
  /** What the phase computes once a pass (the loop preamble) and once a particle. */
  readonly operations: FXKernelOperations;
}

/** Compiled behavior graph IR, independent of three. */
export interface FXCompiledKernel {
  /**
   * Phase run once at particle birth (initial state). Absent when the target has no
   * spawn phase (an update-only, non-particle host) - nothing is seeded at birth.
   */
  readonly spawn?: FXCompiledKernelPhase;
  /** Phase run every frame. */
  readonly update: FXCompiledKernelPhase;
  /** What the spawn phase's newborns inherit (the spawn target's plan); absent when nothing. */
  readonly inherit?: FXInheritPlan;
  /** Deterministic structural hash of the whole graph, the recompile gate. */
  readonly hash: string;
  /** The space its particles are simulated in (the targets'). */
  readonly simulationSpace: FXSimulationSpace;
}

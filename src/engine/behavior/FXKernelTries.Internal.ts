import { localsOperationCount } from "../core/codegen/operations.Internal";
import type { FXRefResolver } from "../core/codegen/printGLSL.Internal";
import type { FXRate, FXRatedLocal } from "../core/codegen/rates.Internal";
import type { FXRetryPlan } from "../core/codegen/retries.Internal";
import { planRetries } from "../core/codegen/retries.Internal";
import type { FXExpr } from "../core/ir/FXExpr";
import { ref } from "../core/ir/FXExprBuilder";
import type { FXFunctionDef } from "../core/ir/FXFunctions.Internal";
import { FX_RANDOM_SEED_INPUT } from "../core/socket/FXReadableBuiltins";
import { FX_VALUE_TYPES } from "../core/socket/FXValueType";
import { exceedsKillThreshold } from "./FXKernelLifecycle.Internal";
import { kernelRatePolicy } from "./FXKernelRates.Internal";
import { BUILTIN_BUFFER } from "./FXKernelShared.Internal";
import type { FXKernelTarget } from "./FXParticleBehaviorTarget";
import { FX_PARTICLE_ID_INPUT } from "./FXParticleBehaviorTarget";

/**
 * The tries of a birth for both tiers. Each try draws from a seed of its own until the kill value
 * lets the birth live, the last one stands either way, and what the kill does not read is computed
 * once, after them. A tier brings only its syntax ({@link FXTriesSyntax}).
 */

/**
 * How far apart the seeds of one birth's tries lie. The first try draws from the particle's id, so
 * two births share a draw only when they are a multiple of the step apart. The step is small enough
 * for the WebGL1 hash to stay even.
 */
const TRY_SEED_STEP = 332_640;

const TRY_INDEX = "fx_try";

const PARTICLE_ID = ref("targetInput", FX_PARTICLE_ID_INPUT, FX_VALUE_TYPES.float);

/** The locals of a phase around the tries of its births. */
export interface FXBirthTries<L extends FXRatedLocal> extends FXRetryPlan<L> {
  readonly count: number;
  /** The local that rejects a try, when the graph kills at all. */
  readonly kill: string | undefined;
  /** The seed the tries draw from, and the slot the phase leaves the last one in. */
  readonly seed: {
    readonly input: Extract<FXExpr, { kind: "ref" }>;
    readonly buffer: string;
    readonly offset: number;
  };
}

/** How a tier writes the statements around a birth's tries. */
export interface FXTriesSyntax<L> {
  /** The keyword the try counter is declared with. */
  readonly counter: "let" | "int";
  readonly resolve: FXRefResolver;
  /** The seed `step`, an integer expression, past `id`, within the range ids come from. */
  seed(id: string, step: string): string;
  value(local: L): string;
  /** The declaration of `local`, to be assigned later when `value` is absent. */
  declare(local: L, value?: string): string;
}

/**
 * The tries `target` gives a birth, absent when it takes one. `locals` are the phase's body in
 * definition order, `kill` the local killing the newborn, `roots` the locals the phase writes, the
 * kill among them, and `rates` those of all its locals by {@link kernelRatePolicy}.
 */
export function planBirthTries<L extends FXRatedLocal>(
  target: FXKernelTarget,
  locals: readonly L[],
  kill: string | undefined,
  roots: readonly string[],
  rates: ReadonlyMap<string, FXRate>,
): FXBirthTries<L> | undefined {
  if (target.tries === undefined) {
    return undefined;
  }
  const seed = target.inputs.find((input) => input.name === FX_RANDOM_SEED_INPUT);
  const offset = seed?.offsets?.[0];
  if (seed === undefined || offset === undefined) {
    throw new Error(`planBirthTries: target "${target.name}" keeps no seed in a slot`);
  }
  return {
    ...planRetries(locals, kill, roots, rates, kernelRatePolicy(target)),
    count: target.tries,
    kill,
    seed: {
      input: ref("targetInput", seed.name, seed.type),
      buffer: seed.buffer ?? BUILTIN_BUFFER,
      offset,
    },
  };
}

/** The statements of a phase's body: its locals with the loop of `tries` between them. */
export function printBirthTries<L extends FXRatedLocal>(
  tries: FXBirthTries<L>,
  syntax: FXTriesSyntax<L>,
): string[] {
  const define = (local: L): string => syntax.declare(local, syntax.value(local));
  return [
    ...tries.shared.map(define),
    ...tryLoop(tries, syntax, define),
    ...tries.settled.map(define),
  ];
}

function tryLoop<L extends FXRatedLocal>(
  { tried, carried, unchanging, count, kill, seed: { input } }: FXBirthTries<L>,
  syntax: FXTriesSyntax<L>,
  define: (local: L) => string,
): string[] {
  const seed = syntax.resolve(input);
  const id = syntax.resolve(PARTICLE_ID);
  if (kill === undefined || tried.length === 0) {
    return [`${seed} = ${id};`];
  }
  const ends = [
    `!(${exceedsKillThreshold(kill)})`,
    ...unchanging.map((part) => exceedsKillThreshold(syntax.resolve(part))),
  ];
  return [
    ...tried.filter((local) => carried.has(local.name)).map((local) => syntax.declare(local)),
    `for (${syntax.counter} ${TRY_INDEX} = 0; ${TRY_INDEX} < ${count.toString()}; ${TRY_INDEX}++) {`,
    `  ${seed} = ${syntax.seed(id, `${TRY_INDEX} * ${TRY_SEED_STEP.toString()}`)};`,
    ...tried.map((local) =>
      carried.has(local.name) ? `  ${local.name} = ${syntax.value(local)};` : `  ${define(local)}`,
    ),
    `  if (${ends.join(" || ")}) break;`,
    "}",
  ];
}

/** What `locals` compute for a particle whose birth takes all of `tries`, if it has several. */
export function operationsWithTries(
  locals: readonly FXRatedLocal[],
  tries: FXBirthTries<FXRatedLocal> | undefined,
  functions: ReadonlyMap<string, FXFunctionDef>,
): number {
  const once = localsOperationCount(locals, functions);
  if (tries === undefined) {
    return once;
  }
  const tried = new Set(tries.tried.map((local) => local.name));
  const repeated = locals.filter((local) => tried.has(local.name));
  return once + (tries.count - 1) * localsOperationCount(repeated, functions);
}

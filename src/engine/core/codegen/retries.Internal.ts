import type { FXExpr } from "../ir/FXExpr";
import { liveLocals, localReads } from "./liveness.Internal";
import type { FXRate, FXRatedLocal, FXRatePolicy } from "./rates.Internal";
import { rateOf } from "./rates.Internal";

type FXRef = Extract<FXExpr, { kind: "ref" }>;

/**
 * An SSA plan around a loop that redraws a value until it is accepted. Each group is in definition
 * order, and a group reads only itself and the groups before it.
 */
export interface FXRetryPlan<L extends FXRatedLocal> {
  /** What the tries share, computed once ahead of them. */
  readonly shared: readonly L[];
  /** What each try computes anew: only what the rejection reads. Empty when the rejection does not
   *  change, so every try would end the same. */
  readonly tried: readonly L[];
  /** Everything else, computed once from the last try. */
  readonly settled: readonly L[];
  /** The `tried` locals read after the loop, the rejection among them. */
  readonly carried: ReadonlySet<string>;
  /** The parts of a rejection that is the largest of several values which no try changes: one of
   *  them over the threshold rejects every try. */
  readonly unchanging: readonly FXRef[];
}

/**
 * Splits `locals` around the tries of `rejection`, the local that rejects a try, if any does.
 * `roots` are the locals read from outside, the rejection among them. `rates` are the locals' by
 * `policy`, and what is pinned in it changes from try to try.
 */
export function planRetries<L extends FXRatedLocal>(
  locals: readonly L[],
  rejection: string | undefined,
  roots: Iterable<string>,
  rates: ReadonlyMap<string, FXRate>,
  policy: FXRatePolicy,
): FXRetryPlan<L> {
  const isRedrawn = (local: L): boolean => (rates.get(local.name) ?? Infinity) >= policy.pinned;
  const reads = localReads(locals);
  const needed = liveLocals(locals, reads, rejection === undefined ? [] : [rejection]);
  const judged = locals.filter((local) => needed.has(local.name));
  const tried = judged.filter(isRedrawn);
  const settled = locals.filter((local) => !needed.has(local.name));
  const readAfter = new Set([
    ...roots,
    ...settled.flatMap((local) => [...(reads.get(local.name) ?? [])]),
  ]);
  return {
    shared: judged.filter((local) => !isRedrawn(local)),
    tried,
    settled,
    carried: new Set(tried.map((local) => local.name).filter((name) => readAfter.has(name))),
    unchanging: unchangingParts(tried, rejection, rates, policy),
  };
}

function unchangingParts(
  tried: readonly FXRatedLocal[],
  rejection: string | undefined,
  rates: ReadonlyMap<string, FXRate>,
  policy: FXRatePolicy,
): readonly FXRef[] {
  const definitions = new Map(tried.map((local) => [local.name, local.expr]));
  const partsOf = (expression: FXExpr | undefined): readonly FXRef[] => {
    if (expression?.kind === "call" && expression.fn === "max") {
      return expression.args.flatMap(partsOf);
    }
    if (expression?.kind !== "ref") {
      return [];
    }
    if (rateOf(expression, rates, policy) < policy.pinned) {
      return [expression];
    }
    return expression.ref === "local" ? partsOf(definitions.get(expression.name)) : [];
  };
  return rejection === undefined ? [] : partsOf(definitions.get(rejection));
}

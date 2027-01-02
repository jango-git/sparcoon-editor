import type { FXExpr, FXPrecisionFlow } from "../ir/FXExpr";
import { FX_FUNCTIONS } from "../ir/FXFunctions.Internal";
import { childrenOf } from "../ir/visit.Internal";
import type { FXValueType } from "../socket/FXValueType";
import { isIntType, isMatrixType } from "../socket/FXValueType";
import type { FXTypedLocal } from "./drawStage.Internal";

/**
 * Which values of a shader stage medium precision is enough for. Two facts decide it. What reads a
 * value says how precise it has to be: a texture coordinate high, a color medium. What a value is
 * made of says whether it has digits to lose: a position far from the origin has none. The first
 * goes from a result to its operands, the second from the operands to the result, each as far as
 * the operations between let it (see {@link FXPrecisionFlow}). Both follow from the structure alone
 * and never from a number's value, as `FXProgramConstants` needs them to.
 */

/** A value read from outside the stage: an output slot, by the local or uniform it reads. */
export interface FXPrecisionRoot {
  readonly name: string;
  /** Whether medium precision is enough for what reads it. */
  readonly mediumPrecision: boolean;
}

/** A stage's locals with the ones of medium precision marked, and every name they read. */
export interface FXStagePrecision<L extends FXTypedLocal> {
  readonly locals: readonly L[];
  /** The locals, those carried into the stage and the uniforms medium precision is enough for. */
  readonly medium: ReadonlySet<string>;
}

/** The flow of `expr` for each of its children, in the order of `childrenOf`. One with none is needed
 *  at high precision whatever `expr` is needed at. */
export function precisionFlows(expr: FXExpr): readonly (FXPrecisionFlow | undefined)[] {
  switch (expr.kind) {
    case "lit":
    case "ref":
      return [];
    case "un":
    case "swizzle":
    case "column":
    case "construct":
      return childrenOf(expr).map(() => "passes");
    case "bin":
      switch (expr.op) {
        case "add":
        case "sub":
        case "mul":
          return ["passes", "passes"];
        case "div":
          return ["passes", undefined];
        case "mod":
        case "lt":
        case "le":
        case "gt":
        case "ge":
        case "eq":
          return [undefined, undefined];
      }
    /* The switch above is exhaustive over FXBinOp, so a new member fails to compile there */
    // eslint-disable-next-line no-fallthrough
    case "select":
      return [undefined, "passes", "passes"];
    case "ramp":
      return ["bounded"];
    case "call": {
      const flow = FX_FUNCTIONS.get(expr.fn)?.precisionFlow;
      return expr.args.map(() => flow);
    }
    case "raw":
      /* What is read of a sampler has the sampler's precision */
      return expr.deps.map((dep) => (dep.type.instantiable ? expr.precisionFlow : "bounded"));
  }
}

/**
 * Marks the `locals` of a stage (in definition order) medium precision is enough for. `isMediumInput`
 * tells the target inputs it is enough for; any other one keeps what is made of it at high.
 */
export function markMediumPrecision<L extends FXTypedLocal>(
  locals: readonly L[],
  roots: Iterable<FXPrecisionRoot>,
  isMediumInput: (name: string) => boolean,
): FXStagePrecision<L> {
  const high = highLocals(locals, isMediumInput);
  const medium = new Map<string, boolean>();
  const need = (name: string, enough: boolean): void => {
    medium.set(name, enough && !high.has(name) && medium.get(name) !== false);
  };
  const visit = (expr: FXExpr, enough: boolean): void => {
    if (expr.kind === "ref") {
      if (expr.ref === "local" || expr.ref === "uniform") {
        need(expr.name, enough && hasMediumPrecision(expr.type));
      }
      return;
    }
    const flows = precisionFlows(expr);
    childrenOf(expr).forEach((child, index) => {
      visit(child, enough && flows[index] !== undefined);
    });
  };
  for (const root of roots) {
    need(root.name, root.mediumPrecision);
  }
  for (const local of [...locals].reverse()) {
    visit(local.expr, medium.get(local.name) === true);
  }
  const names = new Set([...medium].filter(([, enough]) => enough).map(([name]) => name));
  return {
    locals: locals.map((local) =>
      names.has(local.name) ? { ...local, mediumPrecision: true } : local,
    ),
    medium: names,
  };
}

/** The `locals` made of a target input that medium precision is not enough for. */
function highLocals(
  locals: readonly FXTypedLocal[],
  isMediumInput: (name: string) => boolean,
): ReadonlySet<string> {
  const high = new Set<string>();
  const isHigh = (expr: FXExpr): boolean => {
    if (expr.kind === "ref") {
      return expr.ref === "targetInput" ? !isMediumInput(expr.name) : high.has(expr.name);
    }
    const flows = precisionFlows(expr);
    return childrenOf(expr).some((child, index) => flows[index] === "passes" && isHigh(child));
  };
  for (const local of locals) {
    if (isHigh(local.expr)) {
      high.add(local.name);
    }
  }
  return high;
}

/** Whether a value of `type` may be of medium precision: not an integer, which counts, nor a matrix,
 *  which places. */
function hasMediumPrecision(type: FXValueType): boolean {
  return !isIntType(type) && !isMatrixType(type);
}

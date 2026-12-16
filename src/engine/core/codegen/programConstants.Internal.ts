import type { FXExpr, FXRampExpr } from "../ir/FXExpr";
import { childrenOf, refNames, withChildren } from "../ir/visit.Internal";
import { FX_VALUE_TYPES } from "../socket/FXValueType";
import { FXConstantPool, type FXPooledValue } from "./constantPool.Internal";
import type { FXConstantArray, FXStoredConstants } from "./constantStorage.Internal";
import { computesOnCPU, type FXTypedLocal } from "./drawStage.Internal";
import { evaluateConstants } from "./evaluateConstants.Internal";
import { shortestFloat32 } from "./float32.Internal";
import { FXRampTable } from "./rampTable.Internal";

/**
 * Takes the authored numbers out of a program's code into uniform arrays. What goes where follows
 * from the code's structure alone and never from a number's value: a zero or a one left in the code
 * would tell apart two programs that differ in nothing else.
 */
export class FXProgramConstants {
  private readonly pool: FXConstantPool;
  private readonly ramps: FXRampTable;

  /** `name` tells these arrays apart from the program's others. */
  constructor(name: string) {
    this.pool = new FXConstantPool(`_N${name}`);
    this.ramps = new FXRampTable(`_R${name}`);
  }

  /** What the code taken so far reads. */
  public get stored(): FXStoredConstants {
    return {
      arrays: [this.pool.array, this.ramps.array]
        .filter((array) => array.length > 0)
        .map(withShortestNumbers),
      functions: this.ramps.functions,
    };
  }

  /**
   * `locals` (a stage's, in definition order) with their authored numbers read from the arrays:
   * each largest constant expression holding one is computed here and read whole. `roots` are the
   * locals read from outside; one that is left with no reader is dropped.
   */
  public take<L extends FXTypedLocal>(locals: readonly L[], roots: Iterable<string>): L[] {
    const constants = new Set<string>();
    const authored = new Set<string>();
    for (const local of locals) {
      if (computesOnCPU(local.expr, constants, NOTHING_ON_CPU)) {
        constants.add(local.name);
      }
      if (holdsAuthored(local.expr, authored)) {
        authored.add(local.name);
      }
    }

    const needed = new Set(roots);
    const folded: { readonly expr: FXExpr; readonly value: FXPooledValue }[] = [];
    const rewrite = (expr: FXExpr): FXExpr => {
      if (
        holdsAuthored(expr, authored) &&
        computesOnCPU(expr, constants, NOTHING_ON_CPU) &&
        !(expr.kind === "ref" && expr.ref === "local")
      ) {
        const value = this.pool.reserve(expr.type);
        folded.push({ expr, value });
        return value.read;
      }
      if (expr.kind === "ramp") {
        return this.takeRamp(expr, rewrite(expr.t));
      }
      const children = childrenOf(expr);
      return children.length === 0 ? expr : withChildren(expr, children.map(rewrite));
    };
    const kept: L[] = [];
    for (const local of [...locals].reverse()) {
      if (needed.has(local.name)) {
        const expr = rewrite(local.expr);
        refNames(expr, "local", needed);
        kept.push({ ...local, expr });
      }
    }

    const components = evaluateConstants(
      locals.filter((local) => constants.has(local.name)),
      folded.map(({ expr }) => expr),
    );
    folded.forEach(({ value }, index) => {
      this.pool.store(value, components[index] ?? []);
    });
    return kept.reverse();
  }

  private takeRamp(expr: FXRampExpr, t: FXExpr): FXExpr {
    const range = this.pool.reserve(FX_VALUE_TYPES.vec2);
    this.pool.store(range, this.ramps.add(expr));
    return this.ramps.read(expr, t, range.read);
  }
}

/** A constant reads no input at all, not even one the CPU has. */
const NOTHING_ON_CPU = { readsOnCPU: (): boolean => false };

/** Whether `expr` holds a number the author set, its own or one of the locals `authored`. */
function holdsAuthored(expr: FXExpr, authored: ReadonlySet<string>): boolean {
  switch (expr.kind) {
    case "lit":
      return expr.authored === true;
    case "ramp":
      return true;
    case "ref":
      return expr.ref === "local" && authored.has(expr.name);
    case "bin":
    case "un":
    case "call":
    case "swizzle":
    case "column":
    case "construct":
    case "select":
    case "raw":
      return childrenOf(expr).some((child) => holdsAuthored(child, authored));
  }
}

/** `array` with each number the shortest that reads back as the float the GPU holds. */
function withShortestNumbers(array: FXConstantArray): FXConstantArray {
  return { ...array, values: array.values.map((value) => Number(shortestFloat32(value))) };
}

import type { FXBinOp, FXExpr, FXRampExpr, FXRampPiece } from "../ir/FXExpr";
import { lit } from "../ir/FXExprBuilder";
import type { FXFunctionDef } from "../ir/FXFunctions.Internal";
import { rampFraction, rampValue } from "../ir/rampArithmetic.Internal";
import { childrenOf } from "../ir/visit.Internal";
import type { FXValueType } from "../socket/FXValueType";
import { isMatrixType, matrixDimension } from "../socket/FXValueType";

/**
 * The work of a compiled render program, in scalar operations by where it runs: once a draw on the
 * CPU (the draw stage), once a vertex and once a fragment.
 */
export interface FXRenderOperations {
  readonly draw: number;
  readonly vertex: number;
  readonly fragment: number;
}

/**
 * The work of one compiled behavior phase, in scalar operations: once a pass (the draw stage of
 * the GPU kernel, the loop preamble of the JS one) and once a particle.
 */
export interface FXKernelOperations {
  readonly pass: number;
  readonly particle: number;
}

/** The operations of each binary operator per component of its result: a divide is a reciprocal
 *  and a multiply, a modulo `x - y * floor(x / y)`. */
const BINARY_OPERATIONS: Readonly<Record<FXBinOp, number>> = {
  add: 1,
  sub: 1,
  mul: 1,
  div: 2,
  mod: 5,
  lt: 1,
  le: 1,
  gt: 1,
  ge: 1,
  eq: 1,
};

/**
 * A rough ALU count of one expression, in scalar operations. A binary operator costs its
 * {@link BINARY_OPERATIONS} per component of the result, a select and a negation one. A matrix
 * product costs one multiply-add per term: N^2 for `matN * vecN` and N^3 for `matN * matN`. A call
 * costs what its entry in `functions` declares, a `raw` what its author declared. Literals, refs,
 * swizzles, constructors and column reads cost nothing.
 */
export function operationCount(
  expression: FXExpr,
  functions: ReadonlyMap<string, FXFunctionDef>,
): number {
  if (expression.kind === "ramp") {
    return rampOperationCount(expression, functions);
  }
  const own = ((): number => {
    switch (expression.kind) {
      case "bin":
        return expression.op === "mul"
          ? productOperations(expression.a.type, expression.b.type, expression.type)
          : BINARY_OPERATIONS[expression.op] * expression.type.components;
      case "un":
      case "select":
        return expression.type.components;
      case "call": {
        const definition = functions.get(expression.fn);
        if (definition === undefined) {
          throw new Error(`operationCount: "${expression.fn}" is no function of the registry`);
        }
        return definition.operations({
          args: expression.args.map((argument) => argument.type),
          result: expression.type,
        });
      }
      case "raw":
        return expression.operations;
      case "lit":
      case "ref":
      case "swizzle":
      case "column":
      case "construct":
        return 0;
    }
  })();
  return childrenOf(expression).reduce((sum, child) => sum + operationCount(child, functions), own);
}

/** The sum of {@link operationCount} over `locals`. */
export function localsOperationCount(
  locals: readonly { readonly expr: FXExpr }[],
  functions: ReadonlyMap<string, FXFunctionDef>,
): number {
  return locals.reduce((sum, local) => sum + operationCount(local.expr, functions), 0);
}

/** A ramp's arithmetic, the fraction of each piece counted once however often it is read. */
function rampOperationCount(
  ramp: FXRampExpr,
  functions: ReadonlyMap<string, FXFunctionDef>,
): number {
  const read = new Set<FXRampPiece>();
  const value = rampValue(ramp, (piece) => {
    read.add(piece);
    return lit(0);
  });
  return [...read].reduce(
    (sum, piece) => sum + operationCount(rampFraction(ramp.t, piece), functions),
    operationCount(value, functions),
  );
}

function productOperations(a: FXValueType, b: FXValueType, result: FXValueType): number {
  if (isMatrixType(a) && isMatrixType(b)) {
    return matrixDimension(a.components) ** 3;
  }
  if (isMatrixType(a) && b.components === matrixDimension(a.components)) {
    return a.components;
  }
  if (isMatrixType(b) && a.components === matrixDimension(b.components)) {
    return b.components;
  }
  return result.components;
}

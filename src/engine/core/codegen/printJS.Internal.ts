import type { FXBinOp, FXExpr } from "../ir/FXExpr";
import type { FXFunctionDef } from "../ir/FXFunctions.Internal";
import type { FXJSHelperName } from "../ir/FXHelpers.Internal";
import { shortestFloat32 } from "./float32.Internal";
import { type FXRefResolver, REF_BY_NAME } from "./printGLSL.Internal";

/**
 * Mirrors `printGLSLBaseline` but only ever sees scalarized (float-only) trees - `scalarize` has
 * already split vectors, so a swizzle/construct/column reaching here is a bug and throws.
 */
export interface FXJSPrintResult {
  readonly code: string;
  /** The helpers the code may call. */
  readonly helpers: ReadonlySet<FXJSHelperName>;
}

export function printJS(
  expression: FXExpr,
  functions: ReadonlyMap<string, FXFunctionDef>,
  resolveRef: FXRefResolver = REF_BY_NAME,
): FXJSPrintResult {
  const helpers = new Set<FXJSHelperName>();
  const useHelpers = (definition: FXFunctionDef): void => {
    for (const helper of definition.jsHelper ?? []) {
      helpers.add(helper);
    }
  };

  const printMod = (a: string, b: string): string => {
    // JS `%` differs from GLSL mod on negatives; reuse the registry's helper.
    const definition = functions.get("mod");
    if (definition !== undefined) {
      useHelpers(definition);
      return definition.js([a, b]);
    }
    return `(${a} - ${b} * Math.floor(${a} / ${b}))`;
  };

  const printBin = (op: FXBinOp, a: string, b: string): string => {
    switch (op) {
      case "add":
        return `(${a} + ${b})`;
      case "sub":
        return `(${a} - ${b})`;
      case "mul":
        return `(${a} * ${b})`;
      case "div":
        return `(${a} / ${b})`;
      case "mod":
        return printMod(a, b);
      case "lt":
        return `(${a} < ${b} ? 1 : 0)`;
      case "le":
        return `(${a} <= ${b} ? 1 : 0)`;
      case "gt":
        return `(${a} > ${b} ? 1 : 0)`;
      case "ge":
        return `(${a} >= ${b} ? 1 : 0)`;
      case "eq":
        return `(${a} === ${b} ? 1 : 0)`;
    }
  };

  const print = (node: FXExpr): string => {
    switch (node.kind) {
      case "lit":
        requireScalar(node, "literal");
        return jsNumber(node.values[0]);
      case "ref":
        // A sampler is opaque: one JS value (a surface table), no components to scalarize.
        if (node.type.instantiable) {
          requireScalar(node, "reference");
        }
        return resolveRef(node);
      case "bin":
        return printBin(node.op, print(node.a), print(node.b));
      case "un":
        switch (node.op) {
          // FXUnOp has one member, so the case is always true.
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          case "neg":
            // Space after `-`: `(--1)` is a syntax error.
            return `(- ${print(node.a)})`;
        }
      // The switch above is exhaustive over FXUnOp; a new member fails to compile there.
      // eslint-disable-next-line no-fallthrough
      case "call": {
        const definition = functions.get(node.fn);
        if (definition === undefined) {
          throw new Error(`sparcoon IR: unknown function "${node.fn}" in JS printer`);
        }
        const argumentStrings = node.args.map(print);
        useHelpers(definition);
        return definition.js(argumentStrings);
      }
      case "select":
        return `(${print(node.cond)} !== 0 ? ${print(node.a)} : ${print(node.b)})`;
      case "swizzle":
      case "construct":
      case "ramp":
      case "column":
        throw new Error(`sparcoon IR: ${node.kind} reached the JS printer un-scalarized`);
      case "raw": {
        if (node.language !== "js") {
          throw new Error(`sparcoon IR: raw ${node.language} expression is not printable as JS`);
        }
        const dependencies = node.deps.map(print);
        return node.code.replace(/\$\d+/g, (token) => {
          const index = Number(token.slice(1));
          const dependency = dependencies[index];
          if (dependency === undefined) {
            throw new Error(
              `sparcoon IR: raw JS references ${token} but has ${dependencies.length} deps`,
            );
          }
          return dependency;
        });
      }
    }
  };

  return { code: print(expression), helpers };
}

function requireScalar(expression: FXExpr, what: string): void {
  if (expression.type.components !== 1) {
    throw new Error(`sparcoon IR: non-scalar ${what} reached the JS printer`);
  }
}

/**
 * A literal as the GPU kernel spells the same constant (see `shortestFloat32`): the JS kernel then
 * starts from the very values the GPU one does. An integer (a slot offset, a hash constant) is
 * written as it is - short already, and exact past float32's range.
 */
function jsNumber(value: number | undefined): string {
  return value !== undefined && Number.isFinite(value) && !Number.isInteger(value)
    ? shortestFloat32(value)
    : String(value);
}

/**
 * `const <name> = (<code>);` for each of `locals` (scalarized), in order - the JS backends' one way
 * to print a local - with every helper they call added to `helpers`.
 */
export function printJSLocals(
  locals: readonly { readonly name: string; readonly expr: FXExpr }[],
  functions: ReadonlyMap<string, FXFunctionDef>,
  resolveRef: FXRefResolver,
  helpers: Set<FXJSHelperName>,
): string[] {
  return locals.map(
    ({ name, expr }) => `const ${name} = ${printJSValue(expr, functions, resolveRef, helpers)};`,
  );
}

/** A local's value in parentheses, with the helpers it calls added to `helpers`. */
export function printJSValue(
  expr: FXExpr,
  functions: ReadonlyMap<string, FXFunctionDef>,
  resolveRef: FXRefResolver,
  helpers: Set<FXJSHelperName>,
): string {
  const printed = printJS(expr, functions, resolveRef);
  for (const helper of printed.helpers) {
    helpers.add(helper);
  }
  return `(${printed.code})`;
}

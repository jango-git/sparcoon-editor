import type { FXExpr } from "../ir/FXExpr";
import { FX_FUNCTIONS } from "../ir/FXFunctions.Internal";
import type { FXJSHelperName } from "../ir/FXHelpers.Internal";
import { buildFunction } from "./buildFunction.Internal";
import type { FXScalarLocal } from "./cse.Internal";
import { REF_BY_NAME } from "./printGLSL.Internal";
import { printJSLocals } from "./printJS.Internal";
import type { FXRatedLocal } from "./rates.Internal";
import { scalarComponentName, scalarize } from "./scalarize.Internal";

/**
 * The values of `expressions`, constant ones that read nothing but the constant `locals` (in
 * definition order): each one's components, a matrix column by column. Computed as the draw stage
 * would compute them every tick.
 */
export function evaluateConstants(
  locals: readonly FXRatedLocal[],
  expressions: readonly FXExpr[],
): number[][] {
  if (expressions.length === 0) {
    return [];
  }
  const scalars: FXScalarLocal[] = [];
  const define = (name: string, expr: FXExpr): string[] =>
    scalarize(expr).map((part, index, parts) => {
      const component = parts.length === 1 ? name : scalarComponentName(name, index);
      scalars.push({ name: component, expr: part });
      return component;
    });
  for (const local of locals) {
    define(local.name, local.expr);
  }
  const results = expressions.map((expr, index) => define(`result$${String(index)}`, expr));
  const helpers = new Set<FXJSHelperName>();
  const statements = printJSLocals(scalars, FX_FUNCTIONS, REF_BY_NAME, helpers);
  const rows = results.map((names) => `[${names.join(", ")}]`);
  const evaluate = buildFunction(
    [...helpers],
    [],
    [...statements, `return [${rows.join(", ")}];`].join("\n"),
  ) as () => number[][];
  return evaluate();
}

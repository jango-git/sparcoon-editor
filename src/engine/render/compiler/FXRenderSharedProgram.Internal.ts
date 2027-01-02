import type { FXTypedLocal } from "../../core/codegen/drawStage.Internal";
import { FXProgramConstants } from "../../core/codegen/programConstants.Internal";
import { canonicalNames } from "../../core/codegen/uniqueName.Internal";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";
import type { FXCompiledProgram, FXCompiledStage } from "./FXCompiledShader";
import type { FXPrintedStage, FXRenderTierFinish } from "./FXRenderCompileShared.Internal";

/**
 * A stage of a program that keeps the authored numbers in uniforms: `locals`, of which `roots` are
 * read from outside the stage, printed with those numbers in arrays of `tier`'s uniforms. `name`
 * tells the arrays apart from the other stages'.
 */
export function printSharedStage<L extends FXTypedLocal>(
  tier: FXRenderTierFinish<L>,
  name: string,
  locals: readonly L[],
  roots: readonly string[],
  carried: ReadonlyMap<string, string>,
): FXPrintedStage {
  const constants = new FXProgramConstants(name);
  const printed = tier.printStage(constants.take(locals, roots), carried);
  const { arrays, functions } = constants.stored;
  for (const array of arrays) {
    tier.uniforms.allocate({
      name: array.name,
      type: FX_VALUE_TYPES.vec4,
      length: array.length,
      value: array.values,
    });
  }
  return {
    ...printed,
    functions,
    mediumUniforms: new Set(
      arrays.filter((array) => array.mediumPrecision === true).map((array) => array.name),
    ),
  };
}

/** `program` with its generated names counted anew (see `canonicalNames`) and its slots by name:
 *  the same text for every graph of the same code. */
export function canonicalProgram(program: FXCompiledProgram): FXCompiledProgram {
  const rename = canonicalNames();
  const stage = (compiled: FXCompiledStage): FXCompiledStage => ({
    ...compiled,
    body: compiled.body.map(rename),
  });
  return {
    vertex: stage(program.vertex),
    fragment: stage(program.fragment),
    outputs: Object.fromEntries(
      Object.entries(program.outputs)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([slot, code]) => [slot, rename(code)]),
    ),
    varyings: program.varyings.map((varying) => ({ ...varying, name: rename(varying.name) })),
  };
}

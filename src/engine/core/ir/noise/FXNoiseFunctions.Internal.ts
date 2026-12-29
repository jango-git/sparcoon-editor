import { FX_FBM_MAX_OCTAVES } from "sparcoon/helpers";

import { NUMERIC_TYPE_BY_COMPONENTS } from "../../socket/FXValueType";
import type { FXCallSignature } from "../FXExprBuilder";
import type { FXCallShape, FXFunctionDef } from "../FXFunctions.Internal";
import type { FXJSHelperName } from "../FXHelpers.Internal";
import { fixedCurlGLSLName, fixedCurlHelper, fixedCurlName } from "./FXCurlNoise.Internal";
import {
  fixedFbmGLSLName,
  fixedFbmHelper,
  fixedFbmName,
  FX_FIXED_OCTAVE_COUNTS,
  type FXFixedOctaves,
} from "./FXFractalNoise.Internal";
import {
  FX_SEED_HASH_CALL_OPERATIONS,
  FX_SEED_HASH_COMPONENTS,
  type FXSeedHashComponents,
  seedHashFunctionName,
  seedHashGLSLName,
} from "./FXSeedHash.Internal";
import { FX_NOISE_CALL_OPERATIONS, FX_NOISED_CALL_OPERATIONS } from "./FXValueNoise.Internal";
import {
  FX_VORONOI_CALL_OPERATIONS,
  FX_VORONOI_METRICS,
  FX_VORONOI_QUALITIES,
  type FXVoronoiVariant,
  voronoiFunctionName,
  voronoiGLSLName,
  voronoiHelper,
  voronoiJSCodes,
} from "./FXVoronoiNoise.Internal";

/** Registry entries of the noise family: signatures, spellings and the helpers they call. */

const JS_NOISE: readonly FXJSHelperName[] = ["fxNoise1", "fxNoise2", "fxNoise3"];
const JS_FRACTAL: readonly FXJSHelperName[] = ["fxFractal1", "fxFractal2", "fxFractal3"];

const FRACTAL_PARAMS = ["float", "float", "float"] as const; // octaves, lacunarity, gain
const FIXED_FRACTAL_PARAMS = ["float", "float"] as const; // lacunarity, gain
type Position = "float" | "vec2" | "vec3";

/** Per-octave loop bookkeeping of the fractal helpers. */
const OCTAVE_OVERHEAD = 5;

/**
 * The width of a noise call's position: its leading arguments, a vector where GLSL calls it and
 * one float per component where the JS kernel calls it, before `trailing` scalar arguments. A
 * `vectorResult` function called for one component in JS takes that component's index last.
 */
function positionWidth(call: FXCallShape, trailing: number, vectorResult: boolean): number {
  const width = call.args.reduce((sum, argument) => sum + argument.components, 0) - trailing;
  return vectorResult && call.result.components === 1 ? width - 1 : width;
}

/** The entry of `table` for the width of the call's position (see {@link positionWidth}). */
function byPositionWidth(
  table: Readonly<Record<number, number>>,
  call: FXCallShape,
  trailing: number,
  vectorResult: boolean,
): number {
  const width = positionWidth(call, trailing, vectorResult);
  const count = table[width];
  if (count === undefined) {
    throw new Error(`sparcoon IR: no noise operation count for width ${width.toString()}`);
  }
  return count;
}

/** One fBm call of `octaves` octaves, each a value-noise sample. The octave count of `fbm` is a
 *  value the call reads, so it counts the most octaves it may run. */
function fbmOperations(octaves: number, trailing: number, call: FXCallShape): number {
  return (
    octaves * (byPositionWidth(FX_NOISE_CALL_OPERATIONS, call, trailing, false) + OCTAVE_OVERHEAD)
  );
}

/** `name<dimensions>(args)`, dimensions recovered from the flattened arity. */
function jsByArity(name: string, extraArgs: number): (args: readonly string[]) => string {
  return (args) => `${name}${(args.length - extraArgs).toString()}(${args.join(", ")})`;
}

/**
 * JS of a fixed-octave variant: the runtime-octave function with the count inserted after the
 * position (`trailing` = flattened args after it: lacunarity, gain[, component]).
 */
function jsFixedOctaves(
  name: string,
  octaves: FXFixedOctaves,
  trailing: number,
): (args: readonly string[]) => string {
  return (args) => {
    const position = args.slice(0, -trailing);
    return `${name}${position.length.toString()}(${[...position, octaves.toString(), ...args.slice(-trailing)].join(", ")})`;
  };
}

function signaturesOver(
  positions: readonly Position[],
  params: readonly "float"[],
  result: (position: Position) => Position,
): FXCallSignature[] {
  return positions.map((position) => ({ args: [position, ...params], result: result(position) }));
}

function fixedFbmDefinition(octaves: FXFixedOctaves): FXFunctionDef {
  return {
    name: fixedFbmName(octaves),
    signatures: signaturesOver(["float", "vec2", "vec3"], FIXED_FRACTAL_PARAMS, () => "float"),
    operations: (call) => fbmOperations(octaves, FIXED_FRACTAL_PARAMS.length, call),
    packed: true,
    glslBaseline: fixedFbmGLSLName(octaves),
    glslBaselineHelper: fixedFbmHelper(octaves),
    jsHelper: JS_FRACTAL,
    js: jsFixedOctaves("fxFractal", octaves, FIXED_FRACTAL_PARAMS.length),
  };
}

/** One curl call per octave: one gradient sample in 2D, one per potential channel in 3D, and the
 *  curl. */
function fixedCurlDefinition(octaves: FXFixedOctaves): FXFunctionDef {
  return {
    name: fixedCurlName(octaves),
    signatures: signaturesOver(["vec2", "vec3"], FIXED_FRACTAL_PARAMS, (position) => position),
    operations: (call): number => {
      const width = positionWidth(call, FIXED_FRACTAL_PARAMS.length, true);
      const samples = width === 2 ? 1 : 3;
      const sample = byPositionWidth(
        FX_NOISED_CALL_OPERATIONS,
        call,
        FIXED_FRACTAL_PARAMS.length,
        true,
      );
      return octaves * (samples * sample + 3 * width + OCTAVE_OVERHEAD);
    },
    packed: true,
    glslBaseline: fixedCurlGLSLName(octaves),
    glslBaselineHelper: fixedCurlHelper(octaves),
    jsHelper: ["fxCurl2", "fxCurl3"],
    // + the component index.
    js: jsFixedOctaves("fxCurl", octaves, FIXED_FRACTAL_PARAMS.length + 1),
  };
}

function voronoiDefinition(variant: FXVoronoiVariant): FXFunctionDef {
  const [quality, metric] = voronoiJSCodes(variant);
  return {
    name: voronoiFunctionName(variant),
    signatures: [
      { args: ["vec2", "float"], result: "vec3" },
      { args: ["vec3", "float"], result: "vec3" },
    ],
    operations: (call) =>
      byPositionWidth(FX_VORONOI_CALL_OPERATIONS[variant.quality], call, 1, true),
    packed: true,
    glslBaseline: voronoiGLSLName(variant),
    glslBaselineHelper: voronoiHelper(variant, "BASELINE"),
    glslStandardHelper: voronoiHelper(variant, "STANDARD"),
    jsHelper: ["fxVoronoi2", "fxVoronoi3"],
    // Flattened args: position components, jitter, component index.
    js: (args): string => {
      const position = args.slice(0, -2);
      const [jitter, component] = args.slice(-2);
      return `fxVoronoi${position.length.toString()}(${[...position, jitter, quality.toString(), metric.toString(), component].join(", ")})`;
    },
  };
}

function seedHashDefinition(components: FXSeedHashComponents): FXFunctionDef {
  return {
    name: seedHashFunctionName(components),
    signatures: [{ args: ["vec3", "float"], result: NUMERIC_TYPE_BY_COMPONENTS[components] }],
    operations: () => FX_SEED_HASH_CALL_OPERATIONS[components],
    packed: true,
    glslBaseline: seedHashGLSLName(components),
    glslBaselineHelper: "FX_GLSL_BASELINE_SEED_HASH",
    glslStandardHelper: "FX_GLSL_STANDARD_SEED_HASH",
    jsHelper: [seedHashGLSLName(components)],
    js: (args) => `${seedHashGLSLName(components)}(${args.join(", ")})`,
  };
}

export function noiseFunctionDefinitions(): FXFunctionDef[] {
  const definitions: FXFunctionDef[] = [
    {
      name: "noise",
      signatures: [
        { args: ["float"], result: "float" },
        { args: ["vec2"], result: "float" },
        { args: ["vec3"], result: "float" },
      ],
      operations: (call) => byPositionWidth(FX_NOISE_CALL_OPERATIONS, call, 0, false),
      packed: true,
      glslBaselineHelper: "FX_GLSL_BASELINE_NOISE",
      glslStandardHelper: "FX_GLSL_STANDARD_NOISE",
      jsHelper: JS_NOISE,
      js: jsByArity("fxNoise", 0),
    },
    {
      name: "fbm",
      signatures: signaturesOver(["float", "vec2", "vec3"], FRACTAL_PARAMS, () => "float"),
      operations: (call) => fbmOperations(FX_FBM_MAX_OCTAVES, FRACTAL_PARAMS.length, call),
      packed: true,
      glslBaseline: "fxFbm",
      glslBaselineHelper: "FX_GLSL_FBM",
      jsHelper: JS_FRACTAL,
      js: jsByArity("fxFractal", FRACTAL_PARAMS.length),
    },
  ];
  for (const octaves of FX_FIXED_OCTAVE_COUNTS) {
    definitions.push(fixedFbmDefinition(octaves), fixedCurlDefinition(octaves));
  }
  for (const quality of FX_VORONOI_QUALITIES) {
    for (const metric of FX_VORONOI_METRICS) {
      definitions.push(voronoiDefinition({ quality, metric }));
    }
  }
  for (const components of FX_SEED_HASH_COMPONENTS) {
    definitions.push(seedHashDefinition(components));
  }
  return definitions;
}

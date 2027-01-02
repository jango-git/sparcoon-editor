import { FX_SURFACE_TEXEL_FLOATS, fxSurfaceInputNames } from "sparcoon";

import type { FXGLSLTypeName, FXValueType } from "../socket/FXValueType";
import { isMatrixType, matrixDimension, NUMERIC_VALUE_TYPES } from "../socket/FXValueType";
import type { FXPrecisionFlow } from "./FXExpr";
import type { FXCallSignature } from "./FXExprBuilder";
import type { FXGLSLHelperName, FXJSHelperName } from "./FXHelpers.Internal";
import {
  dotOperationsOf,
  fixedOperations,
  FX_CLAMP_WEIGHT,
  FX_CROSS_OPERATIONS,
  FX_SQRT_WEIGHT,
  FX_TEXTURE_FETCH_OPERATIONS,
} from "./FXOperationWeights.Internal";
import { sceneDepthFunctionDefinitions } from "./FXSceneDepthFunctions.Internal";
import { FX_SURFACE_READERS } from "./FXSurfaceReaders";
import { noiseFunctionDefinitions } from "./noise/FXNoiseFunctions.Internal";
import { FX_SEED_HASH_CALL_OPERATIONS } from "./noise/FXSeedHash.Internal";

/** The argument and result types of one call, which its {@link FXFunctionDef.operations} reads. */
export interface FXCallShape {
  readonly args: readonly FXValueType[];
  readonly result: FXValueType;
}

/**
 * The backend-neutral function registry: each entry names a function, its signatures, and how
 * it prints to GLSL and to (scalarized) JS - `js` only ever prints the scalar overload.
 */
export interface FXFunctionDef {
  readonly name: string;
  /** Allowed overloads: exact argument types -> result type. */
  readonly signatures: readonly FXCallSignature[];
  /**
   * Baseline-tier (GLSL ES 1.00 / WebGL1) printing: a builtin name (`"atan"`) or a template over
   * printed args. Defaults to `name(...)` when omitted. Also the fallback the standard tier reads
   * when it has no `glslStandard` override of its own (see {@link glslStandard}).
   */
  readonly glslBaseline?: string | ((args: readonly string[]) => string);
  /** JS printing of the scalar overload, over already-printed argument strings. */
  readonly js: (args: readonly string[]) => string;
  /** The helper the baseline-tier GLSL calls. */
  readonly glslBaselineHelper?: FXGLSLHelperName;
  /** The helpers the JS may call. */
  readonly jsHelper?: readonly FXJSHelperName[];
  /**
   * GLSL form {@link printGLSLStandard} prefers over `glslBaseline`, for a function that differs
   * between tiers or exists only on the standard tier (see {@link standardOnly}).
   */
  readonly glslStandard?: string | ((args: readonly string[]) => string);
  /** The helper {@link printGLSLStandard} links in place of `glslBaselineHelper`. */
  readonly glslStandardHelper?: FXGLSLHelperName;
  /**
   * Scalarizes as one opaque call rather than element-wise: vector arguments are flattened into
   * scalar ones, and a vecN result becomes N calls with the component index appended.
   */
  readonly packed?: true;
  /**
   * True for a function with no baseline-tier (GLSL ES 1.00) form, such as a bitwise op or
   * `texelFetch`. It is left out of {@link baselineSignaturesFrom}, so calling it under the
   * baseline compiler throws at build time unless the node supplies a `baselineBuild`.
   */
  readonly standardOnly?: true;
  /**
   * True for a function whose result is not determined by its arguments (`rand`): every call is
   * a fresh draw, even a zero-arg one. Never merged by CSE or hoisted out of the loop, like `raw`.
   */
  readonly impure?: true;
  /**
   * True for a function a component of whose result reads other components of its arguments - a
   * vector reduction (`length`, `dot`), `normalize`, `cross`, a matrix function. Every other
   * function is element-wise (vector arguments component for component, a scalar one splatted) or
   * {@link packed}; `scalarize` expands each of these by its own formula.
   */
  readonly crossComponent?: true;
  /** Absent: the function takes its arguments at high precision. */
  readonly precisionFlow?: FXPrecisionFlow;
  /** The scalar operations one call costs (see `operationCount`). */
  readonly operations: (call: FXCallShape) => number;
}

/** `weight` operations per component of the result: 1 for a builtin that runs as one instruction a
 *  lane, more for a transcendental one. */
export function perComponent(weight: number): (call: FXCallShape) => number {
  return ({ result }) => weight * result.components;
}

/** The weight of a transcendental builtin (`sin`, `exp`, `pow`, ...) on the special-function unit. */
const TRANSCENDENTAL = 4;

/** `mix`: `a + t * (b - a)`, a subtract, a multiply and an add. */
const MIX_WEIGHT = 3;

/** `smoothstep`: the scaled and clamped position and the Hermite polynomial. */
const SMOOTHSTEP_WEIGHT = 8;

/** The side of the matrix `type`, which every matrix function takes. */
function matrixSideOf(type: FXValueType | undefined): 2 | 3 | 4 {
  const side = type !== undefined && isMatrixType(type) ? matrixDimension(type.components) : 0;
  if (side !== 2 && side !== 3 && side !== 4) {
    throw new Error("sparcoon IR: a matrix function takes a mat2, mat3 or mat4");
  }
  return side;
}

/** The components of the first argument of a call, a vector reduction's width. */
function firstArgumentComponents({ args }: FXCallShape): number {
  return args[0]?.components ?? 1;
}

/** A dot product of the first argument's width. */
function dotOperations(call: FXCallShape): number {
  return dotOperationsOf(firstArgumentComponents(call));
}

/** Cofactor-expansion counts of the baseline-safe matrix helpers, by side. */
const DETERMINANT_OPERATIONS = { 2: 3, 3: 14, 4: 50 } as const;
const INVERSE_OPERATIONS = { 2: 10, 3: 45, 4: 160 } as const;

/** A fresh draw: the lattice key of the slot, seed and counter, a PCG round and the unit scale, as a
 *  one-component seed hash. */
const RAND_OPERATIONS = FX_SEED_HASH_CALL_OPERATIONS[1];

/** A read of a uniform array by its index. */
const UNIFORM_ARRAY_READ_OPERATIONS = 1;

const NUMERIC = NUMERIC_VALUE_TYPES;
const VECTORS: readonly FXGLSLTypeName[] = ["vec2", "vec3", "vec4"];

/** `f(T) -> T` for every float/vecN type. */
function elementwiseUnary(): FXCallSignature[] {
  return NUMERIC.map((type) => ({ args: [type], result: type }));
}

/** `f(T, T) -> T` for every float/vecN type. */
function elementwiseBinary(): FXCallSignature[] {
  return NUMERIC.map((type) => ({ args: [type, type], result: type }));
}

function rightScalar(): FXCallSignature[] {
  return VECTORS.map((type) => ({ args: [type, "float"] as const, result: type }));
}

/** Scalar-only JS helper: used where the value has no `Math.*` counterpart. */
function noScalarJS(name: string): (args: readonly string[]) => string {
  return (): string => {
    throw new Error(`sparcoon IR: "${name}" has no scalar JS form; the scalarizer must expand it`);
  };
}

/** The printed form of a function its compiler replaces before printing. */
function neverPrinted(name: string): () => string {
  return (): string => {
    throw new Error(`sparcoon IR: a call of "${name}" is replaced before printing`);
  };
}

/**
 * GLSL/JS names line up (`Math.<fn>`) for these pure unary ops. `round` is excluded - GLSL ES
 * 1.00 has no `round()`, so it prints specially below.
 */
const UNARY_MATH: readonly string[] = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "exp",
  "log",
  "sqrt",
  "abs",
  "floor",
  "ceil",
  "sign",
];

/** Those of {@link UNARY_MATH} that precision passes through. */
const PRECISION_PASSING_UNARY_MATH: ReadonlySet<string> = new Set(["sqrt", "abs"]);

/** The weight of each of {@link UNARY_MATH} that is no single instruction. */
const UNARY_MATH_WEIGHTS: Readonly<Record<string, number>> = {
  sin: TRANSCENDENTAL,
  cos: TRANSCENDENTAL,
  tan: TRANSCENDENTAL,
  asin: TRANSCENDENTAL,
  acos: TRANSCENDENTAL,
  atan: TRANSCENDENTAL,
  exp: TRANSCENDENTAL,
  log: TRANSCENDENTAL,
  sqrt: FX_SQRT_WEIGHT,
};

/** mat2 / mat3 / mat4 - the square matrix types the matrix functions overload over. */
const MATRICES: readonly FXGLSLTypeName[] = ["mat2", "mat3", "mat4"];

function buildFunctions(): Map<string, FXFunctionDef> {
  const definitions: FXFunctionDef[] = [];

  for (const name of UNARY_MATH) {
    definitions.push({
      name,
      signatures: elementwiseUnary(),
      operations: perComponent(UNARY_MATH_WEIGHTS[name] ?? 1),
      js: (args) => `Math.${name}(${args[0]})`,
      ...(PRECISION_PASSING_UNARY_MATH.has(name) ? { precisionFlow: "passes" as const } : {}),
    });
  }

  definitions.push({
    name: "fract",
    signatures: elementwiseUnary(),
    operations: perComponent(1),
    js: (args) => `fxFract(${args[0]})`,
    jsHelper: ["fxFract"],
  });

  // GLSL ES 1.00 has no round(), and ES 3.00's round-half-to-even differs from Math.round;
  // floor(x + 0.5) is round-half-up on both and matches Math.round exactly.
  definitions.push({
    name: "round",
    signatures: elementwiseUnary(),
    operations: perComponent(2),
    glslBaseline: (args) => `floor(${args[0]} + 0.5)`,
    js: (args) => `Math.round(${args[0]})`,
  });

  // Paired element-wise, with a right-hand scalar splat where GLSL allows it.
  definitions.push({
    name: "min",
    signatures: [...elementwiseBinary(), ...rightScalar()],
    operations: perComponent(1),
    js: (args) => `Math.min(${args[0]}, ${args[1]})`,
    precisionFlow: "passes",
  });
  definitions.push({
    name: "max",
    signatures: [...elementwiseBinary(), ...rightScalar()],
    operations: perComponent(1),
    js: (args) => `Math.max(${args[0]}, ${args[1]})`,
    precisionFlow: "passes",
  });
  definitions.push({
    name: "pow",
    signatures: elementwiseBinary(),
    operations: perComponent(TRANSCENDENTAL),
    js: (args) => `Math.pow(${args[0]}, ${args[1]})`,
    precisionFlow: "passes",
  });
  definitions.push({
    name: "mod",
    signatures: [...elementwiseBinary(), ...rightScalar()],
    operations: perComponent(5),
    js: (args) => `fxMod(${args[0]}, ${args[1]})`,
    jsHelper: ["fxMod"],
  });
  definitions.push({
    name: "step",
    operations: perComponent(1),
    // step(edge, x): a left-hand scalar edge splats against a vector x.
    signatures: [
      ...elementwiseBinary(),
      ...VECTORS.map((type) => ({ args: ["float", type] as const, result: type })),
    ],
    js: (args) => `(${args[1]} < ${args[0]} ? 0.0 : 1.0)`,
  });

  definitions.push({
    name: "atan2",
    signatures: [{ args: ["float", "float"], result: "float" }],
    operations: perComponent(TRANSCENDENTAL),
    glslBaseline: "atan",
    js: (args) => `Math.atan2(${args[0]}, ${args[1]})`,
  });

  definitions.push({
    name: "clamp",
    operations: perComponent(FX_CLAMP_WEIGHT),
    signatures: [
      ...NUMERIC.map((type) => ({ args: [type, type, type] as const, result: type })),
      ...VECTORS.map((type) => ({ args: [type, "float", "float"] as const, result: type })),
    ],
    js: (args) => `Math.min(Math.max(${args[0]}, ${args[1]}), ${args[2]})`,
    precisionFlow: "bounded",
  });
  definitions.push({
    name: "mix",
    operations: perComponent(MIX_WEIGHT),
    signatures: [
      ...NUMERIC.map((type) => ({ args: [type, type, type] as const, result: type })),
      ...VECTORS.map((type) => ({ args: [type, type, "float"] as const, result: type })),
    ],
    js: (args) => `fxMix(${args[0]}, ${args[1]}, ${args[2]})`,
    jsHelper: ["fxMix"],
    precisionFlow: "passes",
  });
  definitions.push({
    name: "smoothstep",
    operations: perComponent(SMOOTHSTEP_WEIGHT),
    signatures: [
      ...NUMERIC.map((type) => ({ args: [type, type, type] as const, result: type })),
      ...VECTORS.map((type) => ({ args: ["float", "float", type] as const, result: type })),
    ],
    js: (args) => `fxSmoothstep(${args[0]}, ${args[1]}, ${args[2]})`,
    jsHelper: ["fxSmoothstep"],
  });

  definitions.push({
    name: "saturate",
    signatures: elementwiseUnary(),
    operations: perComponent(1),
    glslBaseline: (args) => `clamp(${args[0]}, 0.0, 1.0)`,
    js: (args) => `Math.min(Math.max(${args[0]}, 0.0), 1.0)`,
    precisionFlow: "bounded",
  });
  definitions.push({
    name: "oneMinus",
    signatures: elementwiseUnary(),
    operations: perComponent(1),
    glslBaseline: (args) => `(1.0 - ${args[0]})`,
    js: (args) => `(1.0 - ${args[0]})`,
    precisionFlow: "passes",
  });

  definitions.push(...noiseFunctionDefinitions());

  // A fresh draw in [0, 1). The GPU hashes the particle slot (`gl_VertexID`), the seed uniform
  // (`u_fxRandSeed`) and a call counter. A CPU kernel replaces each call with a numbered draw
  // (`seedRandomDraws`), so there is no JS form. `standardOnly`: `gl_VertexID` and bitwise
  // mixing need GLSL ES 3.00.
  definitions.push({
    name: "rand",
    signatures: [{ args: [], result: "float" }],
    operations: fixedOperations(RAND_OPERATIONS),
    standardOnly: true,
    impure: true,
    glslStandardHelper: "FX_GLSL_RAND",
    glslStandard: () => "fxNextRandom()",
    js: () => {
      throw new Error("rand: a CPU kernel draws through seedRandomDraws, never prints rand");
    },
  });

  // Volume-mode radius sampling (random-sphere-point/random-cone-point) needs a real cube root; GLSL has no
  // `cbrt`, but every call site's argument is non-negative (a [0,1) random draw), where
  // pow(x, 1/3) agrees with cbrt exactly - same spelling works under both GLSL tiers.
  definitions.push({
    name: "cbrt",
    signatures: [{ args: ["float"], result: "float" }],
    operations: perComponent(TRANSCENDENTAL),
    glslBaseline: (args) => `pow(${args[0]}, 1.0 / 3.0)`,
    js: (args) => `Math.cbrt(${args[0]})`,
  });

  // Vector reductions: expanded by the scalarizer, never printed as scalar JS.
  definitions.push({
    name: "length",
    signatures: VECTORS.map((type) => ({ args: [type], result: "float" as const })),
    operations: (call) => dotOperations(call) + FX_SQRT_WEIGHT,
    js: noScalarJS("length"),
    crossComponent: true,
  });
  definitions.push({
    name: "dot",
    signatures: VECTORS.map((type) => ({ args: [type, type], result: "float" as const })),
    operations: dotOperations,
    js: noScalarJS("dot"),
    crossComponent: true,
  });
  definitions.push({
    name: "normalize",
    signatures: VECTORS.map((type) => ({ args: [type], result: type })),
    operations: (call) => dotOperations(call) + FX_SQRT_WEIGHT + firstArgumentComponents(call),
    js: noScalarJS("normalize"),
    crossComponent: true,
  });
  // Native GLSL `cross` is vec3-only; the scalarizer expands it for the behavior/JS backend.
  definitions.push({
    name: "cross",
    signatures: [{ args: ["vec3", "vec3"] as const, result: "vec3" as const }],
    operations: fixedOperations(FX_CROSS_OPERATIONS),
    js: noScalarJS("cross"),
    crossComponent: true,
  });

  // Matrix functions: each an fx-prefixed GLSL helper so it works on WebGL1 (GLSL ES
  // 1.00, no matrix builtins); `scalarize` expands them for JS, so `js` never runs.
  definitions.push({
    name: "transpose",
    signatures: MATRICES.map((type) => ({ args: [type], result: type })),
    operations: fixedOperations(0),
    glslBaseline: "fxTranspose",
    glslBaselineHelper: "FX_GLSL_TRANSPOSE",
    js: noScalarJS("transpose"),
    crossComponent: true,
  });
  definitions.push({
    name: "determinant",
    signatures: MATRICES.map((type) => ({ args: [type], result: "float" as const })),
    operations: ({ args }) => DETERMINANT_OPERATIONS[matrixSideOf(args[0])],
    glslBaseline: "fxDeterminant",
    glslBaselineHelper: "FX_GLSL_DETERMINANT",
    js: noScalarJS("determinant"),
    crossComponent: true,
  });
  definitions.push({
    name: "inverse",
    signatures: MATRICES.map((type) => ({ args: [type], result: type })),
    operations: ({ args }) => INVERSE_OPERATIONS[matrixSideOf(args[0])],
    glslBaseline: "fxInverse",
    glslBaselineHelper: "FX_GLSL_INVERSE",
    js: noScalarJS("inverse"),
    crossComponent: true,
  });

  // Bitwise int ops: GLSL ES 1.00 has no bitwise operators, so `standardOnly` excludes them from
  // the baseline signatures.
  definitions.push({
    name: "intXor",
    signatures: [{ args: ["int", "int"], result: "int" }],
    operations: perComponent(1),
    standardOnly: true,
    glslStandard: (args) => `(${args[0]} ^ ${args[1]})`,
    js: noScalarJS("intXor"),
  });
  definitions.push({
    name: "intAnd",
    signatures: [{ args: ["int", "int"], result: "int" }],
    operations: perComponent(1),
    standardOnly: true,
    glslStandard: (args) => `(${args[0]} & ${args[1]})`,
    js: noScalarJS("intAnd"),
  });
  definitions.push({
    name: "intShiftLeft",
    signatures: [{ args: ["int", "int"], result: "int" }],
    operations: perComponent(1),
    standardOnly: true,
    glslStandard: (args) => `(${args[0]} << ${args[1]})`,
    js: noScalarJS("intShiftLeft"),
  });

  // One texel of a mesh surface table (sparcoon's `surfaceTableLayout.ts`), by its index: an
  // RGBA32F texture on the GPU, rows as wide as the texture, and the table's Float32Array on the
  // CPU. The table never reaches WebGL1 (the JS kernel runs there), so it has no baseline form.
  definitions.push({
    name: "meshFetch",
    signatures: [{ args: ["sampler2D", "float"], result: "vec4" }],
    operations: fixedOperations(FX_TEXTURE_FETCH_OPERATIONS),
    standardOnly: true,
    packed: true,
    glslStandard: (args) => `fxMeshFetch(${args[0]}, ${args[1]})`,
    glslStandardHelper: "FX_GLSL_MESH_FETCH",
    js: ([table = "", texel, component]) => texelReadJS(table, texel, component),
  });

  // An attribute of a vertex of a mesh surface, by the vertex's index and an `attribute` ref of its
  // name and type. Which texel of the vertex table holds it follows from everything the kernel
  // reads, so the kernel's compiler replaces the call by a `meshFetch` (`FXKernelResources`).
  definitions.push({
    name: FX_SURFACE_READERS.vertex,
    signatures: NUMERIC_VALUE_TYPES.map((type) => ({
      args: ["sampler2D", "float", type],
      result: type,
    })),
    operations: fixedOperations(FX_TEXTURE_FETCH_OPERATIONS),
    standardOnly: true,
    packed: true,
    glslStandard: neverPrinted(FX_SURFACE_READERS.vertex),
    js: neverPrinted(FX_SURFACE_READERS.vertex),
  });

  // One column of a bone matrix of a skinned mesh surface, by its texel index in the bone
  // matrices, and one of an object surface's entries (sparcoon's `surfaceTableLayout.ts`). Each is
  // read through the names `fxSurfaceInputNames` gives the surface's table, the first argument.
  for (const [name, input] of [
    [FX_SURFACE_READERS.bone, "bones"],
    [FX_SURFACE_READERS.previousBone, "previousBones"],
  ] as const) {
    definitions.push({
      name,
      signatures: [{ args: ["sampler2D", "float"], result: "vec4" }],
      operations: fixedOperations(FX_TEXTURE_FETCH_OPERATIONS),
      standardOnly: true,
      packed: true,
      glslStandard: ([table = "", texel]) =>
        `fxMeshFetch(${fxSurfaceInputNames(table)[input]}, ${texel})`,
      glslStandardHelper: "FX_GLSL_MESH_FETCH",
      js: ([table = "", texel, component]) =>
        texelReadJS(fxSurfaceInputNames(table)[input], texel, component),
    });
  }
  for (const name of [FX_SURFACE_READERS.entry, FX_SURFACE_READERS.previousEntry]) {
    definitions.push({
      name,
      signatures: [{ args: ["sampler2D", "float"], result: "vec4" }],
      operations: fixedOperations(UNIFORM_ARRAY_READ_OPERATIONS),
      standardOnly: true,
      packed: true,
      glslStandard: ([table = "", entry]) => `${fxSurfaceInputNames(table).entries}[int(${entry})]`,
      js: ([table = "", entry, component]) =>
        texelReadJS(fxSurfaceInputNames(table).entries, entry, component),
    });
  }

  // A volume (sparcoon's `volumeTableLayout.ts`) at texture coordinates `uvw`, filtered linearly
  // between texel centres and clamped to the edge texels - the R8 3D texture on the GPU, and the
  // table's Float32Array read the same way on the CPU. No baseline form, as `meshFetch`.
  definitions.push({
    name: "volumeFetch",
    signatures: [{ args: ["sampler3D", "vec3"], result: "float" }],
    operations: fixedOperations(FX_TEXTURE_FETCH_OPERATIONS),
    standardOnly: true,
    packed: true,
    glslStandard: (args) => `texture(${args[0]}, ${args[1]}).r`,
    js: (args) => `fxVolumeFetch(${args.join(", ")})`,
    jsHelper: ["fxVolumeFetch"],
  });
  // A volume's size in texels.
  definitions.push({
    name: "volumeSize",
    signatures: [{ args: ["sampler3D"], result: "vec3" }],
    operations: fixedOperations(1),
    standardOnly: true,
    packed: true,
    glslStandard: (args) => `vec3(textureSize(${args[0]}, 0))`,
    // The header's components lie at the table's start.
    js: (args) => `${args[0]}[${args[1]}]`,
  });

  definitions.push(...sceneDepthFunctionDefinitions());

  return new Map(definitions.map((definition) => [definition.name, definition]));
}

/** Component `component` of texel `texel` of the `Float32Array` `array`: four floats a texel, as
 *  the data textures the GPU reads lay them out. */
function texelReadJS(
  array: string,
  texel: string | undefined,
  component: string | undefined,
): string {
  return `${array}[${String(texel)} * ${String(FX_SURFACE_TEXEL_FLOATS)} + ${String(component)}]`;
}

export const FX_FUNCTIONS: ReadonlyMap<string, FXFunctionDef> = buildFunctions();

/** Whether `fn` is one of {@link FX_FUNCTIONS}' impure functions (`rand`), which no pass may share
 *  or move. */
export function isImpureFunction(fn: string): boolean {
  return FX_FUNCTIONS.get(fn)?.impure === true;
}

/** Whether `fn` computes each result component from the same component of each vector argument
 *  (a scalar argument splatted) - neither {@link FXFunctionDef.packed} nor
 *  {@link FXFunctionDef.crossComponent}, nor impure. */
export function isElementwiseFunction(fn: string): boolean {
  const def = FX_FUNCTIONS.get(fn);
  return (
    def !== undefined && def.packed !== true && def.crossComponent !== true && def.impure !== true
  );
}

/**
 * Extracts the call-signature registry from a function-definition map, for `createBuilders` to
 * bind a backend's `call` against - each backend derives its own map from its own function set.
 */
export function signaturesFrom(
  functions: ReadonlyMap<string, FXFunctionDef>,
): Map<string, readonly FXCallSignature[]> {
  return new Map([...functions].map(([name, definition]) => [name, definition.signatures]));
}

/**
 * {@link signaturesFrom}, minus every `standardOnly` entry - the baseline (WebGL1) compiler's
 * `call` registry, so `fn.call("texelFetch", ...)` throws "unknown function" at build time for a
 * node with no `baselineBuild` to fall back to instead.
 */
export function baselineSignaturesFrom(
  functions: ReadonlyMap<string, FXFunctionDef>,
): Map<string, readonly FXCallSignature[]> {
  return new Map(
    [...functions]
      .filter(([, definition]) => definition.standardOnly !== true)
      .map(([name, definition]) => [name, definition.signatures]),
  );
}

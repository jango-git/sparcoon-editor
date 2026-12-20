import type { FXFunctionDef } from "../core/ir/FXFunctions.Internal";
import { fixedOperations } from "../core/ir/FXOperationWeights.Internal";
import { FX_SEED_HASH_CALL_OPERATIONS } from "../core/ir/noise/FXSeedHash.Internal";

export const FX_SEEDED_RANDOM = "seededRandom";

/** A LUT sample: the index, its floor and fraction, and the blend of two entries. */
const SAMPLE_LUT_OPERATIONS = 6;

/**
 * JS-only helpers (LUT sampling, the CPU random draw) with no GLSL form, merged over FX_FUNCTIONS
 * for the JS printer.
 */
export const FX_BEHAVIOR_FUNCTIONS: ReadonlyMap<string, FXFunctionDef> = new Map<
  string,
  FXFunctionDef
>([
  [
    // The LUT argument is a Float32Array binding typed `float` in the IR - it is
    // only ever handed to this sampler, never used arithmetically.
    "sampleLut",
    {
      name: "sampleLut",
      signatures: [{ args: ["float", "float"], result: "float" }],
      operations: fixedOperations(SAMPLE_LUT_OPERATIONS),
      js: (args) => `fxSampleLut(${args[0]}, ${args[1]})`,
      jsHelper: ["fxSampleLut"],
    },
  ],
  [
    FX_SEEDED_RANDOM,
    {
      name: FX_SEEDED_RANDOM,
      signatures: [{ args: ["float", "int", "int"], result: "float" }],
      operations: fixedOperations(FX_SEED_HASH_CALL_OPERATIONS[1]),
      js: (args) => `fxRandom(${args[0]}, ${args[1]}, ${args[2]})`,
      jsHelper: ["fxRandom"],
    },
  ],
]);

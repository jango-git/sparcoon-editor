/**
 * Measures each tier's artifact against the least that tier guarantees. Past Standard (WebGL2) is
 * an error, since some WebGL2 GPU would refuse to link it. Past Baseline (WebGL1) is a warning,
 * since real WebGL1 GPUs mostly offer more. The tiers' artifacts differ, so each is counted on its
 * own.
 */

import type { FXBufferLayout, FXRenderArtifact } from "sparcoon";
import {
  FX_RENDER_BUDGET_MINIMUMS,
  fxEmitterRenderBudget,
  fxMeshRenderBudget,
  type FXRenderBudget,
  fxStripRenderBudget,
} from "sparcoon/editor";

import type { FXCompilerError } from "../engine/core/compiler/FXCompilerError";
import type { FXByGLSLTier } from "../engine/render/compiler/FXRenderCompilers";
import type { StripHost } from "./sinkIdentity";

/** One material's render artifact, assembled for each GLSL tier the effect ships. */
export type FXRenderArtifactsByTier = FXByGLSLTier<FXRenderArtifact>;

/** How much of a GPU limit something takes. */
export interface BudgetUsage {
  readonly used: number;
  readonly limit: number;
}

export interface RenderBudgetFindings {
  /** Past Standard's minimums: the effect must not ship as it is. */
  readonly errors: readonly FXCompilerError[];
  /** Past Baseline's minimums only. */
  readonly warnings: readonly FXCompilerError[];
}

/** A material's findings with what it was measured to take. */
export interface MeasuredRenderBudget extends RenderBudgetFindings {
  /** The Standard tier's uniform vectors, by stage. */
  readonly uniforms: readonly BudgetUsage[];
}

/** The one of `usages` nearest to its limit, the first of equals. `undefined` without any. */
export function fullestUsage<U extends BudgetUsage>(usages: readonly U[]): U | undefined {
  return usages.reduce<U | undefined>(
    (fullest, usage) =>
      fullest === undefined || usage.used / usage.limit > fullest.used / fullest.limit
        ? usage
        : fullest,
    undefined,
  );
}

/** What a GPU simulation's `uniformVectors` take of the vertex uniforms every WebGL2 GPU has. */
export function simulationUniformUsage(uniformVectors: number): BudgetUsage {
  return {
    used: uniformVectors,
    limit: FX_RENDER_BUDGET_MINIMUMS.standard.vertexUniformVectors,
  };
}

/** One resource of a budget: its codes and wording. */
interface FXBudgetResource {
  readonly key: keyof FXRenderBudget;
  readonly noun: string;
  readonly error: FXCompilerError["code"];
  readonly warning: FXCompilerError["code"];
  readonly advice: string;
  /**
   * How Baseline's minimum reads in a warning: WebGL1's own guarantee (`"webgl1"`), or the least
   * device the tier supports offers (`"device"`) - see `FX_RENDER_BUDGET_MINIMUMS`.
   */
  readonly baselineFloor: "webgl1" | "device";
}

/** The resources a budget measures, worded as in `errors.en.json`. */
const RESOURCES: readonly FXBudgetResource[] = [
  {
    key: "attributes",
    noun: "vertex attributes",
    error: "render-attribute-budget",
    warning: "render-attribute-budget-baseline",
    advice: "drop particle attributes the render does not need",
    baselineFloor: "webgl1",
  },
  {
    key: "varyingVectors",
    noun: "varying vectors",
    error: "render-varying-budget",
    warning: "render-varying-budget-baseline",
    advice:
      "read fewer particle attributes in the fragment stage, or pass fewer values from the " +
      "vertex stage",
    baselineFloor: "webgl1",
  },
  {
    key: "vertexUniformVectors",
    noun: "vertex uniform vectors",
    error: "render-vertex-uniform-budget",
    warning: "render-vertex-uniform-budget-baseline",
    advice: "declare fewer parameters or pass fewer values to the vertex stage",
    baselineFloor: "device",
  },
  {
    key: "fragmentUniformVectors",
    noun: "fragment uniform vectors",
    error: "render-fragment-uniform-budget",
    warning: "render-fragment-uniform-budget-baseline",
    advice: "declare fewer parameters",
    baselineFloor: "device",
  },
  {
    key: "vertexSamplers",
    noun: "vertex texture units",
    error: "render-vertex-sampler-budget",
    warning: "render-vertex-sampler-budget-baseline",
    advice: "sample fewer textures in the vertex stage",
    baselineFloor: "device",
  },
  {
    key: "fragmentSamplers",
    noun: "fragment texture units",
    error: "render-fragment-sampler-budget",
    warning: "render-fragment-sampler-budget-baseline",
    advice: "sample fewer textures",
    baselineFloor: "device",
  },
];

/**
 * Each resource past Standard's minimum in `budget` (what the Standard tier runs) is an error; one
 * within it but past Baseline's in `baselineBudget` (what the Baseline tier runs, when the effect
 * ships it) is a warning - never both for the same resource.
 */
export function renderBudgetFindings(
  budget: FXRenderBudget,
  baselineBudget?: FXRenderBudget,
): MeasuredRenderBudget {
  const { standard, baseline } = FX_RENDER_BUDGET_MINIMUMS;
  const errors: FXCompilerError[] = [];
  const warnings: FXCompilerError[] = [];
  for (const { key, noun, error, warning, advice, baselineFloor } of RESOURCES) {
    const used = budget[key];
    const baselineUsed = baselineBudget?.[key];
    if (used > standard[key]) {
      errors.push({
        code: error,
        message:
          `the material needs ${String(used)} ${noun}; every WebGL2 GPU guarantees ` +
          `${String(standard[key])} - ${advice}`,
        params: { used, limit: standard[key] },
      });
    } else if (baselineUsed !== undefined && baselineUsed > baseline[key]) {
      const floor =
        baselineFloor === "webgl1"
          ? `the Baseline tier on a WebGL1 GPU guarantees only ${String(baseline[key])}`
          : `the least WebGL1 device the Baseline tier supports offers ${String(baseline[key])}`;
      warnings.push({
        code: warning,
        message: `the material needs ${String(baselineUsed)} ${noun}; ${floor}, so it may not draw there`,
        params: { used: baselineUsed, limit: baseline[key] },
      });
    }
  }
  return {
    errors,
    warnings,
    uniforms: (["vertexUniformVectors", "fragmentUniformVectors"] as const).map((key) => ({
      used: budget[key],
      limit: standard[key],
    })),
  };
}

/**
 * The last findings and the inputs they were counted from, compared by identity: counting builds
 * the materials, which is worth it only when a shader, the particle attributes or a material flag
 * actually changed - not on every value scrub.
 */
export class RenderBudgetMemo {
  private key: readonly unknown[] | undefined = undefined;
  private findings: RenderBudgetFindings | undefined = undefined;

  public get(key: readonly unknown[], count: () => RenderBudgetFindings): RenderBudgetFindings {
    const known =
      this.findings !== undefined &&
      this.key?.length === key.length &&
      key.every((part, index) => part === this.key?.[index]);
    if (!known || this.findings === undefined) {
      this.findings = count();
      this.key = key;
    }
    return this.findings;
  }
}

/** The GPU mesh of an emitter with a GPU kernel: the kernel's `buffers`, and whether it sorts. */
export interface EmitterGPUMesh {
  readonly buffers: readonly FXBufferLayout[];
  readonly sorted: boolean;
}

/**
 * Findings for an emitter's particle material, each tier's artifact measured on its own. Both
 * backends read a particle slot through packed views laid out in the runtime's packing order
 * (`buildParticleBehaviorTargets`). A read nothing writes is a constant zero and costs nothing.
 * Each is measured over its own slot: `behaviorBuffers` (the JS behavior's `buffers`) and `gpu`
 * (the GPU kernel's, when there is one, where a sorted one reads its views from textures, not
 * attributes). A Standard error is measured on the GPU mesh when there is one, a Baseline warning
 * always on the JS mesh, the only one WebGL1 runs.
 */
export function emitterRenderBudgetFindings(
  renders: FXRenderArtifactsByTier,
  behaviorBuffers: readonly FXBufferLayout[],
  options: { readonly castShadow: boolean; readonly gpu?: EmitterGPUMesh },
): MeasuredRenderBudget {
  const { castShadow, gpu } = options;
  return renderBudgetFindings(
    gpu === undefined
      ? fxEmitterRenderBudget(renders.standard, behaviorBuffers, { castShadow })
      : fxEmitterRenderBudget(renders.standard, gpu.buffers, { castShadow, sorted: gpu.sorted }),
    renders.baseline && fxEmitterRenderBudget(renders.baseline, behaviorBuffers, { castShadow }),
  );
}

/**
 * The findings for an emitter's trail or ribbon (`strip`), by the same split as
 * {@link emitterRenderBudgetFindings}: with `kernelBuffers` a Standard error is measured on the GPU
 * backend - which copies the kernel's slot whole, so it takes that slot's packed views - else on
 * the JS backend alone, while a Baseline warning is always measured on the JS backend.
 */
export function stripRenderBudgetFindings(
  strip: StripHost,
  renders: FXRenderArtifactsByTier,
  behaviorBuffers: readonly FXBufferLayout[],
  kernelBuffers: readonly FXBufferLayout[] | undefined,
): MeasuredRenderBudget {
  return renderBudgetFindings(
    kernelBuffers === undefined
      ? fxStripRenderBudget(strip, renders.standard, behaviorBuffers)
      : fxStripRenderBudget(strip, renders.standard, kernelBuffers, { backend: "gpu" }),
    renders.baseline && fxStripRenderBudget(strip, renders.baseline, behaviorBuffers),
  );
}

/** The findings for a mesh's material, each tier's artifact of `renders` measured on its own. */
export function meshRenderBudgetFindings(
  renders: FXRenderArtifactsByTier,
  castShadow: boolean,
): MeasuredRenderBudget {
  return renderBudgetFindings(
    fxMeshRenderBudget(renders.standard, { castShadow }),
    renders.baseline && fxMeshRenderBudget(renders.baseline, { castShadow }),
  );
}

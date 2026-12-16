/**
 * Headless graph compilation for the TypeScript export: reconciles an editor graph into a real
 * engine `FXGraph`, then compiles its render graph through every registered GLSL-family render
 * compiler (`glslRenderCompilers` - today `baseline`/`standard`) and its behavior graph
 * through the same `compileBehaviorBundle` the live preview uses. Kernel output matches what the
 * editor showed; the render side ships both tiers (the live preview only ever compiles the
 * baseline one).
 */

import type { FXBufferLayout, FXGeometrySource, FXRenderMode, FXSimulationSpace } from "sparcoon";

import type { LibraryAssetNames } from "../domain/assetChecks";
import { missingAssetErrors, NO_LIBRARY_ASSETS } from "../domain/assetChecks";
import { kernelWrittenBuffers, unwrittenAttributeWarnings } from "../domain/attributeChecks";
import type { EditorGraph } from "../domain/graphModel";
import { lifetimeUpperBound, unboundedLifetimeWarnings } from "../domain/lifetimeBound";
import {
  drawnGeometryVariants,
  type GeometryVariant,
  GraphKind,
  readRenderSinkConfig,
  readSpawnSinkConfig,
  readStripSinkConfig,
  type RenderMode,
  type SpawnSinkConfig,
  type StripRuntimeFields,
  stripRuntimeFields,
  timelineValueConflicts,
  toArtifactGeometrySource,
} from "../domain/nodePalette";
import { effectiveSpawnConfig } from "../domain/reactions";
import {
  type BudgetUsage,
  emitterRenderBudgetFindings,
  fullestUsage,
  type FXRenderArtifactsByTier,
  meshRenderBudgetFindings,
  type RenderBudgetFindings,
  simulationUniformUsage,
  stripRenderBudgetFindings,
} from "../domain/renderBudget";
import { cpuSceneDepthWarnings, depthFadeModeErrors } from "../domain/sceneDepthChecks";
import { serializeGraph, undeclaredAttributeErrors } from "../domain/serialize";
import {
  emitterDrawsNothingWarnings,
  hiddenParticlesSortError,
  STRIP_GEOMETRY,
  stripAttributeErrors,
  stripSortError,
  stripSpawnWarnings,
} from "../domain/stripChecks";
import type { FXBehaviorNode } from "../engine/behavior/FXBehaviorNode";
import { compileBehaviorBundle } from "../engine/behavior/FXCompiledBehaviorBundle";
import type { FXCompiledKernel } from "../engine/behavior/FXCompiledKernel";
import type { FXFusedProgramStandard } from "../engine/behavior/FXKernelBuildStandard.Internal";
import { assetNamesOf, kernelResourceFields } from "../engine/behavior/FXKernelShared.Internal";
import { particleBehaviorTargetsFor } from "../engine/behavior/FXParticleBehaviorTarget";
import { registerManualBehaviorNodes } from "../engine/behavior/nodes/FXManualBehaviorNodes";
import type { FXConstantStorage } from "../engine/core/codegen/constantStorage.Internal";
import { collectAttributeRequests } from "../engine/core/compiler/collectAttributeRequests";
import { collectRenderCapabilities } from "../engine/core/compiler/collectRenderCapabilities";
import type { FXCompilerError } from "../engine/core/compiler/FXCompilerError";
import { FXGraph } from "../engine/core/FXGraph";
import { FXGraphReconciler } from "../engine/core/live/FXGraphReconciler";
import { FXNodeRegistry } from "../engine/core/live/FXNodeRegistry";
import type { FXGraphSnapshotData } from "../engine/core/live/FXSnapshotData";
import type { FXAssetKind } from "../engine/core/nodes/FXAssetKind";
import type { FXAttributeRequest } from "../engine/core/socket/FXAttribute";
import { assembleRenderArtifact } from "../engine/emit/assembleArtifacts";
import {
  registerStandardBehaviorNodes,
  registerStandardRenderNodes,
} from "../engine/nodes-std/index";
import { paramUniformName } from "../engine/nodes-std/paramSupport.Internal";
import type { FXCompiledShader } from "../engine/render/compiler/FXCompiledShader";
import {
  type FXGLSLRenderTier,
  glslRenderCompilers,
} from "../engine/render/compiler/FXRenderCompilers";
import type { FXRenderNode } from "../engine/render/FXRenderNode";
import { registerManualRenderNodes } from "../engine/render/nodes/FXManualRenderNodes";
import {
  buildMeshTarget,
  buildParticleTarget,
  buildStripTarget,
} from "../engine/render/target/FXParticleRenderTarget";
import type { FXTarget } from "../engine/render/target/FXTarget";
import {
  type EmitterDoc,
  emitterGraphs,
  type SourceState,
  type VfxMeshDoc,
} from "../model/editorState";
import { stripGraphs, type StripName } from "../model/graphSlots";
import { libraryAssetNames } from "../model/selectors";

const PARAM_SLOT_PREFIX = paramUniformName("");

// One shared registry pair - the standard node factories are stateless, so a single set serves
// every entity's reconcile.
const renderRegistry = createRenderRegistry();
const behaviorRegistry = createBehaviorRegistry();

/** A render graph compiled through every registered GLSL render compiler, by tier. The export's
 *  `render: { baseline, standard }` map mirrors it. */
export type CompiledShadersByGLSLTier = Readonly<Record<FXGLSLRenderTier, FXCompiledShader>>;

/** Every GLSL tier's shader of `renderGraph`, Standard's keeping the numbers the author set as
 *  `constants` says. */
function compileForEveryGLSLTier(
  renderGraph: FXGraph<FXRenderNode>,
  target: FXTarget,
  constants: FXConstantStorage,
): CompiledShadersByGLSLTier {
  const entries = Object.entries(glslRenderCompilers(constants)).map(
    ([id, compiler]) => [id, compiler.compile(renderGraph, target)] as const,
  );
  return Object.fromEntries(entries) as CompiledShadersByGLSLTier;
}

/** `shaders` assembled into the render artifact each tier runs - what its budget is counted on. */
function assembleForEveryGLSLTier(
  shaders: CompiledShadersByGLSLTier,
  geometry: FXGeometrySource,
  attributes: readonly FXAttributeRequest[],
  renderMode: FXRenderMode,
): FXRenderArtifactsByTier {
  return {
    baseline: assembleRenderArtifact(shaders.baseline, geometry, attributes, renderMode),
    standard: assembleRenderArtifact(shaders.standard, geometry, attributes, renderMode),
  };
}

export interface EmitterIR {
  readonly shaders: CompiledShadersByGLSLTier;
  readonly renderAttributes: readonly FXAttributeRequest[];
  readonly kernel: FXCompiledKernel;
  readonly behaviorAttributes: readonly FXAttributeRequest[];
  /**
   * The Standard tier's fused GPU program. Present only when the spawn sink's "Try GPU
   * simulation" flag is on and the graph compiled to it. `kernel` always compiles as the JS
   * fallback.
   */
  readonly gpuProgram?: FXFusedProgramStandard | undefined;
  readonly geometry: FXGeometrySource;
  /** The assets the behavior samples, by kind - what the app supplies by these names. */
  readonly sampledAssets: Readonly<Record<FXAssetKind, readonly string[]>>;
  readonly renderMode: "blending" | "alphaHash" | "alphaTest" | "opaque";
  readonly sortInterval: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  /** Whether the particles are drawn (the render sink's Draw Particles): without, the render graph
   *  is still compiled and checked, but not shipped. */
  readonly drawParticles: boolean;
  // From the spawn sink (readSpawnSinkConfig), not the surface sink - the same authored number
  // the live preview builds with, so an exported project's capacity never drifts from the editor's.
  readonly expectedCapacity: number;
  /** The longest lifetime a particle is born with (domain/lifetimeBound.ts); absent when the graph
   *  does not tell. */
  readonly maxLifetime?: number;
  /** The emitter's trail; absent when it has none. */
  readonly trail?: StripIR<"trail">;
  /** The emitter's ribbon; absent when it has none. */
  readonly ribbon?: StripIR<"ribbon">;
  /**
   * What the export ships but the author may not mean - the live preview shows the same ones on
   * the render graph (domain/attributeChecks.ts). Never stops an export.
   */
  readonly warnings: readonly FXCompilerError[];
  /** The uniform vectors each of the emitter's Standard-tier programs takes, strips' included. */
  readonly uniforms: readonly BudgetUsage[];
}

/** An emitter's strip graph, compiled through every GLSL tier like its render graph. */
export interface StripIR<K extends StripName = StripName> {
  readonly shaders: CompiledShadersByGLSLTier;
  readonly renderAttributes: readonly FXAttributeRequest[];
  readonly renderMode: RenderMode;
  /** What the strip's runtime options take from its sink, besides the render artifact. */
  readonly fields: StripRuntimeFields[K];
  /** The same as {@link EmitterIR.warnings}, for the strip's graph. */
  readonly warnings: readonly FXCompilerError[];
  readonly uniforms: readonly BudgetUsage[];
}

/** What an emitter's strip is compiled against: the emitter's own side of it. */
interface StripSurroundings {
  readonly sortInterval: number;
  readonly behaviorAttributes: readonly FXAttributeRequest[];
  readonly kernel: FXCompiledKernel;
  /** The slot of the GPU kernel the emitter ships, if any. */
  readonly kernelBuffers: readonly FXBufferLayout[] | undefined;
  readonly simulationSpace: FXSimulationSpace;
  readonly constants: FXConstantStorage;
}

/**
 * Compiles an emitter's trail or ribbon (`strip`) graph, held to the same checks as the live
 * preview (domain/stripChecks.ts) and the same GPU budget (domain/renderBudget.ts).
 */
function compileStrip<K extends StripName>(
  strip: K,
  emitter: EmitterDoc,
  stripGraph: EditorGraph,
  surroundings: StripSurroundings,
): StripIR<K> {
  const { sortInterval, behaviorAttributes, kernel, kernelBuffers, simulationSpace, constants } =
    surroundings;
  const fail = (message: string): never => {
    throw new Error(`exportTypeScript: ${emitter.name} (${strip}): ${message}`);
  };
  const sortError = stripSortError(strip, sortInterval);
  if (sortError !== undefined) {
    fail(sortError.message);
  }
  const graph = buildRenderGraph(stripGraph);
  const config = readStripSinkConfig(strip, stripGraph);
  const renderAttributes = collectAttributeRequests(graph).requests;
  const [attributeError] = stripAttributeErrors(
    renderAttributes,
    behaviorAttributes,
    emitter.behaviorGraph.attributes,
  );
  if (attributeError !== undefined) {
    fail(attributeError.message);
  }
  const [depthFadeError] = depthFadeModeErrors(graph, config.renderMode);
  if (depthFadeError !== undefined) {
    fail(depthFadeError.message);
  }
  const shaders = compileForEveryGLSLTier(
    graph,
    buildStripTarget(strip, renderAttributes, simulationSpace),
    constants,
  );
  const { errors, uniforms } = stripRenderBudgetFindings(
    strip,
    assembleForEveryGLSLTier(shaders, STRIP_GEOMETRY, renderAttributes, config.renderMode),
    kernel.update.buffers,
    kernelBuffers,
  );
  const [budgetError] = errors;
  if (budgetError !== undefined) {
    fail(budgetError.message);
  }
  return {
    shaders,
    renderAttributes,
    renderMode: config.renderMode,
    fields: stripRuntimeFields(strip, config),
    warnings: [
      ...unwrittenAttributeWarnings(
        graph,
        kernelWrittenBuffers(kernel),
        emitter.behaviorGraph.attributes,
      ),
      ...stripSpawnWarnings(strip, emitter),
    ],
    uniforms,
  };
}

/**
 * Compiles one emitter for the export. `spawnConfig` is how it runs - the export passes
 * `effectiveSpawnConfig` (a reaction source is never offered the GPU); defaults to what its spawn
 * node asks for, for an emitter compiled on its own. `library` is the content library's assets - an
 * asset the behavior samples must be one of them. `constants` is where the Standard tier's programs
 * keep the numbers the author set.
 */
export function compileEmitter(
  emitter: EmitterDoc,
  spawnConfig: SpawnSinkConfig = readSpawnSinkConfig(emitter.behaviorGraph),
  library: LibraryAssetNames = NO_LIBRARY_ASSETS,
  constants: FXConstantStorage = "code",
): EmitterIR {
  // A Timeline Value declared at two types or with two defaults across the emitter's graphs.
  const [declarationConflict] = timelineValueConflicts(emitterGraphs(emitter));
  if (declarationConflict !== undefined) {
    throw new Error(`exportTypeScript: ${emitter.name}: ${declarationConflict.error.message}`);
  }
  const config = readRenderSinkConfig(emitter.renderGraph);
  const renderGraph = buildRenderGraph(emitter.renderGraph, drawnGeometryVariants(config.geometry));
  const behaviorSnapshot = serializeGraph(emitter.behaviorGraph, GraphKind.Behavior);
  const behaviorGraph = buildBehaviorGraph(behaviorSnapshot);

  const renderAttributes = collectAttributeRequests(renderGraph).requests;
  const behaviorAttributes = collectAttributeRequests(behaviorGraph).requests;
  // A custom-attribute/custom-attribute-split node left over after its declaration
  // was removed or retyped elsewhere in the graph compiles fine on its own (each graph's own
  // collect is blind to the declared list) - refuse to ship it rather than export a
  // silently-stale buffer read.
  const staleAttributeErrors = undeclaredAttributeErrors(
    renderAttributes,
    behaviorAttributes,
    emitter.behaviorGraph.attributes,
  );
  const firstStaleAttributeError = staleAttributeErrors[0];
  if (firstStaleAttributeError !== undefined) {
    throw new Error(`exportTypeScript: ${emitter.name}: ${firstStaleAttributeError.message}`);
  }

  const [depthFadeError] = depthFadeModeErrors(renderGraph, config.renderMode);
  if (depthFadeError !== undefined) {
    throw new Error(`exportTypeScript: ${emitter.name}: ${depthFadeError.message}`);
  }
  const hiddenSortError = hiddenParticlesSortError(config);
  if (hiddenSortError !== undefined) {
    throw new Error(`exportTypeScript: ${emitter.name}: ${hiddenSortError.message}`);
  }
  const [assetError] = missingAssetErrors(behaviorGraph, library);
  if (assetError !== undefined) {
    throw new Error(`exportTypeScript: ${emitter.name}: ${assetError.message}`);
  }
  const shaders = compileForEveryGLSLTier(
    renderGraph,
    buildParticleTarget(renderAttributes, config.castShadow, spawnConfig.simulationSpace),
    constants,
  );

  // Compiled before the budget is counted: the GPU kernel's slot layout, when there is one,
  // decides what the Standard tier's particle mesh takes.
  const bundle = compileBehaviorBundle(
    behaviorGraph,
    particleBehaviorTargetsFor(
      behaviorGraph,
      spawnConfig.tryGpuSimulation,
      behaviorAttributes,
      spawnConfig.simulationSpace,
    ),
    constants,
  );
  const kernelBuffers = bundle.standardProgram?.buffers;
  const uniforms: BudgetUsage[] = [];
  if (bundle.standardProgram !== undefined) {
    const usage = simulationUniformUsage(bundle.standardProgram.uniformVectors);
    if (constants === "uniforms") {
      requireSimulationWithinBudget(emitter.name, usage);
    }
    uniforms.push(usage);
  }
  // Particles that are not drawn take nothing of a GPU.
  if (config.drawParticles) {
    const findings = emitterRenderBudgetFindings(
      assembleForEveryGLSLTier(
        shaders,
        toArtifactGeometrySource(config.geometry),
        renderAttributes,
        config.renderMode,
      ),
      bundle.kernel.update.buffers,
      {
        castShadow: config.castShadow,
        ...(kernelBuffers === undefined
          ? {}
          : { gpu: { buffers: kernelBuffers, sorted: config.sortInterval > 0 } }),
      },
    );
    requireWithinRenderBudget(emitter.name, findings);
    uniforms.push(...findings.uniforms);
  }
  const strips = stripGraphs(emitter).map(({ name, graph }) => ({
    name,
    ir: compileStrip(name, emitter, graph, {
      sortInterval: config.sortInterval,
      behaviorAttributes,
      kernel: bundle.kernel,
      kernelBuffers,
      simulationSpace: spawnConfig.simulationSpace,
      constants,
    }),
  }));

  return {
    shaders,
    renderAttributes,
    kernel: bundle.kernel,
    behaviorAttributes,
    gpuProgram: bundle.standardProgram,
    geometry: toArtifactGeometrySource(config.geometry),
    sampledAssets: assetNamesOf(kernelResourceFields(bundle.kernel)),
    renderMode: config.renderMode,
    sortInterval: config.sortInterval,
    castShadow: config.castShadow,
    receiveShadow: config.receiveShadow,
    drawParticles: config.drawParticles,
    expectedCapacity: spawnConfig.expectedCapacity,
    ...withMaxLifetime(lifetimeUpperBound(behaviorSnapshot)),
    warnings: [
      ...unwrittenAttributeWarnings(
        renderGraph,
        kernelWrittenBuffers(bundle.kernel),
        emitter.behaviorGraph.attributes,
      ),
      ...unboundedLifetimeWarnings(behaviorSnapshot),
      ...cpuSceneDepthWarnings(behaviorGraph, bundle.standardProgram !== undefined),
      ...emitterDrawsNothingWarnings(emitter),
    ],
    uniforms: [...uniforms, ...strips.flatMap((each) => each.ir.uniforms)],
    ...Object.fromEntries(strips.map((each) => [each.name, each.ir])),
  };
}

export interface MeshIR {
  readonly shaders: CompiledShadersByGLSLTier;
  readonly geometry: FXGeometrySource;
  readonly renderMode: "blending" | "alphaHash" | "alphaTest" | "opaque";
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly uniforms: readonly BudgetUsage[];
}

export function compileMesh(mesh: VfxMeshDoc, constants: FXConstantStorage = "code"): MeshIR {
  const renderGraph = buildRenderGraph(mesh.renderGraph);
  const config = readRenderSinkConfig(mesh.renderGraph, "mesh");
  const [depthFadeError] = depthFadeModeErrors(renderGraph, config.renderMode);
  if (depthFadeError !== undefined) {
    throw new Error(`exportTypeScript: ${mesh.name}: ${depthFadeError.message}`);
  }
  const shaders = compileForEveryGLSLTier(
    renderGraph,
    buildMeshTarget(config.castShadow),
    constants,
  );
  const findings = meshRenderBudgetFindings(
    assembleForEveryGLSLTier(
      shaders,
      toArtifactGeometrySource(config.geometry),
      [],
      config.renderMode,
    ),
    config.castShadow,
  );
  requireWithinRenderBudget(mesh.name, findings);
  return {
    uniforms: findings.uniforms,
    shaders,
    geometry: toArtifactGeometrySource(config.geometry),
    renderMode: config.renderMode,
    castShadow: config.castShadow,
    receiveShadow: config.receiveShadow,
  };
}

/** A project's emitters and meshes compiled as its export ships them, in the scene's order. */
export interface ProjectIR {
  readonly emitters: readonly { readonly emitter: EmitterDoc; readonly ir: EmitterIR }[];
  readonly meshes: readonly { readonly mesh: VfxMeshDoc; readonly ir: MeshIR }[];
}

export function compileProject(source: SourceState): ProjectIR {
  const constants = source.sharedPrograms === true ? "uniforms" : "code";
  return {
    emitters: source.scene.emitters.map((emitter) => ({
      emitter,
      ir: compileEmitter(
        emitter,
        effectiveSpawnConfig(emitter, source.scene),
        libraryAssetNames(source),
        constants,
      ),
    })),
    meshes: source.scene.meshes.map((mesh) => ({ mesh, ir: compileMesh(mesh, constants) })),
  };
}

/** The uniform vectors the fullest program of `project` takes, and whose it is. Absent for a
 *  project of nothing. */
export function projectUniformUsage(
  project: ProjectIR,
): (BudgetUsage & { readonly owner: string }) | undefined {
  const owned = (
    owner: string,
    uniforms: readonly BudgetUsage[],
  ): (BudgetUsage & { readonly owner: string })[] => uniforms.map((usage) => ({ ...usage, owner }));
  return fullestUsage([
    ...project.emitters.flatMap(({ emitter, ir }) => owned(emitter.name, ir.uniforms)),
    ...project.meshes.flatMap(({ mesh, ir }) => owned(mesh.name, ir.uniforms)),
  ]);
}

/** Refuses an emitter whose GPU simulation some WebGL2 GPU could not link for its shared constants. */
function requireSimulationWithinBudget(name: string, { used, limit }: BudgetUsage): void {
  if (used > limit) {
    throw new Error(
      `exportTypeScript: ${name}: the GPU simulation needs ${String(used)} uniform vectors; every ` +
        `WebGL2 GPU guarantees ${String(limit)} - shorten its curves, or export without shared programs`,
    );
  }
}

/**
 * Refuses an emitter or mesh whose Standard-tier materials some WebGL2 GPU could not link (see
 * domain/renderBudget.ts) - the live preview holds the same graph as invalid.
 */
function requireWithinRenderBudget(name: string, findings: RenderBudgetFindings): void {
  const [error] = findings.errors;
  if (error !== undefined) {
    throw new Error(`exportTypeScript: ${name}: ${error.message}`);
  }
}

/**
 * The lighting intrinsics a render graph's reachable nodes need - empty means the surface is
 * unlit, as it is unless a lighting node feeds it. `undefined` when the graph does not reconcile
 * (it would not compile either). The same reading the export makes, without compiling shaders.
 */
export function renderGraphLighting(editorGraph: EditorGraph): readonly string[] | undefined {
  try {
    return collectRenderCapabilities(buildRenderGraph(editorGraph)).lightingIntrinsics;
  } catch {
    return undefined;
  }
}

function buildRenderGraph(
  editorGraph: EditorGraph,
  variants: readonly GeometryVariant[] = [],
): FXGraph<FXRenderNode> {
  return reconcile(
    new FXGraphReconciler(renderRegistry),
    serializeGraph(editorGraph, GraphKind.Render, variants),
  );
}

function buildBehaviorGraph(snapshot: FXGraphSnapshotData): FXGraph<FXBehaviorNode> {
  return reconcile(new FXGraphReconciler(behaviorRegistry), snapshot);
}

// The optional field is left out, not set to undefined, under exactOptionalPropertyTypes.
function withMaxLifetime(maxLifetime: number | undefined): { maxLifetime?: number } {
  return maxLifetime === undefined ? {} : { maxLifetime };
}

function reconcile<N extends FXRenderNode | FXBehaviorNode>(
  reconciler: FXGraphReconciler<N>,
  snapshot: FXGraphSnapshotData,
): FXGraph<N> {
  const graph = new FXGraph<N>();
  const result = reconciler.reconcile(graph, snapshot);
  const firstReconcileError = result.errors[0];
  if (firstReconcileError !== undefined) {
    throw new Error(`exportTypeScript: graph failed to reconcile: ${firstReconcileError.message}`);
  }
  return graph;
}

function createRenderRegistry(): FXNodeRegistry<FXRenderNode> {
  const registry = new FXNodeRegistry<FXRenderNode>();
  registerStandardRenderNodes(registry);
  registerManualRenderNodes(registry);
  return registry;
}

function createBehaviorRegistry(): FXNodeRegistry<FXBehaviorNode> {
  const registry = new FXNodeRegistry<FXBehaviorNode>();
  registerStandardBehaviorNodes(registry);
  registerManualBehaviorNodes(registry);
  return registry;
}

/** The parameter names of a shader's external sampler slots (`u_param_<name>` -> `<name>`). */
export function externalParamNames(shader: FXCompiledShader): string[] {
  const names: string[] = [];
  for (const handle of Object.values(shader.uniforms)) {
    if (handle.external !== undefined) {
      names.push(handle.external.slice(PARAM_SLOT_PREFIX.length));
    }
  }
  return names;
}

import type { FXRenderArtifact } from "sparcoon";

import type { FXRenderArtifactsByTier } from "../domain/renderBudget";
import { collectAttributeRequests } from "../engine/core/compiler/collectAttributeRequests";
import { FXGraph } from "../engine/core/FXGraph";
import { FXGraphReconciler } from "../engine/core/live/FXGraphReconciler";
import type { FXNodeRegistry } from "../engine/core/live/FXNodeRegistry";
import type { FXGraphSnapshotData } from "../engine/core/live/FXSnapshotData";
import type { FXAttributeRequest } from "../engine/core/socket/FXAttribute";
import type { FXCompiledShader } from "../engine/render/compiler/FXCompiledShader";
import type { FXGLSLRenderTier } from "../engine/render/compiler/FXRenderCompilers";
import { FX_GLSL_RENDER_COMPILERS } from "../engine/render/compiler/FXRenderCompilers";
import type { FXRenderNode } from "../engine/render/FXRenderNode";
import type { FXTarget } from "../engine/render/target/FXTarget";

/** What a preview compiled for its own tier, and how to compile the same graph again. */
export interface FXPreviewCompile {
  readonly tier: FXGLSLRenderTier;
  readonly shader: FXCompiledShader;
  /** `shader` as the preview draws it. */
  readonly artifact: FXRenderArtifact;
  /** Whether the project ships no Baseline tier (see `SourceState.webgl2Only`). */
  readonly webgl2Only: boolean;
  /** The snapshot the preview compiled from. */
  readonly snapshot: FXGraphSnapshotData;
  readonly registry: FXNodeRegistry<FXRenderNode>;
  readonly buildTarget: (attributes: readonly FXAttributeRequest[]) => FXTarget;
  /** Assembles the other tier's shader as `artifact` was. */
  readonly assemble: (shader: FXCompiledShader) => FXRenderArtifact;
}

/**
 * The graph's artifact for every GLSL tier the export ships. The preview's own tier reuses its
 * artifact, which also stands for a tier the graph does not compile for.
 */
export function everyTierArtifacts(preview: FXPreviewCompile): FXRenderArtifactsByTier {
  const ofTier = (tier: FXGLSLRenderTier): FXRenderArtifact => {
    const shader = tier === preview.tier ? undefined : compileForTier(tier, preview);
    return shader === undefined ? preview.artifact : preview.assemble(shader);
  };
  return {
    ...(preview.webgl2Only ? {} : { baseline: ofTier("baseline") }),
    standard: ofTier("standard"),
  };
}

/**
 * Compiles the previewed graph for `tier`, `undefined` when it does not compile. It compiles from
 * the snapshot with nodes of its own, because a node keeps the handles of its last compile and
 * recompiling the live graph would redirect value edits away from the preview.
 */
function compileForTier(
  tier: FXGLSLRenderTier,
  { registry, snapshot, buildTarget }: FXPreviewCompile,
): FXCompiledShader | undefined {
  const graph = new FXGraph<FXRenderNode>();
  try {
    const { errors } = new FXGraphReconciler(registry).reconcile(graph, snapshot);
    return errors.length > 0
      ? undefined
      : FX_GLSL_RENDER_COMPILERS[tier].compile(
          graph,
          buildTarget(collectAttributeRequests(graph).requests),
        );
  } catch {
    return undefined;
  } finally {
    /* Only counted, never drawn: what its nodes hold goes with them. */
    for (const node of graph.nodes.values()) {
      node.destroy?.();
    }
  }
}

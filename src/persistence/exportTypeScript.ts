/**
 * Exports a project as one TypeScript module: a class extending `sparcoon`'s `FXEffect` that
 * plays the effect given the runtime and the assets its external slots reference. Graphs compile
 * in `exportCompile`, literals are formatted in `exportLiterals`. The runtime is imported
 * (`sparcoon`, `sparcoon/helpers`), never emitted. A lit effect needs a light probe and a
 * directional light in the host scene.
 */

import type { FXGeometrySource, FXRenderMode } from "sparcoon";
import { FX_RUNTIME_VERSION } from "sparcoon/editor";

import { linkReaction, reactionSourceOf, reportsEvent } from "../domain/reactionLinking";
import { STRIP_GEOMETRY } from "../domain/stripChecks";
import type { FXJSHelperName } from "../engine/core/ir/FXHelpers.Internal";
import { FX_ASSET_KIND_LIST, mapAssetKinds } from "../engine/core/nodes/FXAssetKind";
import type { FXAttributeRequest } from "../engine/core/socket/FXAttribute";
import {
  behaviorArtifactBody,
  behaviorInterfaceBody,
  collectBehaviorHelpers,
  collectDrawHelpers,
  collectKernelDrawHelpers,
  helpersImportLines,
} from "../engine/emit/artifactLiterals";
import { FXKernelModuleWriter } from "../engine/emit/FXKernelModuleWriter";
import { FXRenderModuleWriter } from "../engine/emit/FXRenderModuleWriter";
import { glslTierValues, mapGLSLTiers } from "../engine/render/compiler/FXRenderCompilers";
import { textureContentOf } from "../model/assets";
import type { Reaction, SourceState } from "../model/editorState";
import { STRIP_NAMES, type StripName } from "../model/graphSlots";
import type { CompiledShadersByGLSLTier } from "./exportCompile";
import { compileProject, externalParamNames } from "./exportCompile";
import {
  assertUniqueLiveNames,
  assetsInterface,
  classDeclaration,
  classNameFor,
  type EmitterArtifactNames,
  emitterSpecLiteral,
  type ExternalAssetNames,
  importLine,
  meshSpecLiteral,
  needsLiveGetter,
  type OptionalType,
  projectSpecLiteral,
  type RenderArtifactNames,
  threeAssetTypes,
} from "./exportLiterals";

/** What a tier's render artifact adds to the name of its constant, e.g. `render0Standard`. */
const TIER_SUFFIXES = { baseline: "Baseline", standard: "Standard" } as const;

/** The external texture names of a render graph, whichever tier samples them. */
function externalNamesOf(shaders: CompiledShadersByGLSLTier): string[] {
  return [...new Set(glslTierValues(shaders).flatMap(externalParamNames))];
}

export interface EmitProjectOptions {
  /** Package specifier the emitted module imports the runtime from. @defaultValue `"sparcoon"` */
  readonly importSpecifier?: string;
}

export function emitProjectModule(source: SourceState, options: EmitProjectOptions = {}): string {
  const importSpecifier = options.importSpecifier ?? "sparcoon";
  const className = classNameFor(source.name);

  const jsHelpers = new Set<FXJSHelperName>();
  const importHelpers = (helpers: Iterable<FXJSHelperName>): void => {
    for (const helper of helpers) {
      jsHelpers.add(helper);
    }
  };
  const externalTextureNames = new Set<string>();
  const externalAssetNames = mapAssetKinds(() => new Set<string>());
  const artifactBlocks: string[] = [];
  const emitterSpecs: string[] = [];
  const meshSpecs: string[] = [];
  const usedTypes = new Set<OptionalType>();
  // One `FXRenderArtifact` constant per GLSL tier the project ships, in tier order - an emitter's
  // render and trail and a mesh's render alike.
  const renderWriter = new FXRenderModuleWriter();
  const kernelWriter = new FXKernelModuleWriter();
  const pushRenderArtifacts = (
    stem: string,
    shaders: CompiledShadersByGLSLTier,
    geometry: FXGeometrySource,
    attributes: readonly FXAttributeRequest[],
    renderMode: FXRenderMode,
  ): RenderArtifactNames => {
    const artifacts = mapGLSLTiers(shaders, (shader, tier) => ({
      name: `${stem}${TIER_SUFFIXES[tier]}`,
      shader,
    }));
    const tiers = glslTierValues(artifacts);
    for (const { shader } of tiers) {
      importHelpers(collectDrawHelpers(shader));
    }
    artifactBlocks.push(...renderWriter.tierDeclarations(tiers, geometry, attributes, renderMode));
    return mapGLSLTiers(artifacts, ({ name }) => name);
  };

  const collectGeometryName = (geometry: FXGeometrySource): void => {
    if (geometry.type === "custom") {
      externalAssetNames.mesh.add(geometry.external);
    }
    if (geometry.type === "variants") {
      for (const name of geometry.externals) {
        externalAssetNames.mesh.add(name);
      }
    }
  };

  const emitterIndex = new Map(source.scene.emitters.map((emitter, index) => [emitter.id, index]));
  // Compiled first, then linked: a reaction copies what its source's compiled slot holds.
  const { emitters: compiled, meshes: compiledMeshes } = compileProject(source);
  const reactionSources = new Map(
    compiled.map(({ emitter, ir }) => [emitter.id, reactionSourceOf(ir.kernel)]),
  );
  compiled.forEach(({ emitter, ir }, index) => {
    const inherits = ir.kernel.inherit?.entries ?? [];
    const copiesOf = (reaction: Reaction): readonly number[] =>
      linkReaction(reactionSources.get(reaction.source), reaction.on, inherits).copies;
    const behaviorName = `behavior${String(index)}`;
    const renderNames = ir.drawParticles
      ? pushRenderArtifacts(
          `render${String(index)}`,
          ir.shaders,
          ir.geometry,
          ir.renderAttributes,
          ir.renderMode,
        )
      : undefined;
    if (ir.simulatesOnCPU) {
      usedTypes.add("FXBehaviorArtifact");
      importHelpers(collectBehaviorHelpers(ir.kernel));
      artifactBlocks.push(
        `const ${behaviorName}: FXBehaviorArtifact = ${behaviorArtifactBody(ir.kernel)};`,
      );
    } else {
      usedTypes.add("FXBehaviorInterface");
      artifactBlocks.push(
        `const ${behaviorName}: FXBehaviorInterface = ${behaviorInterfaceBody(ir.kernel)};`,
      );
    }
    let gpuKernelName: string | undefined;
    if (ir.gpuProgram !== undefined) {
      gpuKernelName = `gpuKernel${String(index)}`;
      usedTypes.add("FXParticleKernelArtifact");
      importHelpers(collectKernelDrawHelpers(ir.gpuProgram));
      artifactBlocks.push(...kernelWriter.declarations(gpuKernelName, ir.gpuProgram));
    }
    // Each strip's artifacts, under `trail<index>` / `ribbon<index>`.
    const stripNames = (name: StripName): RenderArtifactNames | undefined => {
      const strip = ir[name];
      if (strip === undefined) {
        return undefined;
      }
      return pushRenderArtifacts(
        `${name}${String(index)}`,
        strip.shaders,
        STRIP_GEOMETRY,
        strip.renderAttributes,
        strip.renderMode,
      );
    };
    const names: EmitterArtifactNames = {
      ...(renderNames === undefined ? {} : { render: renderNames }),
      ...Object.fromEntries(
        STRIP_NAMES.flatMap((name) => {
          const written = stripNames(name);
          return written === undefined ? [] : [[name, written]];
        }),
      ),
    };
    // One external-slot list per emitter: the textures of every graph it ships, together.
    const slots = [
      ...new Set([
        ...(renderNames === undefined ? [] : externalNamesOf(ir.shaders)),
        ...STRIP_NAMES.flatMap((name) => {
          const strip = ir[name];
          return strip === undefined ? [] : externalNamesOf(strip.shaders);
        }),
      ]),
    ];
    slots.forEach((name) => externalTextureNames.add(name));
    collectGeometryName(ir.geometry);
    for (const kind of FX_ASSET_KIND_LIST) {
      ir.sampledAssets[kind].forEach((name) => externalAssetNames[kind].add(name));
    }
    /* A reaction on a signal its source does not raise never fires, and the runtime refuses it. */
    const raised = emitter.reactions.filter((reaction) => {
      const from = reactionSources.get(reaction.source);
      return from === undefined || reportsEvent(from, reaction.on);
    });
    emitterSpecs.push(
      emitterSpecLiteral({ ...emitter, reactions: raised }, ir, {
        names,
        behaviorName,
        gpuKernelName,
        slots,
        emitterIndex,
        copiesOf,
      }),
    );
  });

  compiledMeshes.forEach(({ mesh, ir }, index) => {
    const renderNames = pushRenderArtifacts(
      `meshRender${String(index)}`,
      ir.shaders,
      ir.geometry,
      [],
      ir.renderMode,
    );
    const slots = externalNamesOf(ir.shaders);
    slots.forEach((name) => externalTextureNames.add(name));
    collectGeometryName(ir.geometry);
    meshSpecs.push(meshSpecLiteral(mesh, renderNames, ir, slots));
  });

  assertUniqueLiveNames(source.scene.emitters, "emitter");
  assertUniqueLiveNames(source.scene.meshes, "VFX mesh");

  const specLiteral = projectSpecLiteral(source, emitterSpecs, meshSpecs);
  const externalNames: ExternalAssetNames = {
    textures: [...externalTextureNames],
    ...mapAssetKinds((kind) => [...externalAssetNames[kind]]),
  };
  const assetsBlock = assetsInterface(
    className,
    externalNames,
    new Map(source.assets.map((asset) => [asset.name, textureContentOf(asset)])),
  );
  if (source.scene.emitters.some(needsLiveGetter)) {
    usedTypes.add("FXEmitter");
  }
  if (externalTextureNames.size > 0) {
    usedTypes.add("FXExternalTexture");
  }
  const needsMeshType = source.scene.meshes.some(needsLiveGetter);

  const lines: string[] = [];
  // Machine-emitted kernel bodies use untyped plain-JS math helpers; @ts-nocheck/eslint-disable
  // skip checking them in a strict consumer without affecting the exported class/interface types.
  lines.push("// @ts-nocheck");
  lines.push("/* eslint-disable */");
  lines.push("// Generated by the Sparcoon editor. Do not edit by hand.");
  lines.push(`// Built against sparcoon ${FX_RUNTIME_VERSION}.`);
  lines.push(importLine(importSpecifier, usedTypes));
  const threeTypeImports = [
    ...new Set([...(needsMeshType ? ["Mesh"] : []), ...threeAssetTypes(externalNames)]),
  ].map((type) => `type ${type}`);
  if (threeTypeImports.length > 0) {
    lines.push(`import { ${threeTypeImports.join(", ")} } from "three";`);
  }
  lines.push(
    ...helpersImportLines(importSpecifier, [
      ...jsHelpers,
      ...renderWriter.helperNames(),
      ...kernelWriter.helperNames(),
    ]),
  );
  lines.push("");
  lines.push(...artifactBlocks.map((block) => `${block}\n`));
  lines.push(specLiteral);
  lines.push("");
  lines.push(assetsBlock);
  lines.push("");
  lines.push(classDeclaration(className, source.scene.emitters, source.scene.meshes));
  return lines.join("\n") + "\n";
}

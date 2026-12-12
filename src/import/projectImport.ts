/**
 * What an import reads from another engine's project: its effects, one per prefab holding particle
 * systems, and the images their materials name, decoded and named as library assets.
 */

import { uniqueAssetName } from "../domain/assetNames";
import { imageFileData } from "../util/imageFiles";
import type { ImportedTexture } from "./effectProject";
import type { ImportedEffect, ParticleMaterial } from "./particleModel";
import { baseName, type ProjectFiles } from "./projectFiles";

/** `read`, its result kept per key that `keyOf` gives, so that each material is read once. */
export function cachedReader<Input, Result>(
  read: (input: Input) => Result,
  keyOf: (input: Input) => string,
): (input: Input) => Result {
  const results = new Map<string, Result>();
  return (input) => {
    const key = keyOf(input);
    if (!results.has(key)) {
      results.set(key, read(input));
    }
    return results.get(key) as Result;
  };
}

export interface ProjectImport {
  /** Each effect with the path of the prefab it was read from. */
  readonly effects: readonly { readonly path: string; readonly effect: ImportedEffect }[];
  /** The textures the effects' materials name, by their path in the project. */
  readonly textures: ReadonlyMap<string, ImportedTexture>;
}

/**
 * The effects `readEffect` reads from the prefabs of `files`, those without particle systems left
 * out, with the images their materials name.
 */
export async function importProject(
  files: ProjectFiles,
  readEffect: (text: string, name: string) => ImportedEffect,
): Promise<ProjectImport> {
  const decoder = new TextDecoder();
  const effects = files
    .prefabs()
    .map((prefab) => ({
      path: prefab.path,
      effect: readEffect(decoder.decode(prefab.bytes), baseName(prefab.path)),
    }))
    .filter(({ effect }) => effect.systems.length > 0);
  const materials = effects.flatMap(({ effect }) =>
    effect.systems.flatMap((system): (ParticleMaterial | undefined)[] => [
      system.renderer?.material,
      system.renderer?.trailMaterial,
    ]),
  );
  return {
    effects,
    textures: await projectTextures(
      materials.map((material) => material?.texturePath),
      (path) => files.byPath(path)?.bytes,
    ),
  };
}

/** The note on an effect that holds `count` prefabs nested in it, none when it holds none. */
export function nestedPrefabNotes(count: number): string[] {
  return count > 0 ? [`${String(count)} nested prefab(s) left out: import each on its own`] : [];
}

/**
 * The images at `paths` that `bytesOf` finds and that decode, by path. Paths repeat and may be
 * `undefined`, and an image that is missing or does not decode is left out.
 */
async function projectTextures(
  paths: readonly (string | undefined)[],
  bytesOf: (path: string) => Uint8Array<ArrayBuffer> | undefined,
): Promise<Map<string, ImportedTexture>> {
  const textures = new Map<string, ImportedTexture>();
  const names: string[] = [];
  for (const path of paths) {
    if (path === undefined || textures.has(path)) {
      continue;
    }
    const bytes = bytesOf(path);
    const image = bytes === undefined ? undefined : await imageFileData(path, bytes);
    if (image === undefined) {
      continue;
    }
    const name = uniqueAssetName(path.split("/").pop() ?? path, names);
    names.push(name);
    textures.set(path, { name, label: baseName(path), ...image });
  }
  return textures;
}

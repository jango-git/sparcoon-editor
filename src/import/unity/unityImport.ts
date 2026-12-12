/**
 * The particle effects of a Unity project's files: one per prefab holding particle systems, with
 * the textures their materials draw with.
 */

import { uniqueAssetName } from "../../domain/assetNames";
import { imageFileData } from "../../util/imageFiles";
import type { ImportedTexture } from "../effectProject";
import type { ImportedEffect, ParticleMaterial } from "../particleModel";
import { builtInMaterial, readUnityMaterial } from "./unityMaterials";
import { readUnityEffect } from "./unityParticles";
import type { UnityProjectFiles } from "./unityProject";
import { parseUnityYaml } from "./unityYaml";

export interface UnityImport {
  /** Each effect with the path of the prefab it was read from. */
  readonly effects: readonly { readonly path: string; readonly effect: ImportedEffect }[];
  /** The textures the effects' materials name, by their path in the project. */
  readonly textures: ReadonlyMap<string, ImportedTexture>;
}

export async function importUnity(files: UnityProjectFiles): Promise<UnityImport> {
  const decoder = new TextDecoder();
  const lookup = (guid: string): { path: string; text: () => string } | undefined => {
    const asset = files.byGuid(guid);
    return asset === undefined
      ? undefined
      : { path: asset.path, text: () => decoder.decode(asset.bytes) };
  };
  const materials = new Map<string, ParticleMaterial | undefined>();
  const effects: { path: string; effect: ImportedEffect }[] = [];
  for (const prefab of files.prefabs()) {
    const effect = readUnityEffect(
      parseUnityYaml(decoder.decode(prefab.bytes)),
      baseName(prefab.path),
      (reference) => {
        const key = `${reference.guid}:${reference.fileId}`;
        if (!materials.has(key)) {
          const asset = lookup(reference.guid);
          materials.set(
            key,
            builtInMaterial(reference) ??
              (asset === undefined ? undefined : readUnityMaterial(asset.text(), lookup)),
          );
        }
        return materials.get(key);
      },
    );
    if (effect.systems.length > 0) {
      effects.push({ path: prefab.path, effect });
    }
  }
  const textures = new Map<string, ImportedTexture>();
  const names: string[] = [];
  for (const material of materials.values()) {
    const path = material?.texturePath;
    if (path === undefined || textures.has(path)) {
      continue;
    }
    const bytes = files.byPath(path)?.bytes;
    const image = bytes === undefined ? undefined : await imageFileData(path, bytes);
    if (image === undefined) {
      continue;
    }
    const name = uniqueAssetName(path.split("/").pop() ?? path, names);
    names.push(name);
    textures.set(path, { name, label: baseName(path), ...image });
  }
  return { effects, textures };
}

/** A path's file name without its folders and extension. */
function baseName(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.[^.]+$/, "");
}

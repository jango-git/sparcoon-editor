/**
 * The particle effects of a Unity project's files: one per prefab holding particle systems, with
 * the textures their materials draw with.
 */

import { assetLookup, type ProjectFiles } from "../projectFiles";
import { cachedReader, importProject, type ProjectImport } from "../projectImport";
import { builtInMaterial, readUnityMaterial } from "./unityMaterials";
import { readUnityEffect } from "./unityParticles";
import type { UnityReference } from "./unityValues";
import { parseUnityYaml } from "./unityYaml";

export function importUnity(files: ProjectFiles): Promise<ProjectImport> {
  const lookup = assetLookup((guid) => files.byId(guid));
  const material = cachedReader(
    (reference: UnityReference) => {
      const asset = lookup(reference.guid);
      return (
        builtInMaterial(reference) ??
        (asset === undefined ? undefined : readUnityMaterial(asset.text(), lookup))
      );
    },
    (reference) => `${reference.guid}:${reference.fileId}`,
  );
  return importProject(files, (text, name) =>
    readUnityEffect(parseUnityYaml(text), name, material),
  );
}

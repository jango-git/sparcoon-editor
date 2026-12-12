/**
 * The particle effects of a Cocos Creator project's files: one per prefab holding particle
 * systems, with the textures their materials draw with.
 */

import { assetLookup, type ProjectFiles } from "../projectFiles";
import { cachedReader, importProject, type ProjectImport } from "../projectImport";
import { CocosObjects } from "./cocosJson";
import { builtInMaterial, readCocosMaterial } from "./cocosMaterials";
import { readCocosEffect } from "./cocosParticles";
import { cocosAsset } from "./cocosProject";

export function importCocos(files: ProjectFiles): Promise<ProjectImport> {
  const lookup = assetLookup((uuid) => cocosAsset(files, uuid));
  const material = cachedReader(
    (uuid: string) => {
      const asset = lookup(uuid);
      return (
        builtInMaterial(uuid) ??
        (asset === undefined ? undefined : readCocosMaterial(asset.text(), asset.path, lookup))
      );
    },
    (uuid) => uuid.toLowerCase(),
  );
  return importProject(files, (text, name) => {
    const objects = CocosObjects.parse(text);
    return objects === undefined
      ? { name, systems: [], notes: [] }
      : readCocosEffect(objects, name, {
          material,
          texturePath: (uuid) => lookup(uuid)?.path,
        });
  });
}

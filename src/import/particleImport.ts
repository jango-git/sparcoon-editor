/**
 * Particle effects made in another engine, read from its files into editor projects: one project
 * per effect found. Reads Unity, a `.unitypackage` or the files of a project folder, and Cocos
 * Creator, the files of a project folder. A folder keeps its `.meta` files, which tell the two
 * engines apart.
 */

import type { SourceState } from "../model/editorState";
import { readStoredSource } from "../persistence/loadState";
import { unwrapProject, wrapProject } from "../persistence/projectEnvelope";
import { importCocos } from "./cocos/cocosImport";
import { cocosFolderFiles, isCocosProject, isReadCocosFile } from "./cocos/cocosProject";
import { type EffectProject, effectProject } from "./effectProject";
import type { ProjectFile } from "./projectFiles";
import type { ProjectImport } from "./projectImport";
import { importUnity } from "./unity/unityImport";
import { isReadUnityFile, unityFolderFiles, unityPackageFiles } from "./unity/unityProject";

export interface ImportedProject extends EffectProject {
  /** The effect's name in its engine, the prefab's file name. */
  readonly name: string;
  /** The path of the file the effect was read from, as its project names it. */
  readonly path: string;
}

/** Whether an import reads the file at `path`, so that other files need not be read at all. */
export function isImportFile(path: string): boolean {
  return isPackage(path) || isReadUnityFile(path) || isReadCocosFile(path);
}

/** The effects in `files`, each as a project. Empty when the files hold no particle effect. */
export async function importParticleFiles(
  files: readonly ProjectFile[],
): Promise<ImportedProject[]> {
  const packages = files.filter((file) => isPackage(file.path));
  const imports: Promise<ProjectImport>[] = packages.map(async (file) =>
    importUnity(await unityPackageFiles(file.bytes)),
  );
  const loose = files.filter((file) => !packages.includes(file));
  if (loose.length > 0) {
    imports.push(
      isCocosProject(loose)
        ? importCocos(cocosFolderFiles(loose))
        : importUnity(unityFolderFiles(loose)),
    );
  }
  const projects: ImportedProject[] = [];
  for (const { effects, textures } of await Promise.all(imports)) {
    for (const { path, effect } of effects) {
      projects.push({ name: effect.name, path, ...effectProject(effect, textures) });
    }
  }
  return projects;
}

function isPackage(path: string): boolean {
  return path.toLowerCase().endsWith(".unitypackage");
}

/** `project` read the way a project file is, ready to replace the document with. */
export async function importedSource(project: ImportedProject): Promise<SourceState | undefined> {
  return readStoredSource(unwrapProject(wrapProject(project.source)));
}

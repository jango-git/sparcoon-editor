/**
 * Particle effects made in another engine, read from its files into editor projects: one project
 * per effect found. Reads Unity: a `.unitypackage`, or the files of a project folder with their
 * `.meta` files.
 */

import type { SourceState } from "../model/editorState";
import { readStoredSource } from "../persistence/loadState";
import { unwrapProject, wrapProject } from "../persistence/projectEnvelope";
import { type EffectProject, effectProject } from "./effectProject";
import { importUnity } from "./unity/unityImport";
import { isReadUnityFile, UnityProjectFiles } from "./unity/unityProject";

/** A file to import from: its path within what was picked, and its bytes. */
export interface ImportFile {
  readonly path: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface ImportedProject extends EffectProject {
  /** The effect's name in its engine, the prefab's file name. */
  readonly name: string;
  /** The path of the file the effect was read from, as its project names it. */
  readonly path: string;
}

/** Whether an import reads the file at `path`, so that other files need not be read at all. */
export function isImportFile(path: string): boolean {
  return isPackage(path) || isReadUnityFile(path);
}

/** The effects in `files`, each as a project. Empty when the files hold no particle effect. */
export async function importParticleFiles(
  files: readonly ImportFile[],
): Promise<ImportedProject[]> {
  const packages = files.filter((file) => isPackage(file.path));
  const sources = await Promise.all(
    packages.map((file) => UnityProjectFiles.fromPackage(file.bytes)),
  );
  const loose = files.filter((file) => !packages.includes(file));
  if (loose.length > 0) {
    sources.push(UnityProjectFiles.fromFiles(loose));
  }
  const projects: ImportedProject[] = [];
  for (const source of sources) {
    const { effects, textures } = await importUnity(source);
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

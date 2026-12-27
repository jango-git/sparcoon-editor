/**
 * Whole-project agent calls: the project file in and out, bundled presets, particle effects of
 * another engine, the TypeScript export and the asset zip. They use the same paths as the Content
 * screen's Import/Export block.
 */

import { errorText } from "../engine/core/errorText";
import {
  type ImportedProject,
  importedSource,
  importParticleFiles,
} from "../import/particleImport";
import { setProjectName, setSharedPrograms, setWebGL2Only } from "../model/commands";
import { emitProjectModule } from "../persistence/exportTypeScript";
import { loadPresetSource, PROJECT_PRESETS } from "../persistence/presets";
import { deserializeProject, serializeProject } from "../persistence/projectFile";
import { type DocumentReplaceTarget, replaceDocument } from "../persistence/replaceDocument";
import { libraryZip } from "../ui/assetFiles";
import { base64ToBytes, bytesToBase64 } from "../util/bytes";
import { AgentError } from "./errors";
import { type SceneView, sceneView } from "./views";

/** A file of another engine's project, its bytes as base64. */
export interface ImportFileView {
  /** Its path within the package or folder, `Assets/Effects/Fire.prefab` for one. */
  readonly path: string;
  readonly base64: string;
}

/** A particle effect found in imported files. */
export interface ImportedEffectView {
  readonly name: string;
  /** The path of the prefab it was read from, which tells apart effects of one name. */
  readonly path: string;
  /** What the import left out or approximated, one line each, the system named first. */
  readonly notes: readonly string[];
}

export interface ProjectApi {
  /** The project file (`.json`) text, assets inlined. */
  get(): Promise<string>;
  /**
   * Replaces the document with a project file's text (one undo step) and returns the loaded scene,
   * as `scene.get()` would. Damaged parts of a readable file are repaired or dropped silently, the
   * same as on the editor's own load; compile problems are reported by `status()`. A project saved
   * in a later format is rejected.
   */
  load(json: string): Promise<SceneView>;
  /**
   * The particle effects in a Unity or Cocos Creator project's files, as the Content screen's
   * import lists them: the files of a `.unitypackage`, or of a project folder with their `.meta`
   * files.
   */
  listParticleEffects(files: readonly ImportFileView[]): Promise<readonly ImportedEffectView[]>;
  /**
   * Replaces the document with the effect `effect` of `files` (one undo step), as the Content
   * screen's import loads it, and returns the loaded scene. `effect` is the effect's path, or
   * its name when no other effect has it. The notes of `listParticleEffects` are also in each
   * emitter's behavior graph, as a comment.
   */
  importParticles(files: readonly ImportFileView[], effect: string): Promise<SceneView>;
  /** Ids of the bundled starter projects. */
  presets(): readonly string[];
  /** Replaces the document with a bundled preset and returns the loaded scene. */
  loadPreset(id: string): Promise<SceneView>;
  /**
   * Names the project (one undo step). The name is the exported class's name (PascalCased) and
   * the file stem; blank falls back to "Effect".
   */
  setName(name: string): void;
  /**
   * Whether the TypeScript export shares GPU programs (one undo step): numbers and curves set in
   * the graphs then ship as data, and emitters of the same structure, of this effect or another
   * exported the same way, run one program on WebGL2. Off in a new project.
   */
  setSharedPrograms(shared: boolean): void;
  /**
   * Whether the TypeScript export runs on WebGL2 only (one undo step). The module then has no
   * WebGL1 shaders, and no CPU simulation for the emitters that every WebGL2 GPU simulates, and the
   * effect throws when it is created without a WebGL2 renderer. Off in a new project.
   */
  setWebGL2Only(only: boolean): void;
  /** The self-contained TypeScript effect module the editor exports. */
  exportTypeScript(): string;
  /** The zip of the library's images, meshes and volumes the editor exports, as base64. */
  exportZip(): Promise<string>;
}

export function createProjectApi(target: DocumentReplaceTarget): ProjectApi {
  return {
    get: () => serializeProject(target.store.getSource(), target.camera.view),

    load: async (json): Promise<SceneView> => {
      const read = await deserializeProject(json);
      if (read.kind === "newer") {
        throw new AgentError(
          "invalid_argument",
          `The project was saved by Sparcoon Editor ${read.editor ?? "?"} in a later format.`,
        );
      }
      if (read.kind === "unreadable") {
        throw new AgentError("invalid_argument", "Not a readable project file.");
      }
      replaceDocument(target, read.source, read.camera);
      return sceneView(target.store.getSource());
    },

    listParticleEffects: async (files): Promise<readonly ImportedEffectView[]> =>
      (await readImportFiles(files)).map((project) => ({
        name: project.name,
        path: project.path,
        notes: project.notes,
      })),

    importParticles: async (files, effect): Promise<SceneView> => {
      const projects = await readImportFiles(files);
      const byPath = projects.filter((candidate) => candidate.path === effect);
      const matches =
        byPath.length > 0 ? byPath : projects.filter((candidate) => candidate.name === effect);
      const [project] = matches;
      if (project === undefined) {
        throw new AgentError(
          "not_found",
          `No particle effect "${effect}" in the files; found ${projects.map((each) => `"${each.path}"`).join(", ") || "none"}.`,
        );
      }
      if (matches.length > 1) {
        throw new AgentError(
          "invalid_argument",
          `Several effects are named "${effect}"; give one of their paths: ${matches.map((each) => `"${each.path}"`).join(", ")}.`,
        );
      }
      const source = await importedSource(project);
      if (source === undefined) {
        throw new AgentError("rejected", `The effect "${effect}" did not load.`);
      }
      replaceDocument(target, source, undefined);
      return sceneView(target.store.getSource());
    },

    presets: () => PROJECT_PRESETS.map((preset) => preset.id),

    loadPreset: async (id): Promise<SceneView> => {
      const preset = PROJECT_PRESETS.find((candidate) => candidate.id === id);
      if (preset === undefined) {
        throw new AgentError("not_found", `No preset "${id}".`);
      }
      const loaded = await loadPresetSource(preset);
      replaceDocument(target, loaded.source, loaded.camera);
      return sceneView(target.store.getSource());
    },

    setName: (name): void => {
      if (typeof name !== "string") {
        throw new AgentError("invalid_argument", "name must be a string.");
      }
      setProjectName(target.store, name);
    },

    setSharedPrograms: (shared): void => {
      if (typeof shared !== "boolean") {
        throw new AgentError("invalid_argument", "shared must be a boolean.");
      }
      setSharedPrograms(target.store, shared);
    },

    setWebGL2Only: (only): void => {
      if (typeof only !== "boolean") {
        throw new AgentError("invalid_argument", "only must be a boolean.");
      }
      setWebGL2Only(target.store, only);
    },

    exportTypeScript: (): string => {
      try {
        return emitProjectModule(target.store.getSource());
      } catch (error) {
        throw new AgentError("compile_failed", errorText(error));
      }
    },

    exportZip: async (): Promise<string> =>
      bytesToBase64(await libraryZip(target.store.getSource())),
  };
}

async function readImportFiles(files: readonly ImportFileView[]): Promise<ImportedProject[]> {
  if (!Array.isArray(files)) {
    throw new AgentError("invalid_argument", "files must be an array of { path, base64 }.");
  }
  return importParticleFiles(
    files.map((file, index) => {
      if (typeof file.path !== "string" || typeof file.base64 !== "string") {
        throw new AgentError(
          "invalid_argument",
          `files[${String(index)}] must be { path: string, base64: string }.`,
        );
      }
      return { path: file.path, bytes: base64ToBytes(file.base64) };
    }),
  );
}

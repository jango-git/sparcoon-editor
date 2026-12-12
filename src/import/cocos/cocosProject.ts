/**
 * The files of a Cocos Creator project an import reads, found by path and by the UUID their
 * `.meta` file gives them. A `.meta` file also names the assets imported from its file, such as
 * an image's texture, as `<uuid>@<id>`, and those are found as the file itself.
 */

import { isRecord } from "../../util/guards";
import { hasExtension, IMAGE_EXTENSIONS, type ProjectFile, ProjectFiles } from "../projectFiles";
import { CocosObjects, textOf } from "./cocosJson";

/** The extensions of the files an import reads: prefabs, materials, effects and images. */
const READ_EXTENSIONS = [".prefab", ".mtl", ".effect", ...IMAGE_EXTENSIONS];

/** Whether an import reads the project file at `path`, or the `.meta` file of one it reads. */
export function isReadCocosFile(path: string): boolean {
  return hasExtension(path, READ_EXTENSIONS);
}

/**
 * Whether `files` are a Cocos Creator project's rather than a Unity one's: its `.meta` files and
 * prefabs are JSON.
 */
export function isCocosProject(files: readonly ProjectFile[]): boolean {
  return files.some((file) => {
    if (!hasExtension(file.path, [".prefab"]) && !file.path.endsWith(".meta")) {
      return false;
    }
    const first = new TextDecoder().decode(file.bytes.subarray(0, 64)).trimStart()[0];
    return first === "{" || first === "[";
  });
}

/** Loose project files: each asset with a `.meta` beside it is found by the UUIDs it names. */
export function cocosFolderFiles(files: readonly ProjectFile[]): ProjectFiles {
  return ProjectFiles.fromMetaFiles(files, metaUuids);
}

/** The file of the asset `uuid`, or for `<uuid>@<id>` the file that asset was imported from. */
export function cocosAsset(files: ProjectFiles, uuid: string): ProjectFile | undefined {
  return files.byId(uuid) ?? files.byId(uuid.split("@")[0] ?? uuid);
}

/** The UUIDs a `.meta` file names: its own and those of the assets imported from its file. */
function metaUuids(text: string): string[] {
  const uuids: string[] = [];
  const collect = (value: unknown): void => {
    if (!isRecord(value)) {
      return;
    }
    const uuid = textOf(value["uuid"]);
    if (uuid !== undefined) {
      uuids.push(uuid);
    }
    const subMetas = value["subMetas"];
    if (isRecord(subMetas)) {
      Object.values(subMetas).forEach(collect);
    }
  };
  collect(CocosObjects.parse(text)?.at(0));
  return uuids;
}

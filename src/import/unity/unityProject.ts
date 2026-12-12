/**
 * The files of a Unity project an import reads, found by path and by the GUID their `.meta` file
 * gives them: from a `.unitypackage`, or from loose files that keep their `.meta` files.
 */

import { pipeBytes } from "../../util/bytes";
import { readTar } from "../../util/tar";
import { hasExtension, IMAGE_EXTENSIONS, type ProjectFile, ProjectFiles } from "../projectFiles";

const META_GUID = /^guid: ([0-9a-fA-F]{32})\s*$/m;

/** The extensions of the files an import reads: prefabs, materials, shaders and images. */
const READ_EXTENSIONS = [".prefab", ".mat", ".shader", ...IMAGE_EXTENSIONS];

/** Whether an import reads the project file at `path`, or the `.meta` file of one it reads. */
export function isReadUnityFile(path: string): boolean {
  return hasExtension(path, READ_EXTENSIONS);
}

/**
 * The assets of a `.unitypackage`: a gzipped tar holding, per asset, a folder named by its GUID
 * with the asset, its `.meta` and a `pathname` file naming its path in the project.
 */
export async function unityPackageFiles(
  packageBytes: Uint8Array<ArrayBuffer>,
): Promise<ProjectFiles> {
  const entries = readTar(await pipeBytes(packageBytes, new DecompressionStream("gzip")));
  const folders = new Map<string, { asset?: Uint8Array<ArrayBuffer>; path?: string | undefined }>();
  for (const entry of entries) {
    const [guid, part] = entry.path.split("/");
    if (guid === undefined || part === undefined) {
      continue;
    }
    const folder = folders.get(guid) ?? {};
    if (part === "asset") {
      folder.asset = entry.bytes;
    } else if (part === "pathname") {
      folder.path = new TextDecoder().decode(entry.bytes).split("\n")[0]?.trim();
    }
    folders.set(guid, folder);
  }
  const guids = new Map<string, ProjectFile>();
  for (const [guid, folder] of folders) {
    if (folder.asset !== undefined && folder.path !== undefined) {
      guids.set(guid.toLowerCase(), { path: folder.path, bytes: folder.asset });
    }
  }
  return new ProjectFiles([...guids.values()], guids);
}

/** Loose project files: each asset with a `.meta` beside it is found by the GUID it names. */
export function unityFolderFiles(files: readonly ProjectFile[]): ProjectFiles {
  return ProjectFiles.fromMetaFiles(files, (meta) => {
    const guid = META_GUID.exec(meta)?.[1];
    return guid === undefined ? [] : [guid];
  });
}

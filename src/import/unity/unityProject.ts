/**
 * The files of a Unity project an import reads, found by path and by the GUID their `.meta` file
 * gives them: from a `.unitypackage`, or from loose files that keep their `.meta` files.
 */

import { pipeBytes } from "../../util/bytes";
import { readTar } from "../../util/tar";

export interface UnityAsset {
  readonly path: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

const META_GUID = /^guid: ([0-9a-fA-F]{32})\s*$/m;

/** The extensions of the files an import reads: prefabs, materials, shaders and images. */
const READ_EXTENSIONS = [
  ".prefab",
  ".mat",
  ".shader",
  ".png",
  ".jpg",
  ".jpeg",
  ".tga",
  ".tif",
  ".tiff",
];

/** Whether an import reads the project file at `path`, or the `.meta` file of one it reads. */
export function isReadUnityFile(path: string): boolean {
  const lower = path.toLowerCase();
  const asset = lower.endsWith(".meta") ? lower.slice(0, -".meta".length) : lower;
  return READ_EXTENSIONS.some((extension) => asset.endsWith(extension));
}

export class UnityProjectFiles {
  private constructor(
    private readonly assets: readonly UnityAsset[],
    private readonly guids: ReadonlyMap<string, UnityAsset>,
  ) {}

  /**
   * The assets of a `.unitypackage`: a gzipped tar holding, per asset, a folder named by its GUID
   * with the asset, its `.meta` and a `pathname` file naming its path in the project.
   */
  public static async fromPackage(
    packageBytes: Uint8Array<ArrayBuffer>,
  ): Promise<UnityProjectFiles> {
    const entries = readTar(await pipeBytes(packageBytes, new DecompressionStream("gzip")));
    const folders = new Map<
      string,
      { asset?: Uint8Array<ArrayBuffer>; path?: string | undefined }
    >();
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
    const guids = new Map<string, UnityAsset>();
    for (const [guid, folder] of folders) {
      if (folder.asset !== undefined && folder.path !== undefined) {
        guids.set(guid.toLowerCase(), { path: folder.path, bytes: folder.asset });
      }
    }
    return new UnityProjectFiles([...guids.values()], guids);
  }

  /** Loose project files: each asset with a `.meta` beside it is found by the GUID it names. */
  public static fromFiles(files: readonly UnityAsset[]): UnityProjectFiles {
    const byPath = new Map(files.map((file) => [file.path, file]));
    const guids = new Map<string, UnityAsset>();
    for (const file of files) {
      if (!file.path.endsWith(".meta")) {
        continue;
      }
      const guid = META_GUID.exec(new TextDecoder().decode(file.bytes))?.[1];
      const asset = byPath.get(file.path.slice(0, -".meta".length));
      if (guid !== undefined && asset !== undefined) {
        guids.set(guid.toLowerCase(), asset);
      }
    }
    return new UnityProjectFiles(
      files.filter((file) => !file.path.endsWith(".meta")),
      guids,
    );
  }

  public byPath(path: string): UnityAsset | undefined {
    return this.assets.find((asset) => asset.path === path);
  }

  public byGuid(guid: string): UnityAsset | undefined {
    return this.guids.get(guid.toLowerCase());
  }

  /** The prefabs, by path. */
  public prefabs(): UnityAsset[] {
    return this.assets
      .filter((asset) => asset.path.toLowerCase().endsWith(".prefab"))
      .sort((a, b) => a.path.localeCompare(b.path));
  }
}

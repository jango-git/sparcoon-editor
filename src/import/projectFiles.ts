/**
 * The files of another engine's project an import reads, found by path and by the ID the engine
 * gives each in its `.meta` file.
 */

/** A file of a source project: its path within what was picked, and its bytes. */
export interface ProjectFile {
  readonly path: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/** The extensions of the images an import reads. */
export const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".tga", ".tif", ".tiff"];

/** Whether the file at `path` has one of `extensions`, or is the `.meta` file of one that has. */
export function hasExtension(path: string, extensions: readonly string[]): boolean {
  const lower = path.toLowerCase();
  const asset = lower.endsWith(".meta") ? lower.slice(0, -".meta".length) : lower;
  return extensions.some((extension) => asset.endsWith(extension));
}

/** The files of a project, found by path and, case aside, by the IDs the engine gives them. */
export class ProjectFiles {
  constructor(
    private readonly files: readonly ProjectFile[],
    private readonly ids: ReadonlyMap<string, ProjectFile>,
  ) {}

  /**
   * `files` without their `.meta` files, each found by the IDs `idsOf` reads from its `.meta`
   * file's text.
   */
  public static fromMetaFiles(
    files: readonly ProjectFile[],
    idsOf: (metaText: string) => readonly string[],
  ): ProjectFiles {
    const byPath = new Map(files.map((file) => [file.path, file]));
    const ids = new Map<string, ProjectFile>();
    for (const file of files) {
      if (!file.path.endsWith(".meta")) {
        continue;
      }
      const asset = byPath.get(file.path.slice(0, -".meta".length));
      if (asset === undefined) {
        continue;
      }
      for (const id of idsOf(new TextDecoder().decode(file.bytes))) {
        ids.set(id.toLowerCase(), asset);
      }
    }
    return new ProjectFiles(
      files.filter((file) => !file.path.endsWith(".meta")),
      ids,
    );
  }

  public byPath(path: string): ProjectFile | undefined {
    return this.files.find((file) => file.path === path);
  }

  public byId(id: string): ProjectFile | undefined {
    return this.ids.get(id.toLowerCase());
  }

  /** The prefabs, by path. */
  public prefabs(): ProjectFile[] {
    return this.files
      .filter((file) => file.path.toLowerCase().endsWith(".prefab"))
      .sort((a, b) => a.path.localeCompare(b.path));
  }
}

/** Finds a file of the project by the ID its engine gives it: its path and its text. */
export type AssetLookup = (
  id: string,
) => { readonly path: string; readonly text: () => string } | undefined;

/** The lookup of the files `find` finds by ID. */
export function assetLookup(find: (id: string) => ProjectFile | undefined): AssetLookup {
  const decoder = new TextDecoder();
  return (id) => {
    const file = find(id);
    return file === undefined
      ? undefined
      : { path: file.path, text: () => decoder.decode(file.bytes) };
  };
}

/** A path's file name without its folders and extension. */
export function baseName(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.[^.]+$/, "");
}

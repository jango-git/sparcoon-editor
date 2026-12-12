import { describe, expect, it } from "vitest";

import { UnityProjectFiles } from "../../src/import/unity/unityProject";

const BLOCK = 512;
const encoder = new TextEncoder();

function file(path: string, text: string): { path: string; bytes: Uint8Array<ArrayBuffer> } {
  return { path, bytes: encoder.encode(text) };
}

/** A tar archive holding `entries`, each a path and its text. */
function tar(entries: readonly (readonly [string, string])[]): Uint8Array<ArrayBuffer> {
  const blocks: Uint8Array<ArrayBuffer>[] = [];
  for (const [path, text] of entries) {
    const body = encoder.encode(text);
    const header = new Uint8Array(BLOCK);
    header.set(encoder.encode(path), 0);
    header.set(encoder.encode(`${body.length.toString(8).padStart(11, "0")}\0`), 124);
    header.set(encoder.encode("0"), 156);
    const padded = new Uint8Array(Math.ceil(body.length / BLOCK) * BLOCK);
    padded.set(body);
    blocks.push(header, padded);
  }
  blocks.push(new Uint8Array(2 * BLOCK));
  const bytes = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 0));
  let offset = 0;
  for (const block of blocks) {
    bytes.set(block, offset);
    offset += block.length;
  }
  return bytes;
}

async function gzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const GUID = "0123456789abcdef0123456789abcdef";

describe("UnityProjectFiles", () => {
  it("finds loose files by the GUID their .meta names", () => {
    const files = UnityProjectFiles.fromFiles([
      file("Assets/Fire.prefab", "%YAML 1.1"),
      file("Assets/Fire.prefab.meta", `fileFormatVersion: 2\nguid: ${GUID.toUpperCase()}\n`),
      file("Assets/Spark.png", "png"),
    ]);
    expect(files.byGuid(GUID)?.path).toBe("Assets/Fire.prefab");
    expect(files.byPath("Assets/Spark.png")?.path).toBe("Assets/Spark.png");
    expect(files.prefabs().map((prefab) => prefab.path)).toEqual(["Assets/Fire.prefab"]);
  });

  it("reads a package's assets by their GUID folders and path names", async () => {
    const files = await UnityProjectFiles.fromPackage(
      await gzip(
        tar([
          [`${GUID}/asset`, "%YAML 1.1"],
          [`${GUID}/asset.meta`, `guid: ${GUID}`],
          [`${GUID}/pathname`, "Assets/Fire.prefab\n00"],
          ["fedcba9876543210fedcba9876543210/pathname", "Assets/Folder"],
        ]),
      ),
    );
    expect(files.byGuid(GUID)?.path).toBe("Assets/Fire.prefab");
    expect(new TextDecoder().decode(files.byPath("Assets/Fire.prefab")?.bytes)).toBe("%YAML 1.1");
    expect(files.prefabs()).toHaveLength(1);
    expect(files.byGuid("fedcba9876543210fedcba9876543210")).toBeUndefined();
  });
});

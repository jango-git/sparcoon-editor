import { describe, expect, it } from "vitest";

import { readTar } from "../../src/util/tar";

const BLOCK = 512;

/** A tar header block for an entry `name` of `size` bytes and `type`. */
function header(name: string, size: number, type: string): Uint8Array<ArrayBuffer> {
  const block = new Uint8Array(BLOCK);
  const encoder = new TextEncoder();
  block.set(encoder.encode(name).subarray(0, 100), 0);
  block.set(encoder.encode(`${size.toString(8).padStart(11, "0")}\0`), 124);
  block.set(encoder.encode(type), 156);
  block.set(encoder.encode("ustar\0"), 257);
  return block;
}

/** An entry: its header and its body padded to whole blocks. */
function entry(name: string, body: string, type = "0"): Uint8Array<ArrayBuffer>[] {
  const bytes = new TextEncoder().encode(body);
  const padded = new Uint8Array(Math.ceil(bytes.length / BLOCK) * BLOCK);
  padded.set(bytes);
  return [header(name, bytes.length, type), padded];
}

function archive(parts: Uint8Array<ArrayBuffer>[][]): Uint8Array<ArrayBuffer> {
  const blocks = [...parts.flat(), new Uint8Array(2 * BLOCK)];
  const bytes = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 0));
  let offset = 0;
  for (const block of blocks) {
    bytes.set(block, offset);
    offset += block.length;
  }
  return bytes;
}

describe("readTar", () => {
  it("reads files and skips directories", () => {
    const files = readTar(
      archive([entry("guid/", "", "5"), entry("guid/pathname", "Assets/Fire.prefab")]),
    );
    expect(files.map((file) => file.path)).toEqual(["guid/pathname"]);
    expect(new TextDecoder().decode(files[0]?.bytes)).toBe("Assets/Fire.prefab");
  });

  it("names a file by a preceding PAX path or GNU long name", () => {
    const long = `${"a".repeat(120)}/asset`;
    const record = `${String(long.length + 12)} path=${long}\n`;
    const files = readTar(
      archive([
        entry("PaxHeader", record, "x"),
        entry("short", "pax"),
        entry("././@LongLink", long, "L"),
        entry("short", "gnu"),
        entry("./plain", "plain"),
      ]),
    );
    expect(files.map((file) => file.path)).toEqual([long, long, "plain"]);
  });
});

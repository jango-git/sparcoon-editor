/**
 * Reads the files of a tar archive: ustar names with their prefix, PAX `path` records, and GNU
 * long names. Directories, links and other entries are skipped. An old GNU header has no prefix.
 */

export interface TarFile {
  readonly path: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

const BLOCK = 512;

export function readTar(archive: Uint8Array<ArrayBuffer>): TarFile[] {
  const files: TarFile[] = [];
  let offset = 0;
  let pendingPath: string | undefined;
  while (offset + BLOCK <= archive.length) {
    const header = archive.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) {
      break;
    }
    const size = Number.parseInt(text(header, 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(header[156] ?? 0);
    const prefix = text(header, 257, 6) === "ustar" ? text(header, 345, 155) : "";
    const name = text(header, 0, 100);
    const body = archive.subarray(offset + BLOCK, offset + BLOCK + size);
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "x") {
      pendingPath = paxPath(body) ?? pendingPath;
      continue;
    }
    if (type === "L") {
      pendingPath = text(body, 0, body.length);
      continue;
    }
    const path = pendingPath ?? (prefix === "" ? name : `${prefix}/${name}`);
    pendingPath = undefined;
    if (type === "0" || type === "\0" || type === "7") {
      files.push({ path: path.replace(/^\.\//, ""), bytes: body.slice() });
    }
  }
  return files;
}

/** The text of `length` bytes at `start`, up to the first zero byte. */
function text(bytes: Uint8Array, start: number, length: number): string {
  const field = bytes.subarray(start, start + length);
  const end = field.indexOf(0);
  return new TextDecoder().decode(end < 0 ? field : field.subarray(0, end));
}

/** The `path` of a PAX extended header: records of `<length> <key>=<value>\n`. */
function paxPath(body: Uint8Array): string | undefined {
  for (const record of new TextDecoder().decode(body).split("\n")) {
    const match = /^\d+ path=(.*)$/.exec(record) ?? undefined;
    if (match !== undefined) {
      return match[1];
    }
  }
  return undefined;
}

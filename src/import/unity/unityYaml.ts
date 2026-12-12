/**
 * Reads the YAML Unity writes for scenes, prefabs and materials: a stream of documents, each one
 * object with a class ID and a file ID. Scalars stay strings, since file IDs exceed the integers a
 * number holds exactly.
 */

export type YamlValue = string | readonly YamlValue[] | YamlMap;

export interface YamlMap {
  readonly [key: string]: YamlValue;
}

/** One object of a Unity file: `--- !u!<classId> &<fileId>`, then its type name and fields. */
export interface UnityObject {
  readonly classId: number;
  readonly fileId: string;
  readonly type: string;
  /** A placeholder for an object of a nested prefab, its fields kept in that prefab. */
  readonly stripped: boolean;
  readonly fields: YamlMap;
}

const DOCUMENT_HEADER = /^--- !u!(\d+) &(-?\d+)( stripped)?/;
const MAP_KEY = /^([^\s{}[\]'"#-][^:]*|-[^\s:][^:]*):(?: (.*))?$/;

/** The objects of the Unity YAML file `text`, in file order. */
export function parseUnityYaml(text: string): UnityObject[] {
  const lines = text.split(/\r?\n/);
  const objects: UnityObject[] = [];
  let index = 0;
  while (index < lines.length) {
    const header = DOCUMENT_HEADER.exec(lines[index] ?? "") ?? undefined;
    index += 1;
    if (header === undefined) {
      continue;
    }
    const body: string[] = [];
    while (index < lines.length && !(lines[index] ?? "").startsWith("--- ")) {
      body.push(lines[index] ?? "");
      index += 1;
    }
    const root = new BlockParser(body).parseDocument();
    const [type, fields] = Object.entries(root)[0] ?? ["", {}];
    objects.push({
      classId: Number(header[1]),
      fileId: header[2] ?? "",
      type,
      stripped: header[3] !== undefined,
      fields: isYamlMap(fields) ? fields : {},
    });
  }
  return objects;
}

export function isYamlMap(value: YamlValue | undefined): value is YamlMap {
  return typeof value === "object" && !Array.isArray(value);
}

/** Block-style YAML: maps by indentation, sequences of `- ` items, flow and quoted scalars. */
class BlockParser {
  private index = 0;

  constructor(private readonly lines: string[]) {}

  public parseDocument(): YamlMap {
    this.skipBlank();
    return this.parseMap(0);
  }

  private peek(): string | undefined {
    this.skipBlank();
    return this.lines[this.index];
  }

  private skipBlank(): void {
    while (this.index < this.lines.length && (this.lines[this.index] ?? "").trim() === "") {
      this.index += 1;
    }
  }

  private parseMap(indent: number): YamlMap {
    const map: Record<string, YamlValue> = {};
    for (let line = this.peek(); line !== undefined; line = this.peek()) {
      const lineIndent = indentOf(line);
      if (lineIndent < indent || isSequenceItem(line, lineIndent)) {
        break;
      }
      this.index += 1;
      const entry = MAP_KEY.exec(line.slice(lineIndent)) ?? undefined;
      if (entry === undefined) {
        continue;
      }
      map[(entry[1] ?? "").trim()] = this.parseValue(entry[2] ?? "", lineIndent);
    }
    return map;
  }

  private parseSequence(indent: number): YamlValue[] {
    const items: YamlValue[] = [];
    for (let line = this.peek(); line !== undefined; line = this.peek()) {
      if (indentOf(line) !== indent || !isSequenceItem(line, indent)) {
        break;
      }
      const rest = line.slice(indent + 1).trimStart();
      if (MAP_KEY.test(rest)) {
        this.lines[this.index] = " ".repeat(indent + 2) + rest;
        items.push(this.parseMap(indent + 2));
      } else {
        this.index += 1;
        items.push(this.parseValue(rest, indent));
      }
    }
    return items;
  }

  /** The value after a key or a `- ` at `indent`: a nested block when `rest` is empty. */
  private parseValue(rest: string, indent: number): YamlValue {
    const text = rest.trim();
    if (text === "") {
      const next = this.peek();
      if (next === undefined) {
        return "";
      }
      const nextIndent = indentOf(next);
      if (nextIndent > indent) {
        return isSequenceItem(next, nextIndent)
          ? this.parseSequence(nextIndent)
          : this.parseMap(nextIndent);
      }
      return nextIndent === indent && isSequenceItem(next, indent)
        ? this.parseSequence(indent)
        : "";
    }
    const whole = this.withContinuation(text, indent);
    if (whole.startsWith("{") || whole.startsWith("[")) {
      return new FlowParser(whole).parse();
    }
    return unquoted(whole);
  }

  /** `text` joined with the lines deeper than `indent` that carry it on. */
  private withContinuation(text: string, indent: number): string {
    let whole = text;
    for (let line = this.peek(); line !== undefined; line = this.peek()) {
      if (indentOf(line) <= indent) {
        break;
      }
      whole += " " + line.trim();
      this.index += 1;
    }
    return whole;
  }
}

/** Flow-style YAML: `{key: value, ...}` and `[value, ...]`, nested. */
class FlowParser {
  private position = 0;

  constructor(private readonly text: string) {}

  public parse(): YamlValue {
    this.skipSpace();
    const character = this.text[this.position];
    if (character === "{") {
      return this.parseMap();
    }
    if (character === "[") {
      return this.parseList();
    }
    return this.parseScalar(",}]");
  }

  private parseMap(): YamlMap {
    const map: Record<string, YamlValue> = {};
    this.position += 1;
    for (this.skipSpace(); this.position < this.text.length; this.skipSpace()) {
      if (this.text[this.position] === "}") {
        this.position += 1;
        break;
      }
      const key = this.parseScalar(":,}");
      if (this.text[this.position] === ":") {
        this.position += 1;
        this.skipSpace();
        map[key] = this.parse();
      } else {
        map[key] = "";
      }
      this.skipSpace();
      if (this.text[this.position] === ",") {
        this.position += 1;
      }
    }
    return map;
  }

  private parseList(): YamlValue[] {
    const items: YamlValue[] = [];
    this.position += 1;
    for (this.skipSpace(); this.position < this.text.length; this.skipSpace()) {
      if (this.text[this.position] === "]") {
        this.position += 1;
        break;
      }
      items.push(this.parse());
      this.skipSpace();
      if (this.text[this.position] === ",") {
        this.position += 1;
      }
    }
    return items;
  }

  /** A quoted scalar, or a plain one ending before any of `stops`. */
  private parseScalar(stops: string): string {
    const quote = this.text[this.position];
    if (quote === "'" || quote === '"') {
      const end = closingQuote(this.text, this.position);
      const scalar = unquoted(this.text.slice(this.position, end + 1));
      this.position = end + 1;
      return scalar;
    }
    const start = this.position;
    while (this.position < this.text.length && !stops.includes(this.text[this.position] ?? "")) {
      this.position += 1;
    }
    return this.text.slice(start, this.position).trim();
  }

  private skipSpace(): void {
    while (this.position < this.text.length && /\s/.test(this.text[this.position] ?? "")) {
      this.position += 1;
    }
  }
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function isSequenceItem(line: string, indent: number): boolean {
  return line[indent] === "-" && (line.length === indent + 1 || line[indent + 1] === " ");
}

/** The index of the quote closing the one at `start` (`''` inside single quotes is a quote). */
function closingQuote(text: string, start: number): number {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index += 1) {
    const character = text[index];
    if (quote === '"' && character === "\\") {
      index += 1;
    } else if (character === quote) {
      if (quote === "'" && text[index + 1] === "'") {
        index += 1;
      } else {
        return index;
      }
    }
  }
  return text.length - 1;
}

/** A plain or quoted scalar's text, quotes and escapes undone. */
function unquoted(text: string): string {
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    return text
      .slice(1, -1)
      .replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, escape: string) =>
        escape.length > 1
          ? String.fromCharCode(Number.parseInt(escape.slice(1), 16))
          : (ESCAPES[escape] ?? escape),
      );
  }
  return text;
}

const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", "0": "\0" };

/**
 * The JSON Cocos Creator saves scenes, prefabs and materials in: an array of objects, each naming
 * its class in `__type__`, that refer to one another by index as `{"__id__": n}` and to other
 * assets by UUID as `{"__uuid__": "..."}`. A material is one such object on its own.
 */

import { isRecord } from "../../util/guards";

export type JsonObject = Readonly<Record<string, unknown>>;

/** The objects of one saved file, read through their references. */
export class CocosObjects {
  private constructor(private readonly objects: readonly unknown[]) {}

  /** The objects of the file `text`, `undefined` for text that is not such a file. */
  public static parse(text: string): CocosObjects | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (Array.isArray(parsed)) {
      return new CocosObjects(parsed);
    }
    return isRecord(parsed) ? new CocosObjects([parsed]) : undefined;
  }

  public at(index: number): JsonObject | undefined {
    const value = this.objects[index];
    return isRecord(value) ? value : undefined;
  }

  /** `value` as an object: the one it refers to when it is `{"__id__": n}`. */
  public object(value: unknown): JsonObject | undefined {
    if (!isRecord(value)) {
      return undefined;
    }
    const id = value["__id__"];
    return typeof id === "number" ? this.at(id) : value;
  }

  /** The objects of the list `value`, each read through its reference. */
  public objectList(value: unknown): JsonObject[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return (value as readonly unknown[])
      .map((item) => this.object(item))
      .filter((item) => item !== undefined);
  }
}

/** A number, or a number written as text, as some files write a material's technique. */
export function numberOf(value: unknown): number | undefined {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    return Number.isNaN(number) ? undefined : number;
  }
  return undefined;
}

export function booleanOf(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The UUID of a `{"__uuid__": "..."}` reference to another asset, `undefined` for none. */
export function uuidOf(value: unknown): string | undefined {
  return isRecord(value) ? textOf(value["__uuid__"]) : undefined;
}

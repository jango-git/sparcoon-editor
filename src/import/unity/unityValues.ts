/**
 * The values of Unity YAML fields: scalars are text, read here as numbers, colors and vectors.
 */

import type { Color, Vector3 } from "../particleModel";
import { isYamlMap, type YamlMap, type YamlValue } from "./unityYaml";

const EMPTY_MAP: YamlMap = {};

export function mapOf(value: YamlValue | undefined): YamlMap {
  return isYamlMap(value) ? value : EMPTY_MAP;
}

export function listOf(value: YamlValue | undefined): readonly YamlValue[] {
  return Array.isArray(value) ? (value as readonly YamlValue[]) : [];
}

export function textOf(value: YamlValue | undefined): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function numberOf(value: YamlValue | undefined): number | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  const number = Number(value);
  return Number.isNaN(number) ? undefined : number;
}

/** A `{r, g, b, a}` color, white where a channel is missing. */
export function colorOf(value: YamlValue | undefined): Color {
  const color = mapOf(value);
  return [
    numberOf(color["r"]) ?? 1,
    numberOf(color["g"]) ?? 1,
    numberOf(color["b"]) ?? 1,
    numberOf(color["a"]) ?? 1,
  ];
}

/** A `{x, y, z}` vector, `fallback`'s component where one is missing. */
export function vectorOf(value: YamlValue | undefined, fallback: Vector3): Vector3 {
  const vector = mapOf(value);
  return [
    numberOf(vector["x"]) ?? fallback[0],
    numberOf(vector["y"]) ?? fallback[1],
    numberOf(vector["z"]) ?? fallback[2],
  ];
}

/** A reference to an object of another file, as `{fileID, guid, type}`. */
export interface UnityReference {
  readonly fileId: string;
  readonly guid: string;
}

/** A `{fileID, guid, type}` reference, `undefined` for none (`0`), the GUID empty for its own file. */
export function referenceOf(value: YamlValue | undefined): UnityReference | undefined {
  const fileId = fileIdOf(value);
  return fileId === undefined ? undefined : { fileId, guid: textOf(mapOf(value)["guid"]) ?? "" };
}

/** The file ID of a `{fileID, guid, type}` reference, `undefined` for none (`0`). */
export function fileIdOf(value: YamlValue | undefined): string | undefined {
  const fileId = textOf(mapOf(value)["fileID"]);
  return fileId === undefined || fileId === "0" ? undefined : fileId;
}

/** The GUID of a `{fileID, guid, type}` reference to another file, `undefined` for none. */
export function guidOf(value: YamlValue | undefined): string | undefined {
  return fileIdOf(value) === undefined ? undefined : textOf(mapOf(value)["guid"]);
}

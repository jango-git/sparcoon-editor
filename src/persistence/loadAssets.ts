/** Reads the content library of a stored document, dropping every entry that is not valid. */

import {
  type BakedBone,
  type BakedClip,
  type BakedMeshSkin,
  type BakedTrack,
  type BakedVertexAttribute,
  BUILT_IN_SCENE_NAMES,
  type EnvironmentAsset,
  MATRIX_FLOATS,
  type MeshAsset,
  type PaletteSwatch,
  type SceneAsset,
  type TextureAsset,
  VERTEX_ATTRIBUTE_SIZES,
  type VolumeAsset,
  withTextureContent,
} from "../model/assets";
import { arrayBufferBytes } from "../util/bytes";
import { asFiniteNumber, asVec3, isFiniteNumber, isRecord } from "../util/guards";

export function normalizeAssets(raw: unknown): readonly TextureAsset[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const assets: TextureAsset[] = [];
  for (const value of raw) {
    if (
      isRecord(value) &&
      typeof value["name"] === "string" &&
      typeof value["dataUrl"] === "string" &&
      typeof value["width"] === "number" &&
      typeof value["height"] === "number"
    ) {
      const asset: TextureAsset = {
        name: value["name"],
        label: labelOf(value, value["name"]),
        dataUrl: value["dataUrl"],
        width: value["width"],
        height: value["height"],
      };
      assets.push(withTextureContent(asset, value["content"] === "data" ? "data" : "color"));
    }
  }
  return assets;
}

/** The label of a stored asset, its name when it has none. */
function labelOf(value: Record<string, unknown>, name: string): string {
  return typeof value["label"] === "string" ? value["label"] : name;
}

/** Keeps only well-formed persisted volume-asset library entries (a positive integer size, a box
 *  and a distance encoding). The payload may be empty, filled back in from the blob store. */
export function normalizeVolumeAssets(raw: unknown): readonly VolumeAsset[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const assets: VolumeAsset[] = [];
  for (const value of raw) {
    if (!isRecord(value) || typeof value["name"] !== "string") {
      continue;
    }
    const size = asVec3(value["size"]);
    const boxMin = asVec3(value["boxMin"]);
    const boxMax = asVec3(value["boxMax"]);
    const { scale, bias, dataUrl } = value;
    if (
      size === undefined ||
      !size.every((count) => Number.isInteger(count) && count > 0) ||
      boxMin === undefined ||
      boxMax === undefined ||
      !isFiniteNumber(scale) ||
      !isFiniteNumber(bias) ||
      typeof dataUrl !== "string"
    ) {
      continue;
    }
    assets.push({
      name: value["name"],
      label: labelOf(value, value["name"]),
      dataUrl,
      size,
      boxMin,
      boxMax,
      scale,
      bias,
    });
  }
  return assets;
}

/** Keeps the well-formed file assets (HDRIs, scenes): a name, decoded `bytes` and a byte size. The
 *  bytes may be empty, filled back in from the blob store. */
export function normalizeFileAssets(raw: unknown): readonly (EnvironmentAsset & SceneAsset)[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const assets: (EnvironmentAsset & SceneAsset)[] = [];
  for (const value of raw) {
    const bytes = isRecord(value) ? arrayBufferBytes(value["bytes"]) : undefined;
    if (
      isRecord(value) &&
      typeof value["name"] === "string" &&
      bytes !== undefined &&
      typeof value["byteSize"] === "number"
    ) {
      assets.push({
        name: value["name"],
        label: labelOf(value, value["name"]),
        bytes,
        byteSize: value["byteSize"],
      });
    }
  }
  return assets;
}

/** Scenes whose name a built-in scene does not take. */
export function normalizeScenes(raw: unknown): readonly SceneAsset[] {
  return normalizeFileAssets(raw).filter((asset) => !BUILT_IN_SCENE_NAMES.includes(asset.name));
}

/** The floats in `bytes`, a non-finite one read as 0; `undefined` when `bytes` is not whole floats. */
function floatsOf(bytes: unknown): Float32Array<ArrayBuffer> | undefined {
  if (!(bytes instanceof Uint8Array) || bytes.length % 4 !== 0) {
    return undefined;
  }
  const floats = new Float32Array(bytes.slice().buffer);
  return floats.map((value) => (Number.isFinite(value) ? value : 0));
}

function indicesOf(bytes: unknown): Uint32Array<ArrayBuffer> | undefined {
  return bytes instanceof Uint8Array && bytes.length % 4 === 0
    ? new Uint32Array(bytes.slice().buffer)
    : undefined;
}

function normalizeBakedGeometry(raw: unknown): MeshAsset["geometry"] | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const position = floatsOf(raw["position"]);
  const normal = floatsOf(raw["normal"]);
  const uv = floatsOf(raw["uv"]);
  const index = indicesOf(raw["index"]);
  if (
    position === undefined ||
    normal === undefined ||
    (uv === undefined && "uv" in raw) ||
    index === undefined
  ) {
    return undefined;
  }
  const attributes = normalizeVertexAttributes(raw["attributes"], position.length / 3);
  const skin = normalizeBakedSkin(raw["skin"], position.length / 3);
  const matrix = raw["matrix"];
  return {
    position,
    normal,
    ...(uv === undefined ? {} : { uv }),
    index,
    ...(attributes.length === 0 ? {} : { attributes }),
    ...(isMatrix(matrix) ? { matrix } : {}),
    ...(skin === undefined ? {} : { skin }),
  };
}

/** The well-formed vertex attributes of a mesh of `vertices` vertices. */
function normalizeVertexAttributes(
  raw: unknown,
  vertices: number,
): readonly BakedVertexAttribute[] {
  return (Array.isArray(raw) ? raw : []).flatMap((entry: unknown): BakedVertexAttribute[] => {
    if (!isRecord(entry) || typeof entry["name"] !== "string") {
      return [];
    }
    const itemSize = VERTEX_ATTRIBUTE_SIZES.find((size) => size === entry["itemSize"]);
    const values = floatsOf(entry["values"]);
    return itemSize === undefined || values?.length !== vertices * itemSize
      ? []
      : [{ name: entry["name"], itemSize, values }];
  });
}

function isMatrix(raw: unknown): raw is readonly number[] {
  return Array.isArray(raw) && raw.length === MATRIX_FLOATS && raw.every(isFiniteNumber);
}

const IDENTITY_MATRIX: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** `raw` if it is a matrix, else the identity. */
function matrixOr(raw: unknown): readonly number[] {
  return isMatrix(raw) ? raw : IDENTITY_MATRIX;
}

/** A well-formed skin of a mesh of `vertices` vertices, else `undefined`: the mesh then loads
 *  unskinned. */
function normalizeBakedSkin(raw: unknown, vertices: number): BakedMeshSkin | undefined {
  if (!isRecord(raw) || !Array.isArray(raw["bones"]) || !Array.isArray(raw["clips"])) {
    return undefined;
  }
  const skinIndex = floatsOf(raw["skinIndex"]);
  const skinWeight = floatsOf(raw["skinWeight"]);
  const boneInverses = floatsOf(raw["boneInverses"]);
  const bones = raw["bones"].map(normalizeBakedBone);
  const count = bones.length;
  if (
    skinIndex?.length !== vertices * 4 ||
    skinWeight?.length !== vertices * 4 ||
    boneInverses?.length !== count * MATRIX_FLOATS ||
    count === 0 ||
    bones.some((bone) => bone === undefined || bone.parent >= count)
  ) {
    return undefined;
  }
  return {
    skinIndex,
    skinWeight,
    bindMatrix: matrixOr(raw["bindMatrix"]),
    bones: bones as BakedBone[],
    boneInverses,
    clips: raw["clips"].flatMap((clip) => normalizeBakedClip(clip) ?? []),
  };
}

function normalizeBakedBone(raw: unknown): BakedBone | undefined {
  if (
    !isRecord(raw) ||
    typeof raw["name"] !== "string" ||
    !Number.isInteger(raw["parent"]) ||
    (raw["parent"] as number) < -1 ||
    !isMatrix(raw["matrix"])
  ) {
    return undefined;
  }
  const parentMatrix = raw["parentMatrix"];
  return {
    name: raw["name"],
    parent: raw["parent"] as number,
    matrix: raw["matrix"],
    ...(isMatrix(parentMatrix) ? { parentMatrix } : {}),
  };
}

function normalizeBakedClip(raw: unknown): BakedClip | undefined {
  if (
    !isRecord(raw) ||
    typeof raw["name"] !== "string" ||
    !isFiniteNumber(raw["duration"]) ||
    !Array.isArray(raw["tracks"])
  ) {
    return undefined;
  }
  const tracks = raw["tracks"].flatMap((track: unknown): BakedTrack[] => {
    if (!isRecord(track) || typeof track["name"] !== "string") {
      return [];
    }
    const times = floatsOf(track["times"]);
    const values = floatsOf(track["values"]);
    const interpolation = track["interpolation"] === "discrete" ? "discrete" : "linear";
    return times === undefined || values === undefined || times.length === 0
      ? []
      : [{ name: track["name"], interpolation, times, values }];
  });
  return { name: raw["name"], duration: raw["duration"], tracks };
}

/** Keeps well-formed mesh assets. An entry whose geometry did not survive is dropped, since the
 *  geometry is the source of truth. */
export function normalizeMeshAssets(raw: unknown): readonly MeshAsset[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const assets: MeshAsset[] = [];
  for (const value of raw) {
    if (!isRecord(value) || typeof value["name"] !== "string") {
      continue;
    }
    const geometry = normalizeBakedGeometry(value["geometry"]);
    if (geometry === undefined) {
      continue;
    }
    assets.push({
      name: value["name"],
      label: labelOf(value, value["name"]),
      geometry,
      byteSize: typeof value["byteSize"] === "number" ? value["byteSize"] : 0,
      ...(value["shownInScene"] === true ? { shownInScene: true } : {}),
      ...(typeof value["clip"] === "string" ? { clip: value["clip"] } : {}),
    });
  }
  return assets;
}

/** A finite linear-RGBA tuple from `raw`, defaulting a missing/non-finite channel to opaque black -
 *  a corrupt swatch degrades instead of poisoning the whole palette with `NaN`. */
function normalizePaletteColor(raw: unknown): PaletteSwatch["color"] {
  const channel = (value: unknown): number => asFiniteNumber(value, 0);
  const [r, g, b, a] = Array.isArray(raw) ? raw : [];
  return [
    channel(r),
    channel(g),
    channel(b),
    Array.isArray(raw) && raw.length > 3 ? channel(a) : 1,
  ];
}

/** Keeps only well-formed persisted palette swatches (name + label + a readable color). */
export function normalizePalette(raw: unknown): readonly PaletteSwatch[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const swatches: PaletteSwatch[] = [];
  for (const value of raw) {
    if (!isRecord(value) || typeof value["name"] !== "string") {
      continue;
    }
    const label = value["label"];
    swatches.push({
      name: value["name"],
      label: typeof label === "string" && label.trim() !== "" ? label : value["name"],
      color: normalizePaletteColor(value["color"]),
    });
  }
  return swatches;
}

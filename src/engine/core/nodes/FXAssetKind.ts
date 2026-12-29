import { FX_OBJECT_ENTRIES, type FXKernelSurface, fxSurfaceInputNames } from "sparcoon";
import type { FXAppAssets } from "sparcoon/editor";

import type { FXCompilerErrorCode } from "../compiler/FXCompilerError";
import { FX_SURFACE_READERS } from "../ir/FXSurfaceReaders";
import { FX_VALUE_TYPES, type FXValueType } from "../socket/FXValueType";
import type { FXCustomParamMeta } from "./FXSocketSpec";
import type { FXVertexAttribute } from "./vertexAttributes";

/**
 * A kind of content-library asset a behavior node samples, which the app supplies by its name - a
 * mesh read as a shape (its surface tables, in its own space), a mesh of the scene (its surface
 * tables and its world matrix), a skinned mesh of the scene (its surface tables and its skeleton's
 * pose) or a volume (an R8 3D texture).
 */
export type FXAssetKind = "mesh" | "sceneMesh" | "skinnedMesh" | "volume";

/**
 * An input a kernel reads an asset's resource through beside its table: a uniform of the GPU
 * program, a binding of the JS phase. A phase has it when its code calls one of `readBy` on the
 * table.
 */
export interface FXAssetInput {
  readonly name: string;
  readonly glslTypeName: string;
  readonly length?: number;
  readonly readBy: readonly string[];
}

/** How each kind of asset is picked, read by a kernel, checked, and supplied by the app. */
export interface FXAssetKindSpec {
  /** The custom-param kind of a node param picking one. */
  readonly paramKind: FXCustomParamMeta["kind"];
  /** What a kernel's artifact says of every mesh surface of this kind: its pose, none for a shape.
   *  Absent for a kind that is no mesh. */
  readonly surface?: Pick<FXKernelSurface, "pose">;
  /** What its table is read through, and the name hint of its JS binding. */
  readonly sampler: FXValueType;
  readonly hint: string;
  /** The inputs beside the table, named after the table's (a surface's vertices and pose). */
  readonly inputs: (table: string) => readonly FXAssetInput[];
  /** The error of a node picking one the library does not hold, and the noun its message uses. */
  readonly missing: { readonly code: FXCompilerErrorCode; readonly noun: string };
  /** The field of sparcoon's app assets (`fromArtifacts` options) the app passes it in, which of
   *  the assets there are of this kind, and the type the exported effect asks for it as. */
  readonly appField: FXAppAssetField;
  readonly appAccepts: (asset: FXAppAssets[FXAppAssetField][string]) => boolean;
  readonly appType: string;
}

/** A field of sparcoon's app assets, holding the assets of one kind by name. */
export type FXAppAssetField = keyof FXAppAssets;

const NO_INPUTS = (): readonly FXAssetInput[] => [];
const EVERY_ASSET = (): boolean => true;

/** Whether an app asset is a skinned mesh, duck-typed as the runtime tells one. */
function isSkinnedMesh(asset: unknown): boolean {
  return (asset as { isSkinnedMesh?: boolean }).isSkinnedMesh === true;
}

/** The vertices of a mesh, by the attributes the kernel reads. */
function verticesOf(table: string): FXAssetInput {
  return {
    name: fxSurfaceInputNames(table).vertices,
    glslTypeName: "sampler2D",
    readBy: [FX_SURFACE_READERS.vertex],
  };
}

/** The entries of an object's pose, which every point and its velocity read. */
function objectEntriesOf(table: string): FXAssetInput {
  return {
    name: fxSurfaceInputNames(table).entries,
    glslTypeName: "vec4",
    length: FX_OBJECT_ENTRIES,
    readBy: [FX_SURFACE_READERS.entry, FX_SURFACE_READERS.previousEntry],
  };
}

export const FX_ASSET_KINDS: Readonly<Record<FXAssetKind, FXAssetKindSpec>> = {
  mesh: {
    paramKind: "mesh-asset",
    surface: {},
    sampler: FX_VALUE_TYPES.sampler2D,
    hint: "surface",
    inputs: (table) => [verticesOf(table)],
    missing: { code: "missing-mesh-asset", noun: "mesh" },
    appField: "geometries",
    appAccepts: EVERY_ASSET,
    appType: "BufferGeometry",
  },
  sceneMesh: {
    paramKind: "scene-mesh-asset",
    surface: { pose: "object" },
    sampler: FX_VALUE_TYPES.sampler2D,
    hint: "object",
    inputs: (table) => [verticesOf(table), objectEntriesOf(table)],
    missing: { code: "missing-scene-mesh-asset", noun: "static mesh" },
    appField: "meshes",
    appAccepts: (asset) => !isSkinnedMesh(asset),
    appType: "Mesh",
  },
  skinnedMesh: {
    paramKind: "skinned-mesh-asset",
    surface: { pose: "skinned" },
    sampler: FX_VALUE_TYPES.sampler2D,
    hint: "skinned",
    inputs: (table) => {
      const names = fxSurfaceInputNames(table);
      return [
        verticesOf(table),
        objectEntriesOf(table),
        { name: names.bones, glslTypeName: "sampler2D", readBy: [FX_SURFACE_READERS.bone] },
        {
          name: names.previousBones,
          glslTypeName: "sampler2D",
          readBy: [FX_SURFACE_READERS.previousBone],
        },
      ];
    },
    missing: { code: "missing-skinned-mesh-asset", noun: "skinned mesh" },
    appField: "meshes",
    appAccepts: isSkinnedMesh,
    appType: "SkinnedMesh",
  },
  volume: {
    paramKind: "volume-asset",
    sampler: FX_VALUE_TYPES.sampler3D,
    hint: "volume",
    inputs: NO_INPUTS,
    missing: { code: "missing-volume-asset", noun: "volume" },
    appField: "volumes",
    appAccepts: EVERY_ASSET,
    appType: "Data3DTexture",
  },
};

export const FX_ASSET_KIND_LIST = Object.keys(FX_ASSET_KINDS) as readonly FXAssetKind[];

/** `value` of each kind of asset. */
export function mapAssetKinds<T>(value: (kind: FXAssetKind) => T): Record<FXAssetKind, T> {
  return Object.fromEntries(FX_ASSET_KIND_LIST.map((kind) => [kind, value(kind)])) as Record<
    FXAssetKind,
    T
  >;
}

/** One asset a node samples. */
export interface FXAssetRead {
  readonly kind: FXAssetKind;
  readonly name: string;
  /** The vertex attributes the node declares of a mesh, beyond its position and normal. */
  readonly attributes: readonly FXVertexAttribute[];
}

/** A node param picking an asset. */
export interface FXAssetParam {
  readonly key: string;
  readonly kind: FXAssetKind;
}

/** The params of a node of `metadata` that pick an asset, in declaration order. */
export function assetParamsOf(
  metadata: { readonly customParams?: readonly FXCustomParamMeta[] } | undefined,
): FXAssetParam[] {
  return (metadata?.customParams ?? []).flatMap((parameter) => {
    const kind = FX_ASSET_KIND_LIST.find(
      (assetKind) => FX_ASSET_KINDS[assetKind].paramKind === parameter.kind,
    );
    return kind === undefined ? [] : [{ key: parameter.key, kind }];
  });
}

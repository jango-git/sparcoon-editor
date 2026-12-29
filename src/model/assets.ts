/** The files of the content library, as the project keeps them. */

import {
  type FXVertexAttribute,
  isVertexAttributeName,
} from "../engine/core/nodes/vertexAttributes";
import { NUMERIC_TYPE_BY_COMPONENTS } from "../engine/core/socket/FXValueType";

/**
 * What a texture's texels hold: `"color"` is sRGB-encoded color, read as linear, `"data"` is
 * values read as they are (normals, masks, noise).
 */
export type TextureContent = "color" | "data";

/**
 * A raster image. `name` is a unique param identifier (`^[a-z][A-Za-z0-9]*`) that a Texture node
 * references and that gives the uniform `u_param_<name>`. `label` is the original file name and
 * `dataUrl` the base64 image. `content` is present only as `"data"`, read through
 * {@link textureContentOf}.
 */
export interface TextureAsset {
  readonly name: string;
  readonly label: string;
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
  readonly content?: "data";
}

export function textureContentOf(asset: TextureAsset): TextureContent {
  return asset.content ?? "color";
}

/** `asset` holding `content`, the field left out for color. */
export function withTextureContent(
  { content: _content, ...rest }: TextureAsset,
  content: TextureContent,
): TextureAsset {
  return content === "data" ? { ...rest, content } : rest;
}

/**
 * An HDRI environment, usable as viewport background and light. `name` is a unique key. `label` is
 * the file name, `bytes` the uploaded `.hdr` file, `byteSize` its size.
 */
export interface EnvironmentAsset {
  readonly name: string;
  readonly label: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly byteSize: number;
}

/**
 * A preview scene uploaded as a GLB, drawn around the effect in place of the studio ground. Scene
 * depth and the sun's shadows include it as they include the ground, and it never reaches the
 * exported effect. `name` is a unique key, `label` the file name, `bytes` the uploaded file,
 * `byteSize` its size.
 */
export interface SceneAsset {
  readonly name: string;
  readonly label: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly byteSize: number;
}

/** The scene every project has: the studio ground. */
export const STUDIO_SCENE_NAME = "studio";

export const BUILT_IN_SCENE_NAMES: readonly string[] = [STUDIO_SCENE_NAME];

/** Whether `name` is a built-in scene's or one of `scenes`. */
export function isSceneName(name: string, scenes: readonly SceneAsset[]): boolean {
  return BUILT_IN_SCENE_NAMES.includes(name) || scenes.some((asset) => asset.name === name);
}

/**
 * A saved color swatch. `name` is a unique key from `nextIdentifier("swatch")`, `label` is its hex
 * at save time, `color` is linear RGBA with channels 0..1.
 */
export interface PaletteSwatch {
  readonly name: string;
  readonly label: string;
  readonly color: readonly [number, number, number, number];
}

/**
 * Baked geometry: flat `position` and `normal` (vec3) arrays, a `uv` (vec2) one of a mesh with
 * UVs, a triangle `index` array, the vertex attributes beyond those (`attributes`, omitted when
 * there are none), the mesh's world matrix in its file's scene (`matrix`, {@link MATRIX_FLOATS}
 * floats, the identity when omitted), and the skin of a skinned mesh. No morph targets. The
 * uploaded GLB's bytes are not kept, so this data is the source.
 */
export interface BakedMeshGeometry {
  readonly position: Float32Array<ArrayBuffer>;
  readonly normal: Float32Array<ArrayBuffer>;
  readonly uv?: Float32Array<ArrayBuffer>;
  readonly index: Uint32Array<ArrayBuffer>;
  readonly attributes?: readonly BakedVertexAttribute[];
  readonly matrix?: readonly number[];
  readonly skin?: BakedMeshSkin;
}

/** One vertex attribute as three names it (`color`, `uv1`, `tangent`, `_mask`): `itemSize`
 *  components of `values` a vertex. */
export interface BakedVertexAttribute {
  readonly name: string;
  readonly itemSize: VertexAttributeSize;
  readonly values: Float32Array<ArrayBuffer>;
}

export const VERTEX_ATTRIBUTE_SIZES = [1, 2, 3, 4] as const;

/** How many components an attribute has a vertex. */
export type VertexAttributeSize = (typeof VERTEX_ATTRIBUTE_SIZES)[number];

/** Every attribute of `geometry`'s vertices, by name, as the preview's own geometry has them. */
export function vertexAttributeSizes({
  uv,
  attributes = [],
  skin,
}: BakedMeshGeometry): ReadonlyMap<string, VertexAttributeSize> {
  return new Map<string, VertexAttributeSize>([
    ["position", 3],
    ["normal", 3],
    ...(uv === undefined ? [] : [["uv", 2] as const]),
    ...(skin === undefined
      ? []
      : ([
          ["skinIndex", 4],
          ["skinWeight", 4],
        ] as const)),
    ...attributes.map(({ name, itemSize }) => [name, itemSize] as const),
  ]);
}

/** The attributes of `geometry` a mesh point node may add to its outputs, as it declares them: all
 *  but the position, the normal and the skin, of those whose names an output can have. */
export function offeredVertexAttributes({
  uv,
  attributes = [],
}: BakedMeshGeometry): FXVertexAttribute[] {
  return [
    ...(uv === undefined ? [] : [{ name: "uv", type: "vec2" as const }]),
    ...attributes
      .filter(({ name }) => isVertexAttributeName(name, []))
      .map(({ name, itemSize }) => ({ name, type: NUMERIC_TYPE_BY_COMPONENTS[itemSize] })),
  ];
}

/**
 * A skinned mesh's skin: `skinIndex` and `skinWeight` (vec4 per vertex), the mesh's bind matrix,
 * the skeleton's bones, each bone's inverse bind matrix (`boneInverses`, {@link MATRIX_FLOATS}
 * floats per bone), and the animation clips of the bones.
 */
export interface BakedMeshSkin {
  readonly skinIndex: Float32Array<ArrayBuffer>;
  readonly skinWeight: Float32Array<ArrayBuffer>;
  readonly bindMatrix: readonly number[];
  readonly bones: readonly BakedBone[];
  readonly boneInverses: Float32Array<ArrayBuffer>;
  readonly clips: readonly BakedClip[];
}

/** Floats of a 4x4 matrix, column-major, as the skin stores one. */
export const MATRIX_FLOATS = 16;

/**
 * One bone: its name (what clips animate it by), its parent's index in `bones` (-1 for a root),
 * and its local matrix. A root's `parentMatrix` places its parent frame in the file's scene.
 */
export interface BakedBone {
  readonly name: string;
  readonly parent: number;
  readonly matrix: readonly number[];
  readonly parentMatrix?: readonly number[];
}

/** One animation clip of a skeleton's bones: its name, length in seconds and tracks. */
export interface BakedClip {
  readonly name: string;
  readonly duration: number;
  readonly tracks: readonly BakedTrack[];
}

/**
 * One keyframe track, as three's `KeyframeTrack`: `name` is `<bone>.<property>`, the property one
 * of those `meshGeometryBaking.ts` bakes (`position`, `quaternion`, `scale`), and the keys held
 * (`discrete`) or blended (`linear`) between.
 */
export interface BakedTrack {
  readonly name: string;
  readonly interpolation: "discrete" | "linear";
  readonly times: Float32Array<ArrayBuffer>;
  readonly values: Float32Array<ArrayBuffer>;
}

/**
 * A mesh asset baked from an uploaded GLB. A multi-mesh GLB gives one entry per mesh. `name` is the
 * key a `{ kind: "custom", meshAssetName }` geometry source references, `label` the original file
 * or mesh name, `byteSize` the upload size, shown in the content sheet only. A download regenerates
 * a GLB from `geometry`, not the original bytes.
 */
export interface MeshAsset {
  readonly name: string;
  readonly label: string;
  readonly geometry: BakedMeshGeometry;
  readonly byteSize: number;
  /** Drawn in the preview scene, where its file places it. Omitted when not. */
  readonly shownInScene?: true;
  /** The clip of a skinned mesh's skin the preview plays, by name; the first one when omitted. */
  readonly clip?: string;
}

/** The clip of `asset`'s skin the preview plays: the one it names, else the first, `undefined`
 *  without a skin or clips. */
export function previewClipOf(asset: MeshAsset): BakedClip | undefined {
  const clips = asset.geometry.skin?.clips ?? [];
  return clips.find((clip) => clip.name === asset.clip) ?? clips[0];
}

/**
 * One volume asset in the content library - an R8 3D texture baked from a mesh asset by the SDF
 * baker, a stand-in for the 3D texture the app supplies by `name`. `dataUrl` is a PNG atlas of its
 * slices (`domain/volumeAtlas.ts`), also what its download gives. `boxMin`/`boxMax` are the box its
 * texels fill, in the mesh's space, and a texel's byte `b` holds the distance `b / 255 * scale +
 * bias`: what an SDF Sample node picking it starts from.
 */
export interface VolumeAsset {
  readonly name: string;
  readonly label: string;
  readonly dataUrl: string;
  readonly size: readonly [number, number, number];
  readonly boxMin: readonly [number, number, number];
  readonly boxMax: readonly [number, number, number];
  readonly scale: number;
  readonly bias: number;
}

/** What a volume asset says about its texels, under the names of the SDF Sample inputs they set. */
export const VOLUME_DESCRIPTION_KEYS = [
  "boxMin",
  "boxMax",
  "scale",
  "bias",
] as const satisfies readonly (keyof VolumeAsset)[];

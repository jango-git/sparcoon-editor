/**
 * Content-library edits. Texture, mesh and volume edits are structural. Environment, scene and
 * palette edits, and how the preview draws a mesh, are view edits, since no compiled graph reads
 * them.
 */

import {
  type EnvironmentAsset,
  type MeshAsset,
  type PaletteSwatch,
  type SceneAsset,
  STUDIO_SCENE_NAME,
  type TextureAsset,
  type TextureContent,
  textureContentOf,
  type VolumeAsset,
  withTextureContent,
} from "../assets";
import type { SourceState } from "../editorState";
import type { Store } from "../store";
import { nextIdentifier } from "./identifier";

/** Adds a texture asset. A duplicate name is a no-op. */
export function addTextureAsset(store: Store, asset: TextureAsset): void {
  const source = store.getSource();
  if (source.assets.some((existing) => existing.name === asset.name)) {
    return;
  }
  const next: SourceState = { ...source, assets: [...source.assets, asset] };
  store.commit(next, "structural");
}

/** Removes the named asset; a Texture node still referencing it falls back to a transparent texture in the preview, so a delete never has to reach across every graph. */
export function removeTextureAsset(store: Store, name: string): void {
  const source = store.getSource();
  const assets = source.assets.filter((asset) => asset.name !== name);
  if (assets.length === source.assets.length) {
    return;
  }
  store.commit({ ...source, assets }, "structural");
}

/** Sets whether texture asset `name` holds color or data. A repeat of its content is a no-op. */
export function setTextureContent(store: Store, name: string, content: TextureContent): void {
  const source = store.getSource();
  const asset = source.assets.find((existing) => existing.name === name);
  if (asset === undefined || textureContentOf(asset) === content) {
    return;
  }
  const next = withTextureContent(asset, content);
  const assets = source.assets.map((existing) => (existing === asset ? next : existing));
  store.commit({ ...source, assets }, "structural");
}

/** Adds an HDRI environment asset; a duplicate name is a no-op (see {@link addTextureAsset}). */
export function addEnvironmentAsset(store: Store, asset: EnvironmentAsset): void {
  const source = store.getSource();
  if (source.environments.some((existing) => existing.name === asset.name)) {
    return;
  }
  const next: SourceState = { ...source, environments: [...source.environments, asset] };
  store.commit(next, "view");
}

export function removeEnvironmentAsset(store: Store, name: string): void {
  const source = store.getSource();
  const environments = source.environments.filter((asset) => asset.name !== name);
  if (environments.length === source.environments.length) {
    return;
  }
  store.commit({ ...source, environments }, "view");
}

/** Sets which environment (by name) drives the viewport background/light probe, or `undefined`
 *  for manual Sun + Hemisphere lighting. */
export function setActiveEnvironment(store: Store, name: string | undefined): void {
  const source = store.getSource();
  if (source.activeEnvironmentName === name) {
    return;
  }
  store.commit({ ...source, activeEnvironmentName: name }, "view");
}

/** Adds a preview-scene asset; a duplicate name is a no-op (see {@link addTextureAsset}). */
export function addSceneAsset(store: Store, asset: SceneAsset): void {
  const source = store.getSource();
  if (source.scenes.some((existing) => existing.name === asset.name)) {
    return;
  }
  store.commit({ ...source, scenes: [...source.scenes, asset] }, "view");
}

/** Removes the named scene. The studio takes the place of a removed active scene. */
export function removeSceneAsset(store: Store, name: string): void {
  const source = store.getSource();
  const scenes = source.scenes.filter((asset) => asset.name !== name);
  if (scenes.length === source.scenes.length) {
    return;
  }
  const activeSceneName =
    source.activeSceneName === name ? STUDIO_SCENE_NAME : source.activeSceneName;
  store.commit({ ...source, scenes, activeSceneName }, "view");
}

/** Sets the scene drawn around the effect: a built-in scene or an uploaded one, by name. */
export function setActiveScene(store: Store, name: string): void {
  const source = store.getSource();
  if (source.activeSceneName === name) {
    return;
  }
  store.commit({ ...source, activeSceneName: name }, "view");
}

/** Adds a GLB mesh asset; a duplicate name is a no-op (see {@link addTextureAsset}). */
export function addMeshAsset(store: Store, asset: MeshAsset): void {
  const source = store.getSource();
  if (source.meshAssets.some((existing) => existing.name === asset.name)) {
    return;
  }
  const next: SourceState = { ...source, meshAssets: [...source.meshAssets, asset] };
  store.commit(next, "structural");
}

export function removeMeshAsset(store: Store, name: string): void {
  const source = store.getSource();
  const meshAssets = source.meshAssets.filter((asset) => asset.name !== name);
  if (meshAssets.length === source.meshAssets.length) {
    return;
  }
  store.commit({ ...source, meshAssets }, "structural");
}

/** How the preview draws a mesh asset: whether at the scene's centre, and a skinned one's clip. */
export interface MeshAssetPreview {
  readonly shownInScene?: boolean;
  readonly clip?: string;
}

/**
 * Sets how the preview draws mesh asset `name`; a field left out keeps its value. A view edit: an
 * emitter sampling the mesh keeps running on the mesh as it is posed.
 */
export function setMeshAssetPreview(store: Store, name: string, preview: MeshAssetPreview): void {
  const source = store.getSource();
  const asset = source.meshAssets.find((existing) => existing.name === name);
  if (asset === undefined) {
    return;
  }
  const next = withPreview(
    asset,
    preview.shownInScene ?? asset.shownInScene === true,
    preview.clip ?? asset.clip,
  );
  if (next.shownInScene === asset.shownInScene && next.clip === asset.clip) {
    return;
  }
  const meshAssets = source.meshAssets.map((existing) => (existing === asset ? next : existing));
  store.commit({ ...source, meshAssets }, "view");
}

/** `asset` drawn as `shownInScene` and `clip` say, each omitted when unset. */
function withPreview(
  { shownInScene: _shownInScene, clip: _clip, ...rest }: MeshAsset,
  shownInScene: boolean,
  clip: string | undefined,
): MeshAsset {
  return {
    ...rest,
    ...(shownInScene ? { shownInScene: true } : {}),
    ...(clip === undefined ? {} : { clip }),
  };
}

/** Adds a volume asset. A duplicate name is a no-op (see {@link addTextureAsset}). */
export function addVolumeAsset(store: Store, asset: VolumeAsset): void {
  const source = store.getSource();
  if (source.volumeAssets.some((existing) => existing.name === asset.name)) {
    return;
  }
  store.commit({ ...source, volumeAssets: [...source.volumeAssets, asset] }, "structural");
}

export function removeVolumeAsset(store: Store, name: string): void {
  const source = store.getSource();
  const volumeAssets = source.volumeAssets.filter((asset) => asset.name !== name);
  if (volumeAssets.length === source.volumeAssets.length) {
    return;
  }
  store.commit({ ...source, volumeAssets }, "structural");
}

/** Saves a new palette swatch; unlike the other content-library kinds it has no source file to
 *  derive a key from, so its `name` is minted here (like a comment/emitter id), not by the caller. */
export function addPaletteSwatch(store: Store, color: PaletteSwatch["color"], label: string): void {
  const source = store.getSource();
  const swatch: PaletteSwatch = { name: nextIdentifier("swatch"), label, color };
  store.commit({ ...source, palette: [...source.palette, swatch] }, "view");
}

export function removePaletteSwatch(store: Store, name: string): void {
  const source = store.getSource();
  const palette = source.palette.filter((swatch) => swatch.name !== name);
  if (palette.length === source.palette.length) {
    return;
  }
  store.commit({ ...source, palette }, "view");
}

import type { FXAppAssets } from "sparcoon/editor";
import type { BufferGeometry, Mesh } from "three";

import {
  type LibraryAssets,
  NO_VERTEX_ATTRIBUTES,
  type VertexAttributeSizes,
} from "../domain/assetChecks";
import { FX_ASSET_KINDS, type FXAssetKind, mapAssetKinds } from "../engine/core/nodes/FXAssetKind";

/** The assets the preview hands an emitter, as the runtime takes them. */
export type PreviewAssets = Readonly<FXAppAssets>;

export const NO_PREVIEW_ASSETS: PreviewAssets = { geometries: {}, meshes: {}, volumes: {} };

/** The assets of each kind `assets` holds, as the checks of a behavior graph take them. */
export function previewLibrary(assets: PreviewAssets): LibraryAssets {
  return mapAssetKinds((kind) => {
    const { appField, appAccepts } = FX_ASSET_KINDS[kind];
    return new Map(
      Object.entries(assets[appField])
        .filter(([, asset]) => appAccepts(asset))
        .map(([name, asset]) => [name, vertexAttributeSizesOf(kind, asset)]),
    );
  });
}

function vertexAttributeSizesOf(
  kind: FXAssetKind,
  asset: PreviewAssets[keyof PreviewAssets][string],
): VertexAttributeSizes {
  const { surface } = FX_ASSET_KINDS[kind];
  if (surface === undefined) {
    return NO_VERTEX_ATTRIBUTES;
  }
  const { attributes } =
    surface.pose === undefined ? (asset as BufferGeometry) : (asset as Mesh).geometry;
  return new Map(Object.entries(attributes).map(([name, { itemSize }]) => [name, itemSize]));
}

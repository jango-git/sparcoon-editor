/**
 * Pins what the content library lacks for a behavior node that samples an asset to that node,
 * before anything is built. The runtime requires each asset and vertex attribute too.
 */

import type { FXBehaviorNode } from "../engine/behavior/FXBehaviorNode";
import type { FXCompilerError } from "../engine/core/compiler/FXCompilerError";
import { collectReachableNodeIds } from "../engine/core/compiler/FXGraphTraversal.Internal";
import type { FXGraph } from "../engine/core/FXGraph";
import {
  FX_ASSET_KINDS,
  type FXAssetKind,
  type FXAssetRead,
  mapAssetKinds,
} from "../engine/core/nodes/FXAssetKind";
import type { FXVertexAttribute } from "../engine/core/nodes/vertexAttributes";
import { resolveValueType } from "../engine/core/socket/FXValueType";

/** The components of each vertex attribute of a mesh, by its name. */
export type VertexAttributeSizes = ReadonlyMap<string, number>;

/** What an asset without vertices has of them. */
export const NO_VERTEX_ATTRIBUTES: VertexAttributeSizes = new Map();

/** The content library's assets by kind and name, each with its vertex attributes. */
export type LibraryAssets = Readonly<
  Record<FXAssetKind, ReadonlyMap<string, VertexAttributeSizes>>
>;

/** A library holding nothing. */
export const NO_LIBRARY_ASSETS: LibraryAssets = mapAssetKinds(() => new Map());

/** Every reachable node of `graph` sampling an asset `library` does not hold, or a vertex attribute
 *  its mesh does not. */
export function missingAssetErrors(
  graph: FXGraph<FXBehaviorNode>,
  library: LibraryAssets,
): readonly FXCompilerError[] {
  return [...collectReachableNodeIds(graph)]
    .sort()
    .flatMap((nodeId) =>
      (graph.getNode(nodeId)?.assetReads ?? []).flatMap((read) =>
        assetReadErrors(read, library).map((error) => ({ ...error, nodeId })),
      ),
    );
}

function assetReadErrors(
  { kind, name, attributes }: FXAssetRead,
  library: LibraryAssets,
): readonly FXCompilerError[] {
  const sizes = library[kind].get(name);
  if (sizes === undefined) {
    const { code, noun } = FX_ASSET_KINDS[kind].missing;
    return [
      { code, message: `No ${noun} asset "${name}" in the content library`, params: { name } },
    ];
  }
  return attributes.flatMap((attribute) => vertexAttributeErrors(name, attribute, sizes));
}

function vertexAttributeErrors(
  mesh: string,
  { name, type }: FXVertexAttribute,
  sizes: VertexAttributeSizes,
): readonly FXCompilerError[] {
  const size = sizes.get(name);
  if (size === undefined) {
    return [
      {
        code: "missing-vertex-attribute",
        message: `Mesh "${mesh}" has no vertex attribute "${name}"`,
        params: { mesh, name },
      },
    ];
  }
  return size < resolveValueType(type).components
    ? [
        {
          code: "narrow-vertex-attribute",
          message: `Vertex attribute "${name}" of mesh "${mesh}" has ${String(size)} components, fewer than the ${type} it is read as`,
          params: { mesh, name, size, type },
        },
      ]
    : [];
}

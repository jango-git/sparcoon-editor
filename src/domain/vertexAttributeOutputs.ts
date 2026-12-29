/** The vertex attributes declared on a placed node that samples a mesh, and the outputs they add. */

import type { FXNodeMeta } from "../engine/core/nodes/FXSocketSpec";
import {
  coerceVertexAttributes,
  FX_VERTEX_ATTRIBUTES_PARAM,
  type FXVertexAttribute,
} from "../engine/core/nodes/vertexAttributes";

/** The attributes `parameters` declare on a node of the type `metadata` describes. */
export function declaredVertexAttributes(
  metadata: FXNodeMeta | undefined,
  parameters: Readonly<Record<string, unknown>>,
): readonly FXVertexAttribute[] {
  const takes = metadata?.customParams?.some((parameter) => parameter.kind === "vertex-attributes");
  return metadata === undefined || takes !== true
    ? []
    : coerceVertexAttributes(
        parameters[FX_VERTEX_ATTRIBUTES_PARAM],
        metadata.outputs.map((socket) => socket.key),
      );
}

/** `metadata`, a node type's, with an output for each vertex attribute `parameters` declare. */
export function withVertexAttributeOutputs(
  metadata: FXNodeMeta,
  parameters: Readonly<Record<string, unknown>>,
): FXNodeMeta {
  const declared = declaredVertexAttributes(metadata, parameters);
  return declared.length === 0
    ? metadata
    : {
        ...metadata,
        outputs: [
          ...metadata.outputs,
          ...declared.map(({ name, type }) => ({ key: name, type, label: name })),
        ],
      };
}

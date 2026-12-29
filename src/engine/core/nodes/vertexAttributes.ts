import { FXCompilerErrorException } from "../compiler/FXCompilerError";
import { FX_IDENTIFIER_PATTERN } from "../socket/FXSocket";
import { type FXGLSLTypeName, NUMERIC_VALUE_TYPES } from "../socket/FXValueType";

/** An attribute of a mesh's vertices a node gives at the point it samples: its name in the mesh's
 *  geometry, which is the key of the node's output too, and the type it is read as. */
export interface FXVertexAttribute {
  readonly name: string;
  readonly type: FXGLSLTypeName;
}

/** The param of a node sampling a mesh that lists the {@link FXVertexAttribute}s it gives. */
export const FX_VERTEX_ATTRIBUTES_PARAM = "attributes";

/** Whether a node whose own outputs are `taken` can give an attribute named `name`. */
export function isVertexAttributeName(name: unknown, taken: readonly string[]): name is string {
  return typeof name === "string" && FX_IDENTIFIER_PATTERN.test(name) && !taken.includes(name);
}

/** The attributes `value`, a stored list, declares on a node whose own outputs are `taken`: its
 *  well-formed entries, the first of each name. */
export function coerceVertexAttributes(
  value: unknown,
  taken: readonly string[],
): readonly FXVertexAttribute[] {
  const declared = new Map<string, FXVertexAttribute>();
  for (const entry of Array.isArray(value) ? (value as unknown[]) : []) {
    const { name, type } = Object(entry) as Partial<Record<keyof FXVertexAttribute, unknown>>;
    if (
      isVertexAttributeName(name, taken) &&
      !declared.has(name) &&
      (NUMERIC_VALUE_TYPES as readonly unknown[]).includes(type)
    ) {
      declared.set(name, { name, type: type as FXGLSLTypeName });
    }
  }
  return [...declared.values()];
}

/**
 * The attributes `value` declares on a node of `nodeType`, none for an absent one.
 * @throws When any entry of it is not one {@link coerceVertexAttributes} takes.
 */
export function readVertexAttributes(
  nodeType: string,
  value: unknown,
  taken: readonly string[],
): readonly FXVertexAttribute[] {
  const declared = coerceVertexAttributes(value, taken);
  if (value !== undefined && !(Array.isArray(value) && value.length === declared.length)) {
    const reserved = taken.join(", ");
    throw new FXCompilerErrorException({
      code: "bad-vertex-attributes",
      message:
        `${nodeType}: "${FX_VERTEX_ATTRIBUTES_PARAM}" must list { name, type } entries, each name ` +
        `once, an identifier other than ${reserved}, each type one of ${NUMERIC_VALUE_TYPES.join(", ")}`,
      params: { nodeType, reserved, types: NUMERIC_VALUE_TYPES.join(", ") },
    });
  }
  return declared;
}

import { FXCompilerErrorException } from "../core/compiler/FXCompilerError";
import type { FXExpr } from "../core/ir/FXExpr";
import type { FXExprBuilderApi } from "../core/ir/FXExprBuilder";
import { checkStructuralParam } from "../core/nodes/structuralParams.Internal";
import type { FXAttributeRequest } from "../core/socket/FXAttribute";
import { assertValidAttributeName } from "../core/socket/FXAttribute";
import type { FXSocketDescriptor } from "../core/socket/FXSocket";
import type { FXValueType } from "../core/socket/FXValueType";
import {
  FX_VALUE_TYPES,
  FX_VECTOR_COMPONENTS,
  NUMERIC_VALUE_TYPES,
} from "../core/socket/FXValueType";

/**
 * Name resolution and `name`/`type` checks shared by both `custom-attribute` twins. A core builtin
 * uses `builtin-attribute` instead.
 */

/** The resolved source of a custom-attribute node: always a reserved user attribute. */
export interface FXAttributeSource {
  readonly sourceName: string;
  readonly valueType: FXValueType;
  readonly targetInput: string;
  readonly attributeRequest: FXAttributeRequest;
}

/** Resolves `name`/`type` to a read source, reserving the attribute via `deriveTargetInput(name)`. */
export function resolveAttributeSource(
  name: string,
  type: FXValueType,
  deriveTargetInput: (name: string) => string,
): FXAttributeSource {
  assertValidAttributeName(name, "custom-attribute.name");
  return {
    sourceName: name,
    valueType: type,
    targetInput: deriveTargetInput(name),
    attributeRequest: { name, type },
  };
}

/** The outputs of a split attribute: every component's socket, whatever the attribute's width. The
 *  editor hides the ones past it (domain/nodeFamilies.ts). */
export const SPLIT_ATTRIBUTE_OUTPUTS: readonly FXSocketDescriptor[] = FX_VECTOR_COMPONENTS.map(
  (key) => ({ key, type: FX_VALUE_TYPES.float }),
);

/** What a node's build context offers {@link setSplitOutputs}, in either domain. */
interface FXSplitContext {
  readonly builders: Pick<FXExprBuilderApi, "swizzle">;
  setOutput(key: string, value: FXExpr): void;
}

/** Sets the outputs of a split attribute from its `value`: a scalar is its own `x`. */
export function setSplitOutputs(context: FXSplitContext, value: FXExpr): void {
  const { components } = value.type;
  for (const key of FX_VECTOR_COMPONENTS.slice(0, components)) {
    context.setOutput(key, components === 1 ? value : context.builders.swizzle(value, key));
  }
}

/**
 * Checks the placement a snapshot of a custom-attribute node may carry: its placement is inferred,
 * so the value is ignored, but it must be spelled as one of `allowed`.
 */
export function checkPlacementParam(
  parameters: Readonly<Record<string, unknown>>,
  key: "phase" | "stage",
  allowed: readonly string[],
  nodeType: string,
): void {
  const value = parameters[key];
  if (value !== undefined && !allowed.some((each) => each === value)) {
    throw new FXCompilerErrorException({
      code: `bad-param-${key}`,
      message: `${nodeType}: "${key}" must be ${allowed.map((each) => `"${each}"`).join(" | ")}`,
      params: { context: nodeType },
    });
  }
}

/**
 * The custom-attribute `name`/`type` structural checks: both re-type by minting a fresh
 * node id, so an in-place change is rejected as `bad-param`. The placement param is inferred,
 * checked separately.
 */
export function checkAttributeStructuralParams(
  parameters: Readonly<Record<string, unknown>>,
  sourceName: string,
  valueType: FXValueType,
): void {
  checkStructuralParam(parameters, "name", sourceName);
  checkStructuralParam(parameters, "type", valueType.id, NUMERIC_VALUE_TYPES);
}

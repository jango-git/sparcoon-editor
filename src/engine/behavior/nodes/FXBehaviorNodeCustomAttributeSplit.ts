import type { FXNodeMeta } from "../../core/nodes/FXSocketSpec";
import type { FXAttributeRequest } from "../../core/socket/FXAttribute";
import type { FXSocketDescriptor } from "../../core/socket/FXSocket";
import type { FXValueType } from "../../core/socket/FXValueType";
import {
  checkAttributeStructuralParams,
  checkPlacementParam,
  resolveAttributeSource,
  setSplitOutputs,
  SPLIT_ATTRIBUTE_OUTPUTS,
} from "../../nodes-std/attributeSupport.Internal";
import { BEHAVIOR_CUSTOM_ATTRIBUTE_SPLIT_META } from "../../nodes-std/manualNodeMetas";
import { FXBehaviorNode } from "../FXBehaviorNode";
import { FXBehaviorPhase } from "../FXBehaviorPhase";
import type { FXKernelContext } from "../FXKernelContext";
import { attributeInputName } from "../FXParticleBehaviorTarget";

/**
 * Behavior node: reads a named per-particle attribute like
 * {@link FXBehaviorNodeCustomAttribute}, but fans it straight out to its float components
 * (`x`/`y`/`z`/`w` up to its width) instead of a single combined `value` - the fused equivalent
 * of `custom-attribute` piped into `split`, without an extra node or wire for the common
 * case of only needing one or two components.
 *
 * Phase-flexible: placed by its consumers, same as `custom-attribute`.
 */
export class FXBehaviorNodeCustomAttributeSplit extends FXBehaviorNode {
  public readonly type = "custom-attribute-split";
  public override readonly phaseFlexible = true;
  public override readonly attributeRequest: FXAttributeRequest;
  public readonly phase: FXBehaviorPhase;
  public readonly inputs: readonly FXSocketDescriptor[];
  /** Always all four `x`/`y`/`z`/`w` float sockets, regardless of the source's width - mirrors
   *  `split`'s own static descriptor; the editor facade trims the unused tail for display (see
   *  `domain/nodeFamilies.ts`'s `custom-attribute-split` family). */
  public readonly outputs: readonly FXSocketDescriptor[];
  private readonly sourceName: string;
  private readonly targetInput: string;
  private readonly valueType: FXValueType;

  /**
   * @param name - A user-declared attribute name (checked by {@link resolveAttributeSource})
   * @param type - Element type of the attribute
   * @param phase - Nominal fallback phase; the effective phase is inferred (see
   *   {@link phaseFlexible}). Defaults to UPDATE (a per-frame read of a persisted value).
   */
  constructor(name: string, type: FXValueType, phase: FXBehaviorPhase = FXBehaviorPhase.UPDATE) {
    super();
    const source = resolveAttributeSource(name, type, attributeInputName);
    this.sourceName = source.sourceName;
    this.valueType = source.valueType;
    this.targetInput = source.targetInput;
    this.attributeRequest = source.attributeRequest;
    this.phase = phase;
    this.inputs = [];
    this.outputs = SPLIT_ATTRIBUTE_OUTPUTS;
  }

  public override get targetReads(): readonly string[] {
    return [this.targetInput];
  }

  /** Palette metadata (category `attribute`; reads a named attribute, writes nothing). */
  public static describe(): FXNodeMeta {
    return BEHAVIOR_CUSTOM_ATTRIBUTE_SPLIT_META;
  }

  public override applyParams(params: Readonly<Record<string, unknown>>): void {
    checkAttributeStructuralParams(params, this.sourceName, this.valueType);
    checkPlacementParam(
      params,
      "phase",
      [FXBehaviorPhase.SPAWN, FXBehaviorPhase.UPDATE],
      this.type,
    );
  }

  public override cacheKey(): string {
    return `${this.sourceName}:${this.valueType.id}`;
  }

  public build(ctx: FXKernelContext): void {
    setSplitOutputs(ctx, ctx.readTargetInput(this.targetInput));
  }
}

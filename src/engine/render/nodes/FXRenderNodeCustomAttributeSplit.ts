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
import { CUSTOM_ATTRIBUTE_SPLIT_META } from "../../nodes-std/manualNodeMetas";
import type { FXRenderContext } from "../compiler/FXRenderContext";
import { FXRenderNode } from "../FXRenderNode";
import { FXShaderStage } from "../FXShaderStage";
import { attributeVaryingName } from "../target/FXParticleRenderTarget";

/**
 * Like custom-attribute, but outputs the float components (`x` to `w`) directly. Stage-flexible.
 */
export class FXRenderNodeCustomAttributeSplit extends FXRenderNode {
  public readonly type = "custom-attribute-split";
  public override readonly stageFlexible = true;
  public override readonly attributeRequest: FXAttributeRequest;
  public readonly inputs: readonly FXSocketDescriptor[] = [];
  /**
   * Always four float sockets, like `split`. The editor trims the unused tail for display
   * (domain/nodeFamilies.ts).
   */
  public readonly outputs: readonly FXSocketDescriptor[];
  private readonly sourceName: string;
  private readonly targetInput: string;
  private readonly valueType: FXValueType;

  private readonly stageValue: FXShaderStage;

  /**
   * @param name - A user-declared attribute name (checked by {@link resolveAttributeSource})
   * @param type - Element type of the attribute
   * @param stage - Nominal fallback stage; the effective stage is inferred (see
   *   {@link stageFlexible}). Defaults to FRAGMENT.
   */
  constructor(name: string, type: FXValueType, stage: FXShaderStage = FXShaderStage.FRAGMENT) {
    super();
    const source = resolveAttributeSource(name, type, attributeVaryingName);
    this.sourceName = source.sourceName;
    this.valueType = source.valueType;
    this.targetInput = source.targetInput;
    this.attributeRequest = source.attributeRequest;
    this.stageValue = stage;
    this.outputs = SPLIT_ATTRIBUTE_OUTPUTS;
  }

  /** Nominal fallback stage; the effective stage is inferred by the compiler (see {@link stageFlexible}). */
  public get stage(): FXShaderStage {
    return this.stageValue;
  }

  public override get targetReads(): readonly string[] {
    return [this.targetInput];
  }

  /** Palette metadata (the read set is `dynamic` - it depends on the attribute name). */
  public static describe(): FXNodeMeta {
    return CUSTOM_ATTRIBUTE_SPLIT_META;
  }

  public override applyParams(params: Readonly<Record<string, unknown>>): void {
    checkAttributeStructuralParams(params, this.sourceName, this.valueType);
    checkPlacementParam(params, "stage", [FXShaderStage.VERTEX, FXShaderStage.FRAGMENT], this.type);
  }

  public override cacheKey(): string {
    return `${this.sourceName}:${this.valueType.id}`;
  }

  public build(ctx: FXRenderContext): void {
    setSplitOutputs(ctx, ctx.readTargetInput(this.targetInput));
  }
}

import type { FXSimulationSpace } from "sparcoon";

import { FXBehaviorPhase } from "../behavior/FXBehaviorPhase";
import type {
  FXKernelBindingDescriptor,
  FXKernelBindingHandle,
} from "../behavior/FXCompiledKernel";
import type { FXKernelContext } from "../behavior/FXKernelContext";
import { FX_BEHAVIOR_ALL_FUNCTIONS } from "../behavior/FXKernelShared.Internal";
import { localsOperationCount } from "../core/codegen/operations.Internal";
import type { FXValueParam } from "../core/compiler/FXCompilerContext";
import type { FXGraphNode } from "../core/FXGraphNode";
import type { FXExpr } from "../core/ir/FXExpr";
import type { FXExprBuilderApi } from "../core/ir/FXExprBuilder";
import { createBuilders, ref } from "../core/ir/FXExprBuilder";
import { signaturesFrom } from "../core/ir/FXFunctions.Internal";
import { FX_ASSET_KINDS, type FXAssetKind } from "../core/nodes/FXAssetKind";
import type { FXValueType } from "../core/socket/FXValueType";
import { isGenericType } from "../core/socket/FXValueType";
import type { FXUniformDescriptor, FXUniformHandle } from "../render/compiler/FXCompiledShader";
import type { FXRenderContext } from "../render/compiler/FXRenderContext";
import { FXShaderStage } from "../render/FXShaderStage";

/** What a node's build reads of the graph around it while it is counted on its own. */
export interface FXNodeSurroundings {
  /** The node's generic type as the graph resolves it, or the narrowest one it may take. */
  readonly resolvedType: FXValueType;
  /** The input sockets a connection feeds. */
  readonly connected: ReadonlySet<string>;
  /** The inputs of the target the graph compiles against, by name. */
  readonly targetInputs: ReadonlyMap<string, FXValueType>;
  readonly simulationSpace: FXSimulationSpace;
}

/** Every function either backend calls, so a node of either domain builds. */
const PROBE_FUNCTIONS = FX_BEHAVIOR_ALL_FUNCTIONS;
const PROBE_BUILDERS: FXExprBuilderApi = createBuilders(signaturesFrom(PROBE_FUNCTIONS));

/**
 * The scalar operations `node` computes itself (see `operationCount`): what its build defines as
 * locals and outputs, with each of its inputs, target inputs, parameters and assets read for free.
 * Optimization is left out, so a node keeps its count wherever it sits. `undefined` for a node that
 * does not build in `surroundings`.
 */
export function nodeOperations(
  node: FXGraphNode<FXRenderContext & FXKernelContext>,
  surroundings: FXNodeSurroundings,
): number | undefined {
  const probe = new FXOperationProbe(node, surroundings);
  try {
    node.build(probe);
  } catch {
    return undefined;
  }
  return localsOperationCount(probe.defined, PROBE_FUNCTIONS);
}

/** A compile context of either domain that builds nothing, only keeps what a node defines. */
class FXOperationProbe implements FXRenderContext, FXKernelContext {
  public readonly stage = FXShaderStage.FRAGMENT;
  public readonly phase = FXBehaviorPhase.UPDATE;
  public readonly builders = PROBE_BUILDERS;
  public readonly simulationSpace: FXSimulationSpace;
  /** Each local and output the node defined. */
  public readonly defined: { readonly expr: FXExpr }[] = [];
  private nextName = 0;

  constructor(
    private readonly node: FXGraphNode<FXRenderContext & FXKernelContext>,
    private readonly surroundings: FXNodeSurroundings,
  ) {
    this.simulationSpace = surroundings.simulationSpace;
  }

  public hasInput(socketKey: string): boolean {
    return this.surroundings.connected.has(socketKey);
  }

  public readInput(socketKey: string, fallback?: FXExpr): FXExpr {
    if (!this.hasInput(socketKey)) {
      if (fallback === undefined) {
        throw new Error(`nodeOperations: input "${socketKey}" is unconnected`);
      }
      return fallback;
    }
    const socket = this.node.inputs.find((candidate) => candidate.key === socketKey);
    if (socket === undefined) {
      throw new Error(`nodeOperations: no input "${socketKey}"`);
    }
    const type = isGenericType(socket.type) ? this.surroundings.resolvedType : socket.type;
    return ref("local", `input_${socketKey}`, type);
  }

  public setOutput(_socketKey: string, expression: FXExpr): void {
    this.defined.push({ expr: expression });
  }

  public readTargetInput(name: string): FXExpr {
    const type = this.surroundings.targetInputs.get(name);
    if (type === undefined) {
      throw new Error(`nodeOperations: the target has no input "${name}"`);
    }
    return ref("targetInput", name, type);
  }

  public allocateValueParam(type: FXValueType, _value: unknown, hint: string): FXValueParam {
    return { expr: ref("uniform", hint, type), handle: { update: () => undefined } };
  }

  public resolvedType(): FXValueType {
    return this.surroundings.resolvedType;
  }

  public defineLocal(hint: string, expr: FXExpr): FXExpr {
    this.defined.push({ expr });
    return ref("local", this.uniqueName(hint), expr.type);
  }

  public uniqueName(hint: string): string {
    this.nextName += 1;
    return `${hint}_${this.nextName.toString()}`;
  }

  public emitHelper(): void {
    return undefined;
  }

  public allocateUniform(descriptor: FXUniformDescriptor): FXUniformHandle {
    return {
      name: descriptor.name ?? this.uniqueName("uniform"),
      type: descriptor.type,
      value: descriptor.value,
    };
  }

  public allocateVarying(): string {
    return this.uniqueName("varying");
  }

  public allocateBinding(descriptor: FXKernelBindingDescriptor): FXKernelBindingHandle {
    return { name: descriptor.name ?? this.uniqueName("binding"), value: descriptor.value };
  }

  public allocateAsset(kind: FXAssetKind, name: string): FXExpr {
    return ref("binding", name, FX_ASSET_KINDS[kind].sampler);
  }
}

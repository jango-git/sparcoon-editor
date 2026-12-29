import { FX_CORE_LIFECYCLE } from "sparcoon";

import { commonSubexpressionElimination } from "../core/codegen/cse.Internal";
import { withoutDeadLocals } from "../core/codegen/liveness.Internal";
import { localsOperationCount } from "../core/codegen/operations.Internal";
import type { FXRefResolver } from "../core/codegen/printGLSL.Internal";
import { printJSLocals, printJSValue } from "../core/codegen/printJS.Internal";
import { classifyRates, splitByRate } from "../core/codegen/rates.Internal";
import { scalarComponentName, scalarize } from "../core/codegen/scalarize.Internal";
import { FXJSNames } from "../core/codegen/uniqueName.Internal";
import {
  buildNodes,
  prepareCompile,
  throwIfInvalid,
} from "../core/compiler/compileDriver.Internal";
import { FXCompileContextBase } from "../core/compiler/FXCompileContextBase";
import type { FXValueParam } from "../core/compiler/FXCompilerContext";
import type { FXValidationResult } from "../core/compiler/FXCompilerError";
import { FXCompilerErrorException } from "../core/compiler/FXCompilerError";
import { outputSocket } from "../core/compiler/FXSocketIndex.Internal";
import { structuralHash } from "../core/compiler/FXStructuralHash.Internal";
import type { FXGraph } from "../core/FXGraph";
import type { FXExpr } from "../core/ir/FXExpr";
import { construct, createBuilders, lit, ref } from "../core/ir/FXExprBuilder";
import { signaturesFrom } from "../core/ir/FXFunctions.Internal";
import type { FXGLSLHelperName, FXJSHelperName } from "../core/ir/FXHelpers.Internal";
import { refNamesIn } from "../core/ir/visit.Internal";
import { FX_ASSET_KINDS, type FXAssetKind } from "../core/nodes/FXAssetKind";
import { socketRefKey } from "../core/socket/FXSocket";
import type { FXValueType } from "../core/socket/FXValueType";
import { FX_VALUE_TYPES, FX_VECTOR_COMPONENTS } from "../core/socket/FXValueType";
import type { FXBehaviorNode } from "./FXBehaviorNode";
import { FXBehaviorPhase } from "./FXBehaviorPhase";
import type {
  FXCompiledKernel,
  FXCompiledKernelPhase,
  FXKernelBindingDescriptor,
  FXKernelBindingHandle,
  FXKernelLocal,
  FXKernelSignal,
  FXKernelWrite,
} from "./FXCompiledKernel";
import type { FXKernelContext } from "./FXKernelContext";
import { signalNameOf, wrappedParticleId } from "./FXKernelLifecycle.Internal";
import { seedRandomDraws } from "./FXKernelRandom.Internal";
import { KERNEL_RATE, kernelRatePolicy } from "./FXKernelRates.Internal";
import { generateEpilogue, resolveKernelRef } from "./FXKernelRefResolve.Internal";
import {
  type FXKernelResourceReads,
  FXKernelResources,
  type FXVertexFetch,
} from "./FXKernelResources.Internal";
import { BUILTIN_BUFFER, FX_BEHAVIOR_ALL_FUNCTIONS } from "./FXKernelShared.Internal";
import { behaviorNodeKey, previewBehaviorHash } from "./FXKernelStructuralHash.Internal";
import { behaviorTargetsSignature } from "./FXKernelTargetSignature.Internal";
import { operationsWithTries, planBirthTries, printBirthTries } from "./FXKernelTries.Internal";
import {
  buildPhaseView,
  resolvePlacementPhases,
  validateBehavior,
} from "./FXKernelValidation.Internal";
import type {
  FXBehaviorTargets,
  FXKernelTarget,
  FXKernelTargetOutput,
} from "./FXParticleBehaviorTarget";
import { particleBehaviorTargetsFor } from "./FXParticleBehaviorTarget";

export {
  assembleKernelBody,
  buildParticleSpawnKernel,
  buildParticleUpdateKernel,
} from "./FXKernelBuild.Internal";
export type { FXParticleSpawnKernel, FXParticleUpdateKernel } from "./FXKernelShared.Internal";
export { previewBehaviorHash } from "./FXKernelStructuralHash.Internal";
export { resolvePlacementPhases, validateBehavior } from "./FXKernelValidation.Internal";

/** What a phase writes, by the locals holding it. */
interface FXPhaseOutputs {
  readonly writes: readonly FXKernelWrite[];
  readonly kill: string | undefined;
  readonly signals: readonly FXKernelSignal[];
}

class FXKernelState {
  private readonly localsIR: FXKernelLocal[] = [];
  private readonly helpers = new Set<FXJSHelperName>();
  private readonly bindingHandles: FXKernelBindingHandle[] = [];

  /** `names` and `resources` are the kernel's: shared with the other phase, whose bindings merge
   *  with this phase's by name. */
  constructor(
    private readonly names: FXJSNames,
    private readonly resources: FXKernelResources,
  ) {}

  public uniqueName(hint: string): string {
    return this.names.next(hint);
  }

  /** Registers a materialized local's scalar AST into the phase plan (printed by
   *  {@link assemblePhase}). */
  public recordLocal(name: string, expr: FXExpr): void {
    this.localsIR.push({ name, expr });
  }

  public allocateBinding(descriptor: FXKernelBindingDescriptor): FXKernelBindingHandle {
    // A forced name (a param slot) is used verbatim and deduped: two param nodes of the same
    // name share one binding (timeline-addressable, survives structural edits). Else auto-number.
    if (descriptor.name !== undefined) {
      const existing = this.bindingHandles.find((handle) => handle.name === descriptor.name);
      if (existing !== undefined) {
        return existing;
      }
      const handle: FXKernelBindingHandle = { name: descriptor.name, value: descriptor.value };
      this.bindingHandles.push(handle);
      return handle;
    }
    const name = this.uniqueName(`b_${descriptor.hint ?? "binding"}`);
    const handle: FXKernelBindingHandle = { name, value: descriptor.value };
    this.bindingHandles.push(handle);
    return handle;
  }

  /** The asset `name` of `kind` - the kernel reads it from `bindings` like a binding, but the
   *  runtime adds it, so no value scrub reaches it. */
  public allocateAsset(kind: FXAssetKind, name: string): FXExpr {
    return this.resources.asset(kind, name, () =>
      this.uniqueName(`b_${FX_ASSET_KINDS[kind].hint}`),
    );
  }

  /** The phase as its nodes left it, once every one has registered its locals: the locals nothing
   *  of `outputs` reads are dropped. */
  public built(target: FXKernelTarget, outputs: FXPhaseOutputs): FXBuiltPhase {
    const roots = [
      ...outputs.writes.map((write) => write.expr),
      ...(outputs.kill === undefined ? [] : [outputs.kill]),
      ...outputs.signals.map((signal) => signal.value),
      ...refNamesIn(
        (target.integration ?? []).map((step) => step.expr),
        "local",
      ),
    ];
    const locals = withoutDeadLocals(this.localsIR, roots);
    const code = locals.map((local) => local.expr);
    return {
      code,
      assemble: (reads) =>
        this.assemblePhase(
          target,
          outputs,
          roots,
          locals.map(({ name, expr }) => ({ name, expr: reads.withFetches(expr, texelComponent) })),
          reads.inputsOf(code).map((input) => input.name),
        ),
    };
  }

  /**
   * Runs CSE over the phase's `locals`, hoists those that are one for the whole pass before the
   * loop, and prints the rest, what the kill reads inside the tries of the birth.
   */
  private assemblePhase(
    target: FXKernelTarget,
    { writes, kill, signals }: FXPhaseOutputs,
    roots: readonly string[],
    locals: readonly FXKernelLocal[],
    resourceBindings: readonly string[],
  ): FXCompiledKernelPhase {
    const integration = target.integration ?? [];
    const optimized = commonSubexpressionElimination(
      seedRandomDraws(locals, target),
      (hint) => this.uniqueName(hint),
      (fn) => FX_BEHAVIOR_ALL_FUNCTIONS.get(fn)?.impure === true,
    );
    const rates = classifyRates(optimized, kernelRatePolicy(target));
    const { within: preLoop, above: body } = splitByRate(optimized, rates, KERNEL_RATE.pass);
    const resolve: FXRefResolver = (candidate) => resolveKernelRef(target, candidate);
    const print = (locals: readonly FXKernelLocal[]): string[] =>
      printJSLocals(locals, FX_BEHAVIOR_ALL_FUNCTIONS, resolve, this.helpers);
    const preLoopLines = print(preLoop);
    const tries = planBirthTries(target, body, kill, roots, rates);
    const bodyLines =
      tries === undefined
        ? print(body)
        : printBirthTries(tries, {
            counter: "let",
            resolve,
            seed: (id, step) => wrappedParticleId(`${id} + ${step}`),
            value: ({ expr }) =>
              printJSValue(expr, FX_BEHAVIOR_ALL_FUNCTIONS, resolve, this.helpers),
            declare: ({ name }, value) =>
              value === undefined ? `let ${name};` : `const ${name} = ${value};`,
          });

    const bindings: Record<string, FXKernelBindingHandle> = {};
    for (const handle of this.bindingHandles) {
      bindings[handle.name] = handle;
    }
    // Motion integration always lands in the builtin buffer; node writes name theirs.
    const written = new Set(writes.map((write) => write.buffer));
    if (integration.length > 0) {
      written.add(BUILTIN_BUFFER);
    }
    if (kill !== undefined) {
      written.add(FX_CORE_LIFECYCLE);
    }
    if (tries !== undefined) {
      written.add(tries.seed.buffer);
    }
    return {
      helpers: [...this.helpers],
      preLoop: preLoopLines,
      preamble: target.preamble ?? [],
      body: bodyLines,
      writes,
      epilogue: generateEpilogue(integration, target),
      ...(kill === undefined ? {} : { kill }),
      ...(signals.length === 0 ? {} : { signals }),
      bindings,
      resourceBindings,
      buffers: target.buffers,
      writtenBuffers: [...written],
      operations: {
        pass: localsOperationCount(preLoop, FX_BEHAVIOR_ALL_FUNCTIONS),
        particle: operationsWithTries(body, tries, FX_BEHAVIOR_ALL_FUNCTIONS),
      },
      ...(tries?.tried.length === 0 ? { unchangingTries: true } : {}),
    };
  }
}

/** One phase built but not yet printed: what it reads of the kernel's resources, together with the
 *  other phase, decides how it reads them. */
interface FXBuiltPhase {
  /** What it computes. */
  readonly code: readonly FXExpr[];
  assemble(reads: FXKernelResourceReads): FXCompiledKernelPhase;
}

/** Component `component` of the texel `fetch` reads, as scalar code reads it. */
function texelComponent({ table, texel }: FXVertexFetch, component: number): FXExpr {
  return {
    kind: "call",
    type: FX_VALUE_TYPES.float,
    fn: "meshFetch",
    args: [table, texel, lit(component)],
  };
}

const BEHAVIOR_BUILDERS = createBuilders(signaturesFrom(FX_BEHAVIOR_ALL_FUNCTIONS));

class FXParticleKernelContext
  extends FXCompileContextBase<FXBehaviorNode, readonly string[]>
  implements FXKernelContext
{
  public readonly builders = BEHAVIOR_BUILDERS;
  protected readonly contextLabel = "FXKernelContext";

  constructor(
    private readonly state: FXKernelState,
    graph: FXGraph<FXBehaviorNode>,
    node: FXBehaviorNode,
    nodeId: string,
    outputVariables: Map<string, readonly string[]>,
    private readonly target: FXKernelTarget,
    types: ReadonlyMap<string, FXValueType>,
  ) {
    super(graph, node, nodeId, outputVariables, types, target.simulationSpace);
  }

  public get phase(): FXBehaviorPhase {
    return this.node.phase;
  }

  public setOutput(socketKey: string, expression: FXExpr): void {
    if (outputSocket(this.node, socketKey) === undefined) {
      throw new Error(
        `FXKernelContext.setOutput: node "${this.nodeId}" has no output socket "${socketKey}"`,
      );
    }
    const names = this.materialize(this.outputHint(socketKey), expression);
    this.outputVariables.set(socketRefKey({ nodeId: this.nodeId, socketKey }), names);
  }

  public defineLocal(hint: string, expression: FXExpr): FXExpr {
    const names = this.materialize(hint, expression);
    const [firstName] = names;
    if (names.length === 1 && firstName !== undefined) {
      return ref("local", firstName, expression.type);
    }
    return construct(
      expression.type,
      ...names.map((name) => ref("local", name, FX_VALUE_TYPES.float)),
    );
  }

  public readTargetInput(name: string): FXExpr {
    // Throw a typed error so the live apply keeps the code and nodeId.
    const input = this.target.inputs.find((candidate) => candidate.name === name);
    if (input === undefined) {
      throw new FXCompilerErrorException({
        code: "unknown-target-input",
        message: `FXKernelContext.readTargetInput: target "${this.target.name}" provides no builtin "${name}"`,
        nodeId: this.nodeId,
      });
    }
    if (input.type.components <= 1) {
      return ref("targetInput", name, input.type);
    }
    // A buffer-backed vector must carry one offset per component; a host vector (no offsets,
    // e.g. the emitter transform) resolves to a runtime argument field instead, but expands
    // into per-component refs the same way. Only a mismatched offset table is malformed.
    if (input.offsets !== undefined && input.offsets.length !== input.type.components) {
      // A malformed target shape; normally caught pre-compile by validateKernelTarget.
      throw new FXCompilerErrorException({
        code: "unresolvable-target-input",
        message: `FXKernelContext.readTargetInput: builtin "${name}" is not a resolvable vector`,
        nodeId: this.nodeId,
        params: { name },
      });
    }
    // Each component is its own offset-encoded targetInput ref; resolveRef reads it.
    const components = [...Array(input.type.components).keys()].map((index) =>
      ref("targetInput", `${name}@${index.toString()}`, FX_VALUE_TYPES.float),
    );
    return construct(input.type, ...components);
  }

  public uniqueName(hint: string): string {
    return this.state.uniqueName(hint);
  }

  public emitHelper(helper: FXGLSLHelperName): void {
    throw new Error(
      `FXKernelContext.emitHelper: the CPU simulation links no GLSL helper (${helper})`,
    );
  }

  public allocateBinding(descriptor: FXKernelBindingDescriptor): FXKernelBindingHandle {
    return this.state.allocateBinding(descriptor);
  }

  public allocateAsset(kind: FXAssetKind, name: string): FXExpr {
    return this.state.allocateAsset(kind, name);
  }

  /**
   * A scalar param is one binding, a vector one per component (bindings are scalar) joined by a
   * `construct`.
   */
  public allocateValueParam(
    type: FXValueType,
    value: number | readonly number[],
    hint: string,
  ): FXValueParam {
    if (type.components === 1) {
      const handle = this.allocateBinding({ value: value as number, hint });
      return {
        expr: ref("binding", handle.name, type),
        handle: {
          update: (next): void => {
            handle.value = next as number;
          },
        },
      };
    }
    const components = value as readonly number[];
    const handles = components.map((component, i) =>
      this.allocateBinding({ value: component, hint: `${hint}${FX_VECTOR_COMPONENTS[i]}` }),
    );
    return {
      expr: construct(
        type,
        ...handles.map((handle) => ref("binding", handle.name, FX_VALUE_TYPES.float)),
      ),
      handle: {
        update: (next): void => {
          const componentValues = next as readonly number[];
          for (const [index, handle] of handles.entries()) {
            const componentValue = componentValues[index];
            if (componentValue === undefined) {
              throw new Error(
                "allocateValueParam: update value has fewer components than the binding",
              );
            }
            handle.value = componentValue;
          }
        },
      },
    };
  }

  /**
   * A scalar producer is one local ref; a vector is a `construct` over its component locals
   * (any names, no convention), matching how {@link materialize} stored them.
   */
  protected override materializeProducer(
    names: readonly string[],
    producerType: FXValueType,
  ): FXExpr {
    const [firstName] = names;
    return names.length === 1 && firstName !== undefined
      ? ref("local", firstName, producerType)
      : construct(
          producerType,
          ...names.map((componentName) => ref("local", componentName, FX_VALUE_TYPES.float)),
        );
  }

  /**
   * Splits an expression into one local per component. Printing waits for the assembly, so CSE can
   * share subtrees across components and nodes. Returns the local names.
   */
  private materialize(hint: string, expression: FXExpr): string[] {
    const components = scalarize(expression);
    return components.map((component, index) => {
      // Component locals follow scalarComponentName so a later ref-expansion (same helper)
      // reconstructs the identical names; a scalar keeps the bare hint.
      const componentName = components.length === 1 ? hint : scalarComponentName(hint, index);
      const name = this.state.uniqueName(componentName);
      this.state.recordLocal(name, component);
      return name;
    });
  }
}

function buildPhase(
  view: FXGraph<FXBehaviorNode>,
  target: FXKernelTarget,
  names: FXJSNames,
  resources: FXKernelResources,
): FXBuiltPhase {
  const { order, resolution } = prepareCompile(view);
  const state = new FXKernelState(names, resources);
  const outputVariables = new Map<string, readonly string[]>();

  buildNodes(view, order, (node, id) => {
    node.build(
      new FXParticleKernelContext(state, view, node, id, outputVariables, target, resolution.types),
    );
  });

  const outputBySlot = new Map<string, FXKernelTargetOutput>(
    target.outputs.map((output): [string, FXKernelTargetOutput] => [output.slot, output]),
  );
  const writes: FXKernelWrite[] = [];
  let kill: string | undefined;
  const signals: FXKernelSignal[] = [];
  for (const binding of view.outputBindings) {
    const producer = outputVariables.get(socketRefKey(binding.from));
    if (binding.slot === target.killSlot) {
      // A float slot: a vector producer gives its first component.
      kill = producer?.[0];
      continue;
    }
    const signal = target.signals === true ? signalNameOf(binding.slot) : undefined;
    if (signal !== undefined) {
      const value = producer?.[0];
      if (value !== undefined) {
        signals.push({ name: signal, value });
      }
      continue;
    }
    const output = outputBySlot.get(binding.slot);
    if (producer === undefined || output === undefined) {
      continue;
    }
    const buffer = output.buffer ?? BUILTIN_BUFFER;
    const [firstComponent] = producer;
    if (firstComponent === undefined) {
      throw new Error("buildPhase: output producer has no components");
    }
    // Numeric coercion into the slot mirrors `coerceNumeric`: a scalar producer
    // splats across every slot component; a narrower vector pads its missing tail
    // with 0; a wider producer's extra components are simply not written.
    for (const [index, offset] of output.offsets.entries()) {
      const expr = producer.length === 1 ? firstComponent : (producer[index] ?? "0.0");
      writes.push({ buffer, offset, expr });
    }
  }

  return state.built(target, {
    writes,
    kill,
    signals: signals.sort((first, second) => (first.name < second.name ? -1 : 1)),
  });
}

export function compileBehavior(
  graph: FXGraph<FXBehaviorNode>,
  targets: FXBehaviorTargets,
): FXCompiledKernel {
  // Carry the first structured error (code/nodeId) instead of a bare Error, so a caller
  // catching this throw keeps the classification.
  throwIfInvalid(validateBehavior(graph, targets));

  const { order, resolution } = prepareCompile(graph);
  const phases = resolvePlacementPhases(graph, targets, order);
  const phaseOf = (id: string): FXBehaviorPhase =>
    phases.get(id) ?? graph.getNode(id)?.phase ?? FXBehaviorPhase.UPDATE;

  // One name source for both phases, and one set of resources: their bindings merge into one set
  // by name.
  const names = new FXJSNames();
  const resources = new FXKernelResources();
  const builtSpawn =
    targets.spawn !== undefined
      ? buildPhase(
          buildPhaseView(graph, FXBehaviorPhase.SPAWN, phaseOf),
          targets.spawn,
          names,
          resources,
        )
      : undefined;
  const builtUpdate = buildPhase(
    buildPhaseView(graph, FXBehaviorPhase.UPDATE, phaseOf),
    targets.update,
    names,
    resources,
  );
  const reads = resources.readBy([...(builtSpawn?.code ?? []), ...builtUpdate.code]);
  const spawn = builtSpawn?.assemble(reads);
  const update = builtUpdate.assemble(reads);

  const hash = structuralHash(
    graph,
    behaviorTargetsSignature(targets),
    order,
    behaviorNodeKey(resolution.types, phases),
  );

  const inherit = targets.spawn?.inherit;
  return {
    ...(spawn !== undefined ? { spawn } : {}),
    update,
    resources: reads.fields,
    ...(inherit === undefined ? {} : { inherit }),
    hash,
    simulationSpace: targets.update.simulationSpace,
  };
}

/**
 * The particle phase targets extended with the graph's declared attributes, whose `attr:<name>`
 * slots the core-only targets reject.
 */
function particleTargetsFor(graph: FXGraph<FXBehaviorNode>): FXBehaviorTargets {
  return particleBehaviorTargetsFor(graph);
}

export function validateParticleBehavior(graph: FXGraph<FXBehaviorNode>): FXValidationResult {
  return validateBehavior(graph, particleTargetsFor(graph));
}

export function previewParticleBehaviorHash(graph: FXGraph<FXBehaviorNode>): string {
  return previewBehaviorHash(graph, particleTargetsFor(graph));
}

export function compileParticleBehavior(graph: FXGraph<FXBehaviorNode>): FXCompiledKernel {
  return compileBehavior(graph, particleTargetsFor(graph));
}

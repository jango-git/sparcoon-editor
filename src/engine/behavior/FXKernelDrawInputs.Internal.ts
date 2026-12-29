import type { FXKernelDrawInputs } from "sparcoon";

import type { FXDrawStagePolicy } from "../core/codegen/drawStage.Internal";
import { componentJS, uniformValueJS } from "../core/codegen/drawStage.Internal";
import { isInvariantKernelRef, targetInputOf } from "./FXKernelRefResolve.Internal";
import type {
  FXKernelHostParameter,
  FXKernelHostValue,
  FXKernelTarget,
} from "./FXParticleBehaviorTarget";

const PARAMETER_FIELDS: Readonly<
  Record<FXKernelHostParameter, keyof FXKernelDrawInputs | undefined>
> = { dt: "deltaTime", seed: undefined, quality: "quality" };

function passInputField(host: FXKernelHostValue | undefined): keyof FXKernelDrawInputs | undefined {
  switch (host?.kind) {
    case "parameter":
      return PARAMETER_FIELDS[host.parameter];
    case "emitter":
      return host.field;
    case "particleIndex":
    case undefined:
      return undefined;
  }
}

/**
 * What a GPU kernel's draw stage reads on the CPU and how `compute` reads it: the pass's timestep
 * and the emitter's pose and motion from `inputs` (an `FXKernelDrawInputs`), the bindings (its
 * parameters) from the emitter's own `uniforms`.
 */
export function kernelDrawInputs(
  target: FXKernelTarget,
): Pick<FXDrawStagePolicy, "readsOnCPU" | "printInput"> {
  return {
    // A pass-invariant value `inputs` does not carry - what a pass's births inherit, the seed -
    // stays a read of the GPU's own uniform.
    readsOnCPU: (ref): boolean =>
      (ref.ref === "binding" && ref.type.glslTypeName === "float") ||
      (ref.ref === "targetInput" &&
        isInvariantKernelRef(target, ref) &&
        passInputField(targetInputOf(target, ref.name).input?.host) !== undefined),
    printInput: (kind, base, index): string => {
      if (kind === "binding") {
        return uniformValueJS(base, index);
      }
      const field =
        kind === "targetInput"
          ? passInputField(targetInputOf(target, base).input?.host)
          : undefined;
      if (field === undefined) {
        throw new Error(`kernelDrawInputs: "${base}" is no pass input`);
      }
      return `inputs.${field}${componentJS(index)}`;
    },
  };
}

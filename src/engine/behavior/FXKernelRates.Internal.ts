import type { FXRatePolicy } from "../core/codegen/rates.Internal";
import { isImpureFunction } from "../core/ir/FXFunctions.Internal";
import { FX_RANDOM_SEED_INPUT } from "../core/socket/FXReadableBuiltins";
import { isInvariantKernelRef } from "./FXKernelRefResolve.Internal";
import type { FXKernelTarget } from "./FXParticleBehaviorTarget";

/** A kernel's rate ranks: a literal, what is one for the whole pass, what varies by particle, what
 *  varies by the try of a particle's birth. */
export const KERNEL_RATE = { constant: 0, pass: 1, particle: 2, try: 3 } as const;

/**
 * Rates of a phase's values. One per pass: bindings, the timestep, the emitter pose and motion, the
 * births' inherited values. Per particle: state, index, a spawn's pose at birth
 * (isInvariantKernelRef). Per try: impure calls (`rand`) and, on a target with
 * {@link FXKernelTarget.tries}, the seed.
 */
export function kernelRatePolicy(target: FXKernelTarget): FXRatePolicy {
  return {
    rateOfRef: (ref): number => {
      switch (ref.ref) {
        case "binding":
        case "uniform":
          return KERNEL_RATE.pass;
        case "targetInput":
          if (target.tries !== undefined && ref.name === FX_RANDOM_SEED_INPUT) {
            return KERNEL_RATE.try;
          }
          return isInvariantKernelRef(target, ref) ? KERNEL_RATE.pass : KERNEL_RATE.particle;
        case "local":
        case "attribute":
          return KERNEL_RATE.particle;
      }
    },
    isImpureCall: isImpureFunction,
    pinned: KERNEL_RATE.try,
  };
}

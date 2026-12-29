import { FXCompilerErrorException } from "../core/compiler/FXCompilerError";
import type { FXExpr } from "../core/ir/FXExpr";
import { litInt, ref } from "../core/ir/FXExprBuilder";
import { rewrite } from "../core/ir/visit.Internal";
import { FX_RANDOM_SEED_INPUT } from "../core/socket/FXReadableBuiltins";
import { FX_VALUE_TYPES } from "../core/socket/FXValueType";
import { FX_SEEDED_RANDOM } from "./FXBehaviorFunctions.Internal";
import type { FXKernelLocal } from "./FXCompiledKernel";
import type { FXKernelTarget } from "./FXParticleBehaviorTarget";
import { FX_SEED_INPUT } from "./FXParticleBehaviorTarget";

/**
 * Gives each `rand()` of a phase its own draw index and hashes it with the particle's seed and the
 * update's (`fxRandom`), so runs repeat and the value is fresh every tick and every try of a birth.
 * Indices follow the order of the locals, which keeps draws apart and the calls pure.
 *
 * @throws When the phase draws but `target` provides no seed to hash.
 */
export function seedRandomDraws(
  locals: readonly FXKernelLocal[],
  target: FXKernelTarget,
): FXKernelLocal[] {
  const particleSeed = ref("targetInput", FX_RANDOM_SEED_INPUT, FX_VALUE_TYPES.float);
  const seed = ref("targetInput", FX_SEED_INPUT.name, FX_SEED_INPUT.type);
  let draws = 0;
  const seeded = (expr: FXExpr): FXExpr | undefined => {
    if (expr.kind !== "call" || expr.fn !== "rand") {
      return undefined;
    }
    if (draws === 0) {
      requireHashedInputs(target);
    }
    const draw = litInt(draws);
    draws += 1;
    return {
      kind: "call",
      type: expr.type,
      fn: FX_SEEDED_RANDOM,
      args: [particleSeed, seed, draw],
    };
  };
  return locals.map((local) => ({ name: local.name, expr: rewrite(local.expr, seeded) }));
}

function requireHashedInputs(target: FXKernelTarget): void {
  for (const name of [FX_RANDOM_SEED_INPUT, FX_SEED_INPUT.name]) {
    if (!target.inputs.some((input) => input.name === name)) {
      throw new FXCompilerErrorException({
        code: "unknown-target-input",
        message: `seedRandomDraws: target "${target.name}" provides no builtin "${name}", which a random draw hashes`,
      });
    }
  }
}

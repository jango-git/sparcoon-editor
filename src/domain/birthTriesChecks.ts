/** A birth's tries differ only by what its Kill reads of a seed or a draw. */

import type { FXCompiledKernel } from "../engine/behavior/FXCompiledKernel";
import type { FXCompilerError } from "../engine/core/compiler/FXCompilerError";
import { SPAWN_SINK_ID } from "./sinkIdentity";

/** A warning on the spawn sink whose Tries draw the same birth again (see
 *  `FXCompiledKernelPhase.unchangingTries`). */
export function unchangingTriesWarnings(kernel: FXCompiledKernel): readonly FXCompilerError[] {
  return kernel.spawn?.unchangingTries === true
    ? [
        {
          code: "unchanging-birth-tries",
          message:
            "Tries has no effect here: Kill reads nothing random, so every try of a birth ends " +
            "the same",
          nodeId: SPAWN_SINK_ID,
        },
      ]
    : [];
}

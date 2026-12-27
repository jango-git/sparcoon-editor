import type { FXRenderArtifact } from "sparcoon";

import { paramNameOfUniform } from "../engine/nodes-std/paramSupport.Internal";

export interface ExternalSlot {
  readonly uniformName: string;
  readonly paramName: string;
}

/** The external sampler slots (Textures) a render artifact declares, with their param names. */
export function externalSlots(render: FXRenderArtifact): readonly ExternalSlot[] {
  const slots: ExternalSlot[] = [];
  for (const [name, init] of Object.entries(render.uniforms)) {
    if ("external" in init && typeof init.external === "string") {
      slots.push({ uniformName: name, paramName: paramNameOfUniform(init.external) });
    }
  }
  return slots;
}

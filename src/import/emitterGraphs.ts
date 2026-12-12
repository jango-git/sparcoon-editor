/**
 * The graphs of one imported particle system, built from the editor's existing nodes: one section
 * per source module, each doing what the module does in the editor's terms, not its exact math.
 */

import type { EditorGraph } from "../domain/graphModel";
import { behaviorGraphOf } from "./behaviorGraph";
import type { ImportedTrack } from "./durationTracks";
import { type EmitterGraphContext, storedStarts, type SystemGraphContext } from "./graphContext";
import type { ParticleSystem } from "./particleModel";
import { renderGraphOf, trailGraphOf } from "./renderGraphs";

export interface EmitterGraphs {
  readonly behaviorGraph: EditorGraph;
  readonly renderGraph: EditorGraph;
  /** `undefined` for a system without trails. */
  readonly trailGraph: EditorGraph | undefined;
  /** The keys of its Timeline Values, for values over the system's duration. */
  readonly tracks: readonly ImportedTrack[];
}

export function emitterGraphsOf(
  system: ParticleSystem,
  context: EmitterGraphContext,
): EmitterGraphs {
  let salt = 0;
  const salts = new Map<string, number>();
  const nextSalt = (key?: string): number => {
    const known = key === undefined ? undefined : salts.get(key);
    if (known !== undefined) {
      return known;
    }
    const fresh = salt++;
    if (key !== undefined) {
      salts.set(key, fresh);
    }
    return fresh;
  };
  if (system.main.prewarm) {
    context.note("Prewarm: left out, the system starts empty");
  }
  const systemContext: SystemGraphContext = {
    ...context,
    stored: storedStarts(system, context),
  };
  return {
    behaviorGraph: behaviorGraphOf(system, systemContext, nextSalt),
    renderGraph: renderGraphOf(system, systemContext, nextSalt),
    trailGraph: trailGraphOf(system, systemContext, nextSalt),
    tracks: context.tracks?.all ?? [],
  };
}

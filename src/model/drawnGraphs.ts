/** The render graphs that make up the picture of a scene. */

import type { EditorGraph } from "../domain/graphModel";
import { readRenderSinkConfig } from "../domain/nodePalette";
import type { EmitterDoc, SceneModel } from "./editorState";
import { stripGraphs } from "./graphSlots";

/** The graphs `scene` draws with, its hidden objects and the ones of the ids `leftOut` aside. */
export function drawnRenderGraphs(
  { emitters, meshes }: SceneModel,
  leftOut: readonly string[],
): EditorGraph[] {
  const isDrawn = ({ id, hidden }: { readonly id: string; readonly hidden?: boolean }): boolean =>
    hidden !== true && !leftOut.includes(id);
  return [
    ...emitters.filter(isDrawn).flatMap(emitterGraphs),
    ...meshes.filter(isDrawn).map(({ renderGraph }) => renderGraph),
  ];
}

function emitterGraphs(emitter: EmitterDoc): EditorGraph[] {
  const { drawParticles } = readRenderSinkConfig(emitter.renderGraph);
  return [
    ...(drawParticles ? [emitter.renderGraph] : []),
    ...stripGraphs(emitter).map(({ graph }) => graph),
  ];
}

import { Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene } from "three";
import { describe, expect, it } from "vitest";

import { EDITOR_SCENE_LAYER } from "../../src/render/editorOverlay";
import { EffectPass } from "../../src/render/effectPass";
import type { SceneDepthPass } from "../../src/render/sceneDepthPass";

/** A pass over a renderer that draws nothing and logs whether each draw sees the preview scene. */
function loggedPass() {
  const log: string[] = [];
  const scene = new Scene();
  const effects = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
  scene.add(effects);
  const camera = new PerspectiveCamera();
  camera.layers.enable(EDITOR_SCENE_LAYER);
  const seen = (what: string): void => {
    log.push(`${what} ${camera.layers.isEnabled(EDITOR_SCENE_LAYER) ? "with" : "without"} scene`);
  };
  const renderer = {
    autoClear: true,
    shadowMap: { autoUpdate: true },
    capabilities: { isWebGL2: true },
    extensions: { has: () => true },
    clear: () => log.push("clear"),
    render: () => seen(effects.visible ? "effects" : "occluders"),
    getClearColor: (color: unknown) => color,
    getClearAlpha: () => 1,
    setClearColor: () => undefined,
    getDrawingBufferSize: (size: { set(x: number, y: number): unknown }) => size.set(2, 2),
    getRenderTarget: () => undefined,
    setRenderTarget: () => undefined,
    readRenderTargetPixels: () => undefined,
    getContext: () => ({ readPixels: () => undefined }),
  };
  const depthPass = { source: { effects }, update: () => seen("depth") };
  const pass = new EffectPass(renderer as never, scene, depthPass as unknown as SceneDepthPass);
  return { log, camera, pass };
}

describe("effect pass", () => {
  it("keeps the scene out of the depth the effects fade against unless it cuts them", () => {
    const { log, camera, pass } = loggedPass();
    pass.shoot(camera, { leftOut: [], cutByScene: false, normals: false });
    const take = ["clear", "effects without scene"];
    expect(log).toEqual(["depth without scene", ...take, ...take, "depth with scene"]);
  });

  it("draws the scene as an occluder of every take when it cuts the effects", () => {
    const { log, camera, pass } = loggedPass();
    pass.shoot(camera, { leftOut: [], cutByScene: true, normals: true });
    const take = ["clear", "occluders with scene", "effects without scene"];
    expect(log).toEqual(["depth with scene", ...take, ...take, ...take, "depth with scene"]);
  });
});

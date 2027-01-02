import { FXMeshMaterial } from "sparcoon/editor";
import type { ShaderMaterial } from "three";
import { describe, expect, it } from "vitest";

import { assembleRenderArtifact } from "../../src/engine/emit/assembleArtifacts";
import { FX_RENDER_LIGHTING_NODES } from "../../src/engine/nodes-std/index";
import { FXCompilerBaseline } from "../../src/engine/render/compiler/FXCompilerBaseline";
import { FXCompilerStandard } from "../../src/engine/render/compiler/FXCompilerStandard";
import { FX_MESH_TARGET } from "../../src/engine/render/target/FXParticleRenderTarget";
import { lightingPartShader } from "../../src/render/lightingShader";
import { bind, graphOf } from "../helpers/graphBuild";
import { fullRenderRegistry } from "../helpers/stdRegistry";

/** The fragment shader the runtime draws a mesh with, lit by `lighting` or not at all. */
function runtimeShader(
  compiler: FXCompilerBaseline | FXCompilerStandard,
  lighting: string | undefined,
): string {
  const registry = fullRenderRegistry();
  const node = registry.create(lighting ?? "constant", { type: "color", value: [1, 1, 1, 0.5] });
  const graph = graphOf(
    { drawn: node },
    [],
    [bind("albedo", "drawn", lighting === undefined ? "out" : "color")],
  );
  const render = assembleRenderArtifact(
    compiler.compile(graph, FX_MESH_TARGET),
    { type: "primitive", primitive: "plane" },
    [],
    "blending",
  );
  return (new FXMeshMaterial(render).buildThreeMaterial() as ShaderMaterial).fragmentShader;
}

describe.each([
  ["baseline", new FXCompilerBaseline()],
  ["standard", new FXCompilerStandard()],
] as const)("the parts of a runtime material's lighting (%s)", (_tier, compiler) => {
  it.each(FX_RENDER_LIGHTING_NODES.map(({ type }) => type))("hands over those of %s", (type) => {
    const shader = runtimeShader(compiler, type);
    const color = lightingPartShader(shader, "color") ?? "";
    expect(color).toMatch(/\) \{\n {2}return diffuseColor;\n\s*mediump vec3 viewNormal = /);

    const normals = lightingPartShader(shader, "normals") ?? "";
    const declared = normals.indexOf("vec3 fxHandedNormal = ");
    const handed = normals.indexOf("fxHandedNormal = normal;\n  return diffuseColor;");
    expect(declared).toBeGreaterThan(0);
    expect(handed).toBeGreaterThan(declared);
    expect(normals.lastIndexOf("gl_FragColor = vec4( ( fxHandedNormal")).toBeGreaterThan(
      normals.indexOf("gl_FragColor = fxOutputColor;"),
    );
  });

  it("leaves the color of an unlit one, and gives it a normal toward the camera", () => {
    const shader = runtimeShader(compiler, undefined);
    expect(lightingPartShader(shader, "color")).toBeUndefined();
    const normals = lightingPartShader(shader, "normals") ?? "";
    expect(normals.indexOf("vec3 fxHandedNormal = vec3( 0.0, 0.0, 1.0 );")).toBeLessThan(
      normals.indexOf("void main() {"),
    );
    expect(normals.match(/fxHandedNormal/g)).toHaveLength(2);
  });
});

import { describe, expect, it } from "vitest";

import { varyingDecls } from "../../src/engine/emit/artifactLiterals";
import type { FXCompiledShader } from "../../src/engine/render/compiler/FXCompiledShader";
import { FXCompilerBaseline } from "../../src/engine/render/compiler/FXCompilerBaseline";
import { FXCompilerStandard } from "../../src/engine/render/compiler/FXCompilerStandard";
import {
  buildParticleTarget,
  FX_PARTICLE_TARGET,
} from "../../src/engine/render/target/FXParticleRenderTarget";
import { bind, edge, graphOf } from "../helpers/graphBuild";
import { fullRenderRegistry } from "../helpers/stdRegistry";

const reg = fullRenderRegistry();

const COMPILERS = [
  ["baseline", new FXCompilerBaseline()],
  ["standard", new FXCompilerStandard()],
  ["standard, shared programs", new FXCompilerStandard("uniforms")],
] as const;

function fragmentOf(shader: FXCompiledShader): string {
  const { uniformDeclarations, body } = shader.color.fragment;
  return [...uniformDeclarations, ...body].join("\n");
}

describe.each(COMPILERS)("medium precision (%s)", (_tier, compiler) => {
  it("declares the color of a sprite sheet at medium and its coordinates at high", () => {
    const shader = compiler.compile(
      graphOf(
        {
          life: reg.create("life-ratio"),
          sheet: reg.create("animated-texture", { columns: 4, rows: 4 }),
          sprite: reg.create("texture", { name: "sheet" }),
        },
        [edge("life", "out", "sheet", "lifetimeRatio"), edge("sheet", "uvFrame", "sprite", "uv")],
        [bind("albedo", "sprite", "color")],
      ),
      FX_PARTICLE_TARGET,
    );
    const code = fragmentOf(shader);
    expect(code).toContain("uniform mediump sampler2D u_param_sheet;");
    expect(code).toMatch(/^mediump vec4 \w+ = fxSample_u_param_sheet\(/m);
    expect(code).toMatch(/^vec2 \w+ = .*p_uv/m);
    // The corner of the cell is carried to the coordinate.
    expect(varyingDecls(shader.color).map(({ type, precision }) => [type, precision])).toEqual([
      ["vec2", undefined],
    ]);
  });

  it("declares a carried color at medium, and nothing of the vertex stage", () => {
    const shader = compiler.compile(
      graphOf(
        {
          life: reg.create("life-ratio"),
          sprite: reg.create("texture", { name: "sheet" }),
          tint: reg.create("binary-op", { op: "multiply" }),
        },
        [edge("life", "out", "tint", "b"), edge("sprite", "color", "tint", "a")],
        [bind("albedo", "tint", "out")],
      ),
      FX_PARTICLE_TARGET,
    );
    expect(shader.color.varyings.length).toBeGreaterThan(0);
    for (const varying of varyingDecls(shader.color)) {
      expect(varying.precision).toBe("mediump");
    }
    expect(shader.color.vertex.body.join("\n")).not.toContain("mediump");
  });

  it("keeps a uniform both stages read at the precision of the vertex stage", () => {
    const value = { name: "size", type: "float", value: 2 };
    const shader = compiler.compile(
      graphOf(
        {
          size: reg.create("timeline-value", value),
          life: reg.create("life-ratio"),
          grown: reg.create("binary-op", { op: "multiply" }),
          scale: reg.create("compose-transform"),
          sprite: reg.create("texture", { name: "sheet" }),
          tint: reg.create("binary-op", { op: "multiply" }),
        },
        [
          edge("life", "out", "grown", "a"),
          edge("size", "out", "grown", "b"),
          edge("grown", "out", "scale", "scale"),
          edge("size", "out", "tint", "b"),
          edge("sprite", "color", "tint", "a"),
        ],
        [bind("albedo", "tint", "out"), bind("particleTransform", "scale", "out")],
      ),
      FX_PARTICLE_TARGET,
    );
    const declarations = [
      ...shader.color.vertex.uniformDeclarations,
      ...shader.color.fragment.uniformDeclarations,
    ].filter((declaration) => declaration.includes("u_param_size"));
    expect(new Set(declarations)).toEqual(new Set(["uniform float u_param_size;"]));
  });

  it("marks the shadow program by the color slot its alpha comes from", () => {
    const shader = compiler.compile(
      graphOf(
        { sprite: reg.create("texture", { name: "sheet" }) },
        [],
        [bind("albedo", "sprite", "color")],
      ),
      buildParticleTarget([], true),
    );
    expect(shader.shadow?.fragment.uniformDeclarations).toEqual([
      "uniform mediump sampler2D u_param_sheet;",
    ]);
  });
});

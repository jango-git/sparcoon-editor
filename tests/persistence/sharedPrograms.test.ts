import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { EditorGraph } from "../../src/domain/graphModel";
import { evaluateConstants } from "../../src/engine/core/codegen/evaluateConstants.Internal";
import { FXProgramConstants } from "../../src/engine/core/codegen/programConstants.Internal";
import {
  add,
  authoredLit,
  createBuilders,
  lit,
  litVec,
  mul,
  ramp,
  ref,
} from "../../src/engine/core/ir/FXExprBuilder";
import { FX_FUNCTIONS, signaturesFrom } from "../../src/engine/core/ir/FXFunctions.Internal";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";
import type { SourceState } from "../../src/model/editorState";
import {
  compileProject,
  type EmitterIR,
  projectUniformUsage,
} from "../../src/persistence/exportCompile";
import { emitProjectModule } from "../../src/persistence/exportTypeScript";
import { loadedProject } from "../helpers/loadedProject";
import { createTestState } from "../helpers/testDocument";

const FLOAT = FX_VALUE_TYPES.float;
const builders = createBuilders(signaturesFrom(FX_FUNCTIONS));

async function preset(fileName: string): Promise<SourceState> {
  const url = new URL(`../../src/persistence/presets/${fileName}`, import.meta.url);
  const source = await loadedProject(readFileSync(url, "utf8"));
  if (source === undefined) {
    throw new Error(`${fileName} did not load`);
  }
  return source;
}

/** `source` with every number of its remap nodes moved by `shift`: the same graphs otherwise. */
function withRemapsShifted(source: SourceState, shift: number): SourceState {
  const shifted = (graph: EditorGraph): EditorGraph => ({
    ...graph,
    nodes: Object.fromEntries(
      Object.entries(graph.nodes).map(([id, node]) => [
        id,
        node.type === "remap"
          ? {
              ...node,
              parameters: Object.fromEntries(
                Object.entries(node.parameters).map(([key, value]) => [
                  key,
                  typeof value === "number" ? value + shift : value,
                ]),
              ),
            }
          : node,
      ]),
    ),
  });
  const emitters = source.scene.emitters.map((emitter) => ({
    ...emitter,
    renderGraph: shifted(emitter.renderGraph),
    behaviorGraph: shifted(emitter.behaviorGraph),
  }));
  return { ...source, scene: { ...source.scene, emitters } };
}

/** The Standard tier's shader code of an emitter: what the runtime shares programs by. */
function standardCode(ir: EmitterIR): string {
  const { color, shadow } = ir.shaders.standard;
  return JSON.stringify([color, shadow, ir.gpuProgram?.vertexLines]);
}

function sharedIRs(source: SourceState): readonly EmitterIR[] {
  return compileProject({ ...source, sharedPrograms: true }).emitters.map(({ ir }) => ir);
}

describe("shared programs", () => {
  it("leaves the Baseline tier and the CPU simulation as they are", async () => {
    const source = await preset("campfire.json");
    const inCode = compileProject(source).emitters;
    sharedIRs(source).forEach((ir, index) => {
      expect(ir.shaders.baseline).toEqual(inCode[index]?.ir.shaders.baseline);
      expect(ir.kernel.update.preLoop).toEqual(inCode[index]?.ir.kernel.update.preLoop);
      expect(ir.kernel.update.body).toEqual(inCode[index]?.ir.kernel.update.body);
    });
  });

  it("gives emitters that differ only in their numbers the same Standard code", async () => {
    const source = await preset("campfire.json");
    const shifted = withRemapsShifted(source, 0.125);
    const codes = sharedIRs(source).map(standardCode);
    expect(sharedIRs(shifted).map(standardCode)).toEqual(codes);
    expect(compileProject(shifted).emitters.map(({ ir }) => standardCode(ir))).not.toEqual(
      compileProject(source).emitters.map(({ ir }) => standardCode(ir)),
    );
  });

  it("writes the arrays a program reads into the module", async () => {
    const source = { ...(await preset("campfire.json")), sharedPrograms: true as const };
    const text = emitProjectModule(source);
    const declared = [...text.matchAll(/uniform (?:mediump )?vec4 (_[NMR]\w*)\[(\d+)\]/g)];
    expect(declared.length).toBeGreaterThan(0);
    for (const [, name = ""] of declared) {
      expect(text).toMatch(new RegExp(`"${name}": \\{`));
    }
  });

  it("reports the fullest program's uniform vectors and whose it is", async () => {
    const source = await preset("campfire.json");
    const usage = projectUniformUsage(compileProject({ ...source, sharedPrograms: true }));
    expect(source.scene.emitters.map((emitter) => emitter.name)).toContain(usage?.owner);
    expect(usage?.used).toBeLessThanOrEqual(usage?.limit ?? 0);
  });

  it("keeps the numbers in the code unless the project asks otherwise", () => {
    expect(emitProjectModule(createTestState().source)).not.toMatch(/vec4 _[NMR]\w*\[/);
  });
});

describe("FXProgramConstants", () => {
  const input = ref("targetInput", "t", FLOAT);

  it("folds a constant expression into one number and leaves the node's own constants", () => {
    const constants = new FXProgramConstants("V");
    const value = add(mul(input, lit(7)), mul(authoredLit(3), lit(2)));
    const [local] = constants.take([{ name: "a", type: FLOAT, expr: value }], ["a"]);
    expect(constants.stored.arrays).toEqual([{ name: "_NV", length: 1, values: [6, 0, 0, 0] }]);
    expect(JSON.stringify(local.expr)).toContain('"values":[7]');
  });

  it("packs by structure, so a zero or a one takes a place like any number", () => {
    const codeOf = (a: number, b: number): string => {
      const constants = new FXProgramConstants("V");
      const expr = add(mul(input, authoredLit(a)), authoredLit(b));
      return JSON.stringify(constants.take([{ name: "a", type: FLOAT, expr }], ["a"]));
    };
    expect(codeOf(0, 1)).toBe(codeOf(0.3, 12));
  });

  it("drops a local no code reads any more", () => {
    const constants = new FXProgramConstants("V");
    const kept = constants.take(
      [
        { name: "a", type: FLOAT, expr: authoredLit(2) },
        { name: "b", type: FLOAT, expr: mul(ref("local", "a", FLOAT), lit(3)) },
        { name: "unread", type: FLOAT, expr: authoredLit(9) },
      ],
      ["b"],
    );
    expect(kept.map((local) => local.name)).toEqual(["b"]);
    expect(constants.stored.arrays[0]?.values).toEqual([6, 0, 0, 0]);
  });

  it("puts a ramp's pieces in an array as long as alike ramps', lines and cubics in one form", () => {
    const codeOf = (
      count: number,
      degree: number,
    ): { code: string; length?: number | undefined } => {
      const constants = new FXProgramConstants("V");
      const pieces = Array.from({ length: count }, (_, index) => ({
        position: index / count,
        inverseSpan: count,
        coefficients: Array.from({ length: degree }, () => [1]),
      }));
      const locals = [{ name: "a", type: FLOAT, expr: ramp(input, [5], pieces) }];
      const [local] = constants.take(locals, ["a"]);
      const code = local.expr.kind === "raw" ? local.expr.code : "";
      return { code, length: constants.stored.arrays.find(({ name }) => name === "_RV")?.length };
    };
    const { code, length } = codeOf(3, 3);
    expect(length).toBe(32);
    expect(codeOf(12, 1)).toEqual({ code, length });
  });

  it("stores the value each piece starts from", () => {
    const constants = new FXProgramConstants("V");
    const pieces = [
      { position: 0, inverseSpan: 2, coefficients: [[1], [2], [-1]] },
      { position: 0.5, inverseSpan: 2, coefficients: [[-3]] },
    ];
    constants.take([{ name: "a", type: FLOAT, expr: ramp(input, [5], pieces) }], ["a"]);
    const values = constants.stored.arrays.find(({ name }) => name === "_RV")?.values.slice(0, 16);
    expect(values).toEqual([0, 2, 1, 2, -1, 5, 0, 0, 0.5, 2, -3, 0, 0, 7, 0, 0]);
  });

  it("computes what the shader would have", () => {
    const locals = [{ name: "a", expr: litVec(3, 4) }];
    const vector = ref("local", "a", FX_VALUE_TYPES.vec2);
    expect(evaluateConstants(locals, [builders.call("length", vector), vector])).toEqual([
      [5],
      [3, 4],
    ]);
  });
});

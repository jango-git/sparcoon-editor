import { describe, expect, it } from "vitest";

import {
  type LibraryAssets,
  missingAssetErrors,
  NO_LIBRARY_ASSETS,
} from "../../src/domain/assetChecks";
import { bind, graphOf } from "../helpers/graphBuild";
import { fullBehaviorRegistry } from "../helpers/stdRegistry";

const reg = fullBehaviorRegistry();

const LIBRARY: LibraryAssets = {
  ...NO_LIBRARY_ASSETS,
  mesh: new Map([["rock", new Map([["uv", 2]])]]),
};

/** The errors of a graph placing particles on `mesh`, with `attributes` declared on its node. */
function errorsWith(mesh: string, attributes: readonly unknown[]) {
  const graph = graphOf(
    { point: reg.create("random-mesh-point", { mesh, attributes }) },
    [],
    [bind("position", "point", "position", "spawn")],
  );
  return missingAssetErrors(graph, LIBRARY).map(({ code, params, nodeId }) => ({
    code,
    params,
    nodeId,
  }));
}

describe("missingAssetErrors", () => {
  it("accepts a mesh of the library with every attribute declared, or a wider one", () => {
    expect(errorsWith("rock", [{ name: "uv", type: "vec2" }])).toEqual([]);
    expect(errorsWith("rock", [{ name: "uv", type: "float" }])).toEqual([]);
  });

  it("names a mesh the library lacks once, whatever is declared", () => {
    expect(errorsWith("stone", [{ name: "uv", type: "vec2" }])).toEqual([
      { code: "missing-mesh-asset", params: { name: "stone" }, nodeId: "point" },
    ]);
  });

  it("names the attributes the mesh lacks or has with fewer components", () => {
    expect(
      errorsWith("rock", [
        { name: "_wave", type: "float" },
        { name: "uv", type: "vec3" },
      ]),
    ).toEqual([
      {
        code: "missing-vertex-attribute",
        params: { mesh: "rock", name: "_wave" },
        nodeId: "point",
      },
      {
        code: "narrow-vertex-attribute",
        params: { mesh: "rock", name: "uv", size: 2, type: "vec3" },
        nodeId: "point",
      },
    ]);
  });
});

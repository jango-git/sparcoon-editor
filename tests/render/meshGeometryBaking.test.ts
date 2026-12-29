import {
  BufferAttribute,
  BufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  type Mesh,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { offeredVertexAttributes } from "../../src/model/assets";
import {
  bakeGeometryArrays,
  buildGeometryFromArrays,
  encodeMeshGlb,
} from "../../src/render/meshGeometryBaking";

/** A unit-square (2 triangles), non-interleaved position/normal/uv + index. */
function planeGeometry(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3),
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3),
  );
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

describe("bakeGeometryArrays / buildGeometryFromArrays", () => {
  it("round-trips position/normal/uv/index", () => {
    const baked = bakeGeometryArrays(planeGeometry());
    expect(Array.from(baked.position)).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    expect(Array.from(baked.normal)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(Array.from(baked.uv ?? [])).toEqual([0, 0, 1, 0, 1, 1, 0, 1]);
    expect(Array.from(baked.index)).toEqual([0, 1, 2, 0, 2, 3]);

    const rebuilt = buildGeometryFromArrays(baked);
    expect(Array.from(rebuilt.getAttribute("position").array)).toEqual(Array.from(baked.position));
    expect(rebuilt.getIndex()?.count).toBe(6);
  });

  it("reads correct per-vertex values from an interleaved attribute, not the raw shared buffer", () => {
    // Real-world GLB exports commonly interleave position+normal+uv into one buffer (GLTFLoader
    // then produces InterleavedBufferAttribute for each) - reading `.array` directly would return
    // the whole interleaved buffer instead of just this attribute's own components.
    const stride = 8; // position(3) + normal(3) + uv(2)
    // 0.5/0.25 fractions are exact in float32, unlike 0.1/0.3 - keeps the assertion free of
    // precision-rounding noise unrelated to what this test checks.
    const interleaved = new InterleavedBuffer(
      new Float32Array([
        // vertex 0: position, normal, uv
        1, 2, 3, 0, 1, 0, 0.5, 0.25,
        // vertex 1
        4, 5, 6, 0, 1, 0, 0.75, 1,
      ]),
      stride,
    );
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new InterleavedBufferAttribute(interleaved, 3, 0));
    geometry.setAttribute("normal", new InterleavedBufferAttribute(interleaved, 3, 3));
    geometry.setAttribute("uv", new InterleavedBufferAttribute(interleaved, 2, 6));

    const baked = bakeGeometryArrays(geometry);
    expect(Array.from(baked.position)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(Array.from(baked.normal)).toEqual([0, 1, 0, 0, 1, 0]);
    expect(Array.from(baked.uv ?? [])).toEqual([0.5, 0.25, 0.75, 1]);
  });

  it("computes normals when the source geometry has none", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    );
    geometry.setIndex([0, 1, 2]);

    const baked = bakeGeometryArrays(geometry);
    expect(baked.normal).toHaveLength(9);
    expect(baked.normal.some((component) => component !== 0)).toBe(true);
  });

  it("keeps no uv of a source geometry without one", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    );
    geometry.setAttribute(
      "normal",
      new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3),
    );
    geometry.setIndex([0, 1, 2]);

    const baked = bakeGeometryArrays(geometry);
    expect(baked).not.toHaveProperty("uv");
    expect(buildGeometryFromArrays(baked).hasAttribute("uv")).toBe(false);
  });

  it("synthesizes a sequential index for a non-indexed geometry", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    );
    geometry.setAttribute(
      "normal",
      new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3),
    );

    const baked = bakeGeometryArrays(geometry);
    expect(Array.from(baked.index)).toEqual([0, 1, 2]);
  });
});

describe("vertex attributes beyond position, normal and uv", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** {@link planeGeometry} with a byte color, a second uv and a mask of the author's own. */
  function paintedPlane(): BufferGeometry {
    const geometry = planeGeometry();
    geometry.setAttribute(
      "color",
      new BufferAttribute(new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]), 3, true),
    );
    geometry.setAttribute(
      "uv1",
      new BufferAttribute(new Float32Array([0, 0, 2, 0, 2, 2, 0, 2]), 2),
    );
    geometry.setAttribute("_mask", new BufferAttribute(new Float32Array([0, 0.25, 0.5, 1]), 1));
    return geometry;
  }

  it("are kept by name as the numbers a shader reads, and built back", () => {
    const baked = bakeGeometryArrays(paintedPlane());
    expect(offeredVertexAttributes(baked)).toEqual([
      { name: "uv", type: "vec2" },
      { name: "color", type: "vec3" },
      { name: "uv1", type: "vec2" },
      { name: "_mask", type: "float" },
    ]);
    const rebuilt = buildGeometryFromArrays(baked);
    expect([...rebuilt.getAttribute("color").array]).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
    expect([...rebuilt.getAttribute("_mask").array]).toEqual([0, 0.25, 0.5, 1]);
  });

  it("keep their names through a GLB", async () => {
    /** The part of a browser's FileReader three's exporter uses. */
    class BlobReader {
      public result: ArrayBuffer | undefined;
      public onloadend: (() => void) | undefined;
      public readAsArrayBuffer(blob: Blob): void {
        void blob.arrayBuffer().then((bytes) => {
          this.result = bytes;
          this.onloadend?.();
        });
      }
    }
    vi.stubGlobal("FileReader", BlobReader);
    const glb = await encodeMeshGlb(bakeGeometryArrays(paintedPlane()));
    const { scene } = await new GLTFLoader().parseAsync(glb, "");
    const { geometry } = scene.children[0] as Mesh;
    expect(Object.keys(geometry.attributes).sort()).toEqual(
      ["_mask", "color", "normal", "position", "uv", "uv1"].sort(),
    );
    expect([...geometry.getAttribute("_mask").array]).toEqual([0, 0.25, 0.5, 1]);
  });
});

/**
 * Where an imported particle is born and which way it starts moving: the emission shape of its
 * system as nodes, in the system's own space.
 */

import { type GraphBuilder, type InputValue, socket } from "./graphBuilder";
import type { Note } from "./graphValues";
import type { ShapeModule } from "./particleModel";

export interface ShapeOutput {
  /** Where a particle is born, in the system's own space. */
  readonly position: InputValue;
  /** The unit direction it starts moving in, in the system's own space. */
  readonly direction: InputValue;
}

/** A particle's birth point and start direction on `shape`, which opens along -Z. */
export function shapeOf(
  builder: GraphBuilder,
  shape: ShapeModule | undefined,
  note: Note,
): ShapeOutput {
  if (shape === undefined) {
    return { position: [0, 0, 0], direction: [0, 0, -1] };
  }
  const local = shapeLocal(builder, shape, note);
  const outward = (point: InputValue): InputValue =>
    builder.value("unary-op", { x: point }, { op: "normalize" });
  let direction = local.direction ?? outward(local.position);
  if (shape.sphericalDirection > 0) {
    direction = outward(
      builder.value("mix", {
        a: direction,
        b: outward(local.position),
        t: shape.sphericalDirection,
      }),
    );
  }
  if (shape.randomDirection > 0) {
    direction = outward(
      builder.value("mix", {
        a: direction,
        b: builder.value("random-sphere-point", { radius: 1 }, { surfaceOnly: true }, "position"),
        t: shape.randomDirection,
      }),
    );
  }
  if (shape.arc < Math.PI * 2 - 1e-3) {
    note("Shape: an arc below 360 degrees read as the whole circle");
  }
  return placedShape(builder, shape, { position: local.position, direction });
}

/** The shape's point in its own space, and its direction when that is not straight outward. */
function shapeLocal(
  builder: GraphBuilder,
  shape: ShapeModule,
  note: Note,
): { readonly position: InputValue; readonly direction: InputValue | undefined } {
  const radius = shape.radius;
  const inner = radius * (1 - Math.min(1, Math.max(0, shape.radiusThickness)));
  const fillsVolume = ["sphere", "hemisphere", "donut"].includes(shape.kind);
  if (fillsVolume && shape.radiusThickness > 0 && shape.radiusThickness < 1) {
    note("Shape: a Radius Thickness between 0 and 1 read as the whole volume");
  }
  const [scaleX, scaleY, scaleZ] = shape.transform.scale;
  switch (shape.kind) {
    case "sphere":
      return {
        position: builder.value(
          "random-sphere-point",
          { radius },
          { surfaceOnly: shape.radiusThickness === 0 },
          "position",
        ),
        direction: undefined,
      };
    case "hemisphere": {
      const point = builder.add(
        "random-sphere-point",
        { radius },
        { surfaceOnly: shape.radiusThickness === 0 },
      );
      const parts = builder.add("split", { v: socket(point, "position") });
      const depth = builder.value("unary-op", { x: socket(parts, "z") }, { op: "abs" });
      return {
        position: builder.value(
          "combine",
          {
            x: socket(parts, "x"),
            y: socket(parts, "y"),
            z: builder.value("unary-op", { x: depth }, { op: "negate" }),
          },
          { type: "vec3" },
        ),
        direction: undefined,
      };
    }
    case "cone":
    case "coneVolume": {
      const disc = builder.value(
        "random-disc-point",
        { innerRadius: inner, outerRadius: radius },
        { axis: "z" },
        "position",
      );
      const spread = Math.tan(Math.min(shape.angle, Math.PI / 2 - 1e-3));
      const direction =
        radius > 1e-4
          ? builder.value(
              "unary-op",
              {
                x: builder.value(
                  "binary-op",
                  {
                    a: builder.value(
                      "binary-op",
                      { a: disc, b: [spread / radius, spread / radius, 0] },
                      { op: "multiply" },
                    ),
                    b: [0, 0, -1],
                  },
                  { op: "add" },
                ),
              },
              { op: "normalize" },
            )
          : builder.value(
              "firework",
              { strength: 1, axis: [0, 0, -1], angle: shape.angle },
              {},
              "velocity",
            );
      if (shape.kind === "cone") {
        return { position: disc, direction };
      }
      return {
        position: builder.value("add-scaled-vector", {
          a: disc,
          b: direction,
          scale: builder.value("random", { min: 0, max: shape.length }),
        }),
        direction,
      };
    }
    case "box":
    case "boxShell":
    case "boxEdge":
      if (shape.kind === "boxEdge") {
        note("Shape: a box's edges read as its surface");
      }
      return {
        position: builder.value(
          "random-box-point",
          { size: [scaleX, scaleY, scaleZ] },
          { surfaceOnly: shape.kind !== "box" },
          "position",
        ),
        direction: [0, 0, -1],
      };
    case "circle":
      return {
        position: builder.value(
          "random-disc-point",
          { innerRadius: inner, outerRadius: radius },
          { axis: "z" },
          "position",
        ),
        direction: undefined,
      };
    case "edge":
      return {
        position: builder.value("random-box-point", { size: [radius * 2, 0, 0] }, {}, "position"),
        direction: [0, 1, 0],
      };
    case "rectangle":
      return {
        position: builder.value("random-box-point", { size: [scaleX, scaleY, 0] }, {}, "position"),
        direction: [0, 0, -1],
      };
    case "donut":
      return {
        position: builder.value(
          "random-torus-point",
          { major: radius, minor: shape.donutRadius },
          { axis: "z" },
          "position",
        ),
        direction: undefined,
      };
    case "mesh":
      note("Shape: a mesh read as a sphere");
      return {
        position: builder.value("random-sphere-point", { radius }, {}, "position"),
        direction: undefined,
      };
  }
}

/** `local` moved by the shape's own offset, rotation and (but for boxes) scale. */
function placedShape(builder: GraphBuilder, shape: ShapeModule, local: ShapeOutput): ShapeOutput {
  const { position, rotation, scale } = shape.transform;
  const sized = shape.kind.startsWith("box") || shape.kind === "rectangle";
  let point = local.position;
  if (!sized && scale.some((value) => Math.abs(value - 1) > 1e-6)) {
    point = builder.value("binary-op", { a: point, b: [...scale] }, { op: "multiply" });
  }
  let direction = local.direction;
  const angle = 2 * Math.acos(Math.min(1, Math.abs(rotation[3])));
  if (angle > 1e-4) {
    const sign = rotation[3] < 0 ? -1 : 1;
    const length = Math.hypot(rotation[0], rotation[1], rotation[2]);
    const turn = builder.value("rotation-matrix", {
      axis: [
        (sign * rotation[0]) / length,
        (sign * rotation[1]) / length,
        (sign * rotation[2]) / length,
      ],
      angle,
    });
    point = builder.value("transform-direction", { m: turn, v: point });
    direction = builder.value("transform-direction", { m: turn, v: direction });
  }
  if (position.some((value) => Math.abs(value) > 1e-6)) {
    point = builder.value("binary-op", { a: point, b: [...position] }, { op: "add" });
  }
  return { position: point, direction };
}

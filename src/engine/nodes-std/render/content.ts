import type { FXExpr } from "../../core/ir/FXExpr";
import type { FXNodeDefinition } from "../../core/nodes/defineNode";
import type { FXExprBuilderApi } from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import type { FXParamSpec } from "../../core/nodes/FXParamSpec";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";

/**
 * Standard-library render content nodes (fixed-socket, fragment): UV transforms and a rim/edge
 * factor. Heavy GLSL with no IR form (the `mat2` rotation, the flipbook frame math) stays `raw`.
 */

const FLOAT = FX_VALUE_TYPES.float;
const VEC2 = FX_VALUE_TYPES.vec2;
const VEC3 = FX_VALUE_TYPES.vec3;

/** Four trig calls, the mat2*vec2 rotation and the center offset. */
const ROTATE_UV_OPERATIONS = 14;

/** Rotates UVs about their center (0.5, 0.5) by a live angle (radians). */
export const fxRotateUV = defineNode({
  type: "rotate-uv",
  domain: "render",
  stage: "fragment",
  category: "uv",
  inputs: {
    uv: { type: "vec2", default: { targetInput: "p_uv" } },
    angle: { type: "float", value: 0, step: 0.05 },
  },
  outputs: { uv: { type: "vec2" } },
  params: {},
  build: ({ inputs, fn }) => ({
    // mat2(cos, sin, -sin, cos) is column-major for [[cos,-sin],[sin,cos]]; the mat2
    // constructor has no IR form, so it stays a raw GLSL expression.
    uv: fn.pureRaw(
      VEC2,
      "glsl",
      "(mat2(cos($0), sin($0), -sin($0), cos($0)) * ($1 - 0.5) + 0.5)",
      ROTATE_UV_OPERATIONS,
      inputs["angle"],
      inputs["uv"],
    ),
  }),
});

/** Tiles/offsets UVs, `uv = uv * tiles + offset`. */
export const fxTileUV = defineNode({
  type: "tile-uv",
  domain: "render",
  stage: "fragment",
  category: "uv",
  inputs: {
    uv: { type: "vec2", default: { targetInput: "p_uv" } },
    tiles: { type: "vec2", value: [2, 2] },
    offset: { type: "vec2", value: [0, 0] },
  },
  outputs: { uv: { type: "vec2" } },
  params: {},
  build: ({ inputs, fn }) => ({
    uv: fn.add(fn.mul(inputs["uv"], inputs["tiles"]), inputs["offset"]),
  }),
});

/**
 * Flow-map UV drift: moves a texture's content along `flow` (a UV-space direction per fragment - a
 * decoded flow texture, a noise field, a formula such as a swirl's tangent) without the endless
 * stretch of a plain scroll. Two phases half a cycle apart each drift up to `strength` along the
 * flow, `speed` cycles a second, and snap back; `blend` is `uvB`'s weight, 1 exactly when `uvA`
 * snaps and 0 when `uvB` does, so a snap is never seen. Sample one texture at `uvA` and at `uvB`
 * and mix the two by `blend`. `time` is the scene clock unless wired (a particle's age, say).
 */
export const fxFlowUV = defineNode({
  type: "flow-uv",
  domain: "render",
  stage: "fragment",
  category: "uv",
  inputs: {
    uv: { type: "vec2", default: { targetInput: "p_uv" } },
    flow: { type: "vec2", value: [1, 0] },
    time: { type: "float", default: { targetInput: "u_time" } },
    speed: { type: "float", value: 1, step: 0.05 },
    strength: { type: "float", value: 0.25, step: 0.01 },
  },
  outputs: {
    uvA: { type: "vec2" },
    uvB: { type: "vec2" },
    blend: { type: "float" },
  },
  params: {},
  build: ({ inputs, local, fn }) => {
    const phaseA = local("fl_phase", fn.call("fract", fn.mul(inputs["time"], inputs["speed"])));
    const phaseB = fn.call("fract", fn.add(phaseA, fn.lit(0.5)));
    const drift = (phase: FXExpr): FXExpr =>
      fn.sub(inputs["uv"], fn.mul(inputs["flow"], fn.mul(phase, inputs["strength"])));
    return {
      uvA: drift(phaseA),
      uvB: drift(phaseB),
      blend: fn.call("abs", fn.sub(fn.lit(1), fn.mul(fn.lit(2), phaseA))),
    };
  },
});

/**
 * Polar UVs about `center`: `uv.x = atan2(d.y, d.x) / (2 * pi) + 0.5` (angle, 0..1 counterclockwise
 * from the -x seam), `uv.y = 2 * length(d)` (radius, 1 at the quad's edge), with `d = uv - center`.
 */
export const fxPolarUV = defineNode({
  type: "polar-uv",
  domain: "render",
  stage: "fragment",
  category: "uv",
  inputs: {
    uv: { type: "vec2", default: { targetInput: "p_uv" } },
    center: { type: "vec2", value: [0.5, 0.5] },
  },
  outputs: { uv: { type: "vec2" } },
  params: {},
  build: ({ inputs, local, fn }) => {
    const offset = local("pl_d", fn.sub(inputs["uv"], inputs["center"]));
    const angle = fn.call("atan2", fn.swizzle(offset, "y"), fn.swizzle(offset, "x"));
    return {
      uv: fn.construct(
        VEC2,
        fn.add(fn.div(angle, fn.lit(2 * Math.PI)), fn.lit(0.5)),
        fn.mul(fn.call("length", offset), fn.lit(2)),
      ),
    };
  },
});

/**
 * How {@link fxAnimatedTexture} reads its ratio: once through by default - [0, 1] plays the sheet
 * first cell to last and holds the last (what a lifetime ratio means: a particle ends on its last
 * frame, never fading back into the first). `loop` instead `fract`-wraps any float to cycle the
 * sheet, with `current` wrapping past the last cell to the first so the fade stays continuous
 * across the seam.
 */
const FLIPBOOK_LOOP_PARAM = {
  kind: "structural",
  type: "flag",
  default: false,
} as const satisfies FXParamSpec;

/** The sheet's frame count: `frames` when set (above 0), else every cell of the grid. */
function sheetFrames(fn: FXExprBuilderApi, frames: FXExpr, columns: FXExpr, rows: FXExpr): FXExpr {
  return fn.pureRaw(
    FLOAT,
    "glsl",
    "($0 > 0.5 ? floor($0 + 0.5) : $1 * $2)",
    4,
    frames,
    columns,
    rows,
  );
}

/** The frame info once through: clamp, scale, floor and the next frame. */
const FRAME_ONCE_OPERATIONS = 8;

/** The frame info looping: fract, scale, floor and the wrap of both frames. */
const FRAME_LOOP_OPERATIONS = 10;

/** One `fxFlipbookFrameUV` call: the row (add, divide, floor) and column (multiply, subtract) of
 *  the cell, and the two components of its UV. */
const FLIPBOOK_FRAME_UV_OPERATIONS = 14;

/** The `frames` input both flipbook nodes share: how many cells the sheet uses, 0 = all of them. */
const FRAMES_INPUT = { type: "float", value: 0, min: 0, max: 4096, step: 1 } as const;

/**
 * Sprite-sheet flipbook sampler with inter-frame blending: maps `lifetimeRatio` over the sheet's
 * `frames` (every cell when 0) to the UV of the frame the playhead is on (`uvFrame`), of the one
 * after it (`uvNext`), and how far between (`factor`) - once through or looping (see
 * {@link FLIPBOOK_LOOP_PARAM}). Mix `uvFrame`'s sample to `uvNext`'s by `factor` to cross-fade.
 */
export const fxAnimatedTexture = defineNode({
  type: "animated-texture",
  domain: "render",
  stage: "fragment",
  category: "uv",
  inputs: {
    uv: { type: "vec2", default: { targetInput: "p_uv" } },
    lifetimeRatio: { type: "float", value: 0, step: 0.01 },
    columns: { type: "float", value: 1, min: 1, max: 64, step: 1 },
    rows: { type: "float", value: 1, min: 1, max: 64, step: 1 },
    frames: FRAMES_INPUT,
  },
  outputs: {
    uvFrame: { type: "vec2" },
    uvNext: { type: "vec2" },
    factor: { type: "float" },
  },
  params: { loop: FLIPBOOK_LOOP_PARAM },
  build: ({ inputs, params, emitHelper, local, fn }) => {
    const frameFunction = params.loop ? "fxAnimatedFrameLoop" : "fxAnimatedFrameOnce";
    emitHelper(params.loop ? "FX_GLSL_FLIPBOOK_FRAME_LOOP" : "FX_GLSL_FLIPBOOK_FRAME_ONCE");
    emitHelper("FX_GLSL_FLIPBOOK_FRAME_UV");
    const frameInfo = local(
      "at_frame",
      fn.pureRaw(
        VEC3,
        "glsl",
        `${frameFunction}($0, $1)`,
        params.loop ? FRAME_LOOP_OPERATIONS : FRAME_ONCE_OPERATIONS,
        inputs["lifetimeRatio"],
        sheetFrames(fn, inputs["frames"], inputs["columns"], inputs["rows"]),
      ),
    );
    // frameInfo is $0: its .x (this frame) / .y (the next) channel feeds the frame index.
    const frameUV = (channel: "x" | "y"): FXExpr =>
      fn.pureRaw(
        VEC2,
        "glsl",
        `fxFlipbookFrameUV($1, $0.${channel}, $2, $3)`,
        FLIPBOOK_FRAME_UV_OPERATIONS,
        frameInfo,
        inputs["uv"],
        inputs["columns"],
        inputs["rows"],
      );
    return {
      uvFrame: frameUV("x"),
      uvNext: frameUV("y"),
      factor: fn.pureRaw(FLOAT, "glsl", "$0.z", 0, frameInfo),
    };
  },
});

/** How a motion image packs a vector: the byte for no motion, and how far from it the longest is. */
export const FX_MOTION_PACKING = { still: 128, reach: 127 } as const;

/**
 * Moves the two UVs of {@link fxAnimatedTexture} along the motion between its frames, so the content
 * goes from one frame to the next where a plain cross-fade shows both. `motion` is the sheet's motion
 * image sampled at `uvFrame`, and `strength` its longest vector, in percent of the sheet's side.
 * Sample the sheet at both outputs and mix the two by the same `factor`.
 */
export const fxMotionUV = defineNode({
  type: "motion-uv",
  domain: "render",
  stage: "fragment",
  category: "uv",
  inputs: {
    uvFrame: { type: "vec2", required: true, value: [0, 0] },
    uvNext: { type: "vec2", required: true, value: [0, 0] },
    factor: { type: "float", required: true, value: 0, min: 0, max: 1, step: 0.01 },
    // Packed vectors, not a color to pick: the default is no motion.
    motion: {
      type: "vec4",
      required: true,
      value: [FX_MOTION_PACKING.still / 255, FX_MOTION_PACKING.still / 255, 0, 1],
    },
    strength: { type: "float", value: 1, min: 0, max: 100, step: 0.01 },
  },
  outputs: {
    uvFrame: { type: "vec2" },
    uvNext: { type: "vec2" },
  },
  params: {},
  build: ({ inputs, local, fn }) => {
    const share = fn.sub(
      fn.mul(fn.swizzle(inputs["motion"], "xy"), fn.lit(255 / FX_MOTION_PACKING.reach)),
      fn.lit(FX_MOTION_PACKING.still / FX_MOTION_PACKING.reach),
    );
    const way = local("mu_way", fn.mul(share, fn.mul(inputs["strength"], fn.lit(0.01))));
    const passed = local("mu_passed", fn.mul(way, inputs["factor"]));
    return {
      uvFrame: fn.sub(inputs["uvFrame"], passed),
      uvNext: fn.add(inputs["uvNext"], fn.sub(way, passed)),
    };
  },
});

/**
 * One cell of a sprite sheet by its number: `frame` (any float: rounded down, then wrapped round
 * the sheet's `frames`, every cell when 0) to that cell's UV - no cross-fade, so a frame never
 * smears into its neighbour. For picking frames by hand: a random one per particle, one stepped at
 * a rate of its own, one per state.
 */
export const fxFlipbookFrame = defineNode({
  type: "flipbook-frame",
  domain: "render",
  stage: "fragment",
  category: "uv",
  inputs: {
    uv: { type: "vec2", default: { targetInput: "p_uv" } },
    frame: { type: "float", value: 0, step: 1 },
    columns: { type: "float", value: 1, min: 1, max: 64, step: 1 },
    rows: { type: "float", value: 1, min: 1, max: 64, step: 1 },
    frames: FRAMES_INPUT,
  },
  outputs: { uv: { type: "vec2" } },
  params: {},
  build: ({ inputs, emitHelper, local, fn }) => {
    emitHelper("FX_GLSL_FLIPBOOK_FRAME_UV");
    const total = local(
      "fb_frames",
      sheetFrames(fn, inputs["frames"], inputs["columns"], inputs["rows"]),
    );
    // Wrapped as the column is (see FX_GLSL_FLIPBOOK_FRAME_UV), not by `mod`, which may land on `total`
    const cell = fn.pureRaw(
      FLOAT,
      "glsl",
      "(floor($0) - $1 * floor((floor($0) + 0.5) / $1))",
      7,
      inputs["frame"],
      total,
    );
    return {
      uv: fn.pureRaw(
        VEC2,
        "glsl",
        "fxFlipbookFrameUV($0, $1, $2, $3)",
        FLIPBOOK_FRAME_UV_OPERATIONS,
        inputs["uv"],
        cell,
        inputs["columns"],
        inputs["rows"],
      ),
    };
  },
});

/** Camera-correct rim/edge factor, `pow(1 - saturate(dot(N, V)), power)`, with V the world-space
 *  view direction. Works for any camera since normals are world-space. */
export const fxFresnel = defineNode({
  type: "fresnel",
  domain: "render",
  stage: "fragment",
  category: "mask",
  inputs: {
    // [0,0,1] matches transform-direction's default: a "facing forward" placeholder normal.
    normal: { type: "vec3", required: true, value: [0, 0, 1] },
    power: { type: "float", value: 3, min: 0, max: 16, step: 0.1 },
  },
  outputs: { out: { type: "float" } },
  params: {},
  reads: ["cameraPosition", "worldPosition"],
  build: ({ inputs, target, local, fn }) => {
    const viewDirection = local(
      "fr_v",
      fn.call("normalize", fn.sub(target.read("cameraPosition"), target.read("worldPosition"))),
    );
    const facing = fn.call(
      "saturate",
      fn.call("dot", fn.call("normalize", inputs["normal"]), viewDirection),
    );
    const rim = fn.sub(fn.lit(1), facing);
    return { out: fn.call("pow", rim, inputs["power"]) };
  },
});

/** All standard render content node definitions. */
export const FX_RENDER_CONTENT_NODES: readonly FXNodeDefinition[] = [
  fxRotateUV,
  fxTileUV,
  fxFlowUV,
  fxPolarUV,
  fxAnimatedTexture,
  fxMotionUV,
  fxFlipbookFrame,
  fxFresnel,
];

/**
 * A particle effect read from another engine, in that engine's terms. It holds the modules of each
 * particle system, their curves and gradients, and the systems of one effect. Lengths are in that
 * engine's units, angles in radians, and positions, rotations and directions already in the
 * editor's right-handed space (Y up).
 */

/**
 * A key of a curve over `[0, 1]`, Hermite between keys, with the slope each side of the key. An
 * infinite slope holds the key's value until the next key.
 */
export interface CurveKey {
  readonly time: number;
  readonly value: number;
  readonly inSlope: number;
  readonly outSlope: number;
}

export type Curve = readonly CurveKey[];

/**
 * A value as the source engine authors one. It is a constant, a random value between two constants, a curve
 * times `scale`, or a random value between two curves times `scale`. A curve runs over the
 * particle's life, or over the system's duration for a value read when a particle is born.
 */
export type Scalar =
  | { readonly kind: "constant"; readonly value: number }
  | { readonly kind: "range"; readonly min: number; readonly max: number }
  | { readonly kind: "curve"; readonly curve: Curve; readonly scale: number }
  | {
      readonly kind: "curveRange";
      readonly min: Curve;
      readonly max: Curve;
      readonly scale: number;
    };

/** An sRGB color with alpha, each channel in `[0, 1]`. */
export type Color = readonly [number, number, number, number];

/** A gradient: color keys and alpha keys over `[0, 1]`, linear between keys unless `fixed`. */
export interface Gradient {
  readonly colorKeys: readonly { readonly time: number; readonly color: Color }[];
  readonly alphaKeys: readonly { readonly time: number; readonly alpha: number }[];
  readonly fixed: boolean;
}

/** A color as the source engine authors one, the counterpart of {@link Scalar}. */
export type ColorValue =
  | { readonly kind: "color"; readonly color: Color }
  | { readonly kind: "colorRange"; readonly min: Color; readonly max: Color }
  | { readonly kind: "gradient"; readonly gradient: Gradient }
  | { readonly kind: "gradientRange"; readonly min: Gradient; readonly max: Gradient }
  /** A random color picked from the gradient at birth. */
  | { readonly kind: "randomColor"; readonly gradient: Gradient };

export type Vector3 = readonly [number, number, number];
export type Quaternion = readonly [number, number, number, number];

export interface Transform {
  readonly position: Vector3;
  readonly rotation: Quaternion;
  readonly scale: Vector3;
}

export type SimulationSpace = "local" | "world";

/** A size, the same on every axis or set per axis. */
export type SizeValue =
  | { readonly kind: "uniform"; readonly size: Scalar }
  | { readonly kind: "axes"; readonly x: Scalar; readonly y: Scalar; readonly z: Scalar };

export interface MainModule {
  readonly duration: number;
  readonly looping: boolean;
  readonly prewarm: boolean;
  readonly startDelay: Scalar;
  readonly startLifetime: Scalar;
  readonly startSpeed: Scalar;
  readonly startSize: SizeValue;
  /** Counterclockwise on screen. */
  readonly startRotation: Scalar;
  readonly startColor: ColorValue;
  /** A multiplier of the engine's gravity, `9.81` down. */
  readonly gravityModifier: Scalar;
  readonly simulationSpace: SimulationSpace;
  readonly simulationSpeed: number;
  readonly maxParticles: number;
}

export interface Burst {
  readonly time: number;
  readonly count: Scalar;
  /** `0` repeats without end. */
  readonly cycles: number;
  readonly interval: number;
  readonly probability: number;
}

export interface EmissionModule {
  readonly rateOverTime: Scalar;
  readonly rateOverDistance: Scalar;
  readonly bursts: readonly Burst[];
}

/**
 * Where particles are born and which way they start moving. `cone` opens `angle` from its axis
 * with base `radius`. `arc` is the part of the circle used. `radiusThickness` is the fraction of
 * the radius particles are born in from the edge inward, `1` the whole volume.
 */
export type ShapeKind =
  | "sphere"
  | "hemisphere"
  | "cone"
  | "coneVolume"
  | "box"
  | "boxShell"
  | "boxEdge"
  | "circle"
  | "edge"
  | "rectangle"
  | "donut"
  | "mesh";

export interface ShapeModule {
  readonly kind: ShapeKind;
  readonly radius: number;
  readonly radiusThickness: number;
  readonly angle: number;
  readonly arc: number;
  readonly length: number;
  readonly donutRadius: number;
  /** The shape's offset from the system. A cone opens along the transform's -Z. */
  readonly transform: Transform;
  /** `1` sends every particle in a random direction. */
  readonly randomDirection: number;
  /** `1` sends every particle straight out from the shape's center. */
  readonly sphericalDirection: number;
}

export interface Vector3Module {
  readonly x: Scalar;
  readonly y: Scalar;
  readonly z: Scalar;
  readonly space: SimulationSpace;
}

export interface VelocityOverLifetimeModule extends Vector3Module {
  /** A multiplier of the particle's whole velocity over its life. */
  readonly speedModifier: Scalar;
}

export interface LimitVelocityModule {
  readonly speed: Scalar;
  /** The fraction by which a speed over the limit is reduced. */
  readonly dampen: number;
  readonly drag: Scalar;
}

/** How a particle takes on its emitter's velocity: once at birth, or the current one throughout. */
export interface InheritVelocityModule {
  readonly mode: "initial" | "current";
  /** The fraction of the emitter's velocity taken, over the particle's life. */
  readonly multiplier: Scalar;
}

/** A value read by a particle's speed: `range` maps a speed to `[0, 1]` along its curves. */
export interface BySpeed<T> {
  readonly value: T;
  readonly range: readonly [number, number];
}

/** A plane particles bounce off, in the system's own space. */
export interface CollisionPlane {
  readonly point: Vector3;
  /** Unit, toward the side particles stay on. */
  readonly normal: Vector3;
}

export interface CollisionModule {
  /** The planes particles bounce off, or `undefined` in the World mode, which collides with the
   *  scene. */
  readonly planes: readonly CollisionPlane[] | undefined;
  /** The fraction of the velocity along the normal kept, over the particle's life. */
  readonly bounce: Scalar;
  /** The fraction of the speed lost at a collision, over the particle's life. */
  readonly dampen: Scalar;
  /** The fraction of its whole lifetime a particle loses at each collision. */
  readonly lifetimeLoss: Scalar;
  /** A particle slower than this after a collision dies, and so does one faster than the maximum. */
  readonly minKillSpeed: number;
  /** `Infinity` when no speed kills. */
  readonly maxKillSpeed: number;
  /** The particle's radius at a collision, as a fraction of half its size. */
  readonly radiusScale: number;
}

export interface NoiseModule {
  readonly strength: Scalar;
  readonly frequency: number;
  readonly scrollSpeed: Scalar;
  readonly octaves: number;
}

export interface TextureSheetModule {
  readonly tilesX: number;
  readonly tilesY: number;
  /** One row of the sheet, picked at random per particle, instead of the whole sheet. */
  readonly singleRow: boolean;
  /** The frame over the particle's life as a fraction of the frames, `0` to `1`. */
  readonly frameOverTime: Scalar;
  readonly startFrame: Scalar;
  readonly cycles: number;
}

export type SubEmitterTrigger = "birth" | "death" | "collision" | "trigger" | "manual";

export interface SubEmitter {
  /** The {@link ParticleSystem.id} of the system fired. */
  readonly systemId: string;
  readonly trigger: SubEmitterTrigger;
  readonly inheritColor: boolean;
  readonly inheritSize: boolean;
  readonly inheritRotation: boolean;
  readonly inheritLifetime: boolean;
}

/** Trails behind each particle. */
export interface TrailModule {
  /** `ribbon` joins the particles instead of trailing each. */
  readonly mode: "particles" | "ribbon";
  /** The fraction of particles given a trail. */
  readonly ratio: number;
  /** How long a point stays on the trail, a fraction of the particle's lifetime. */
  readonly lifetime: Scalar;
  readonly minVertexDistance: number;
  /** A trail that outlives its particle in the source engine, fading as its points expire. */
  readonly dieWithParticles: boolean;
  /** The width is the particle's size times {@link widthOverTrail}, not that alone. */
  readonly sizeAffectsWidth: boolean;
  readonly inheritParticleColor: boolean;
  /** The color over the particle's life. */
  readonly colorOverLifetime: ColorValue;
  /** The width along the trail, from the particle to its tail. */
  readonly widthOverTrail: Scalar;
  /** The color along the trail, from the particle to its tail. */
  readonly colorOverTrail: ColorValue;
}

export type RenderMode = "billboard" | "stretched" | "horizontal" | "vertical" | "mesh";

/** How a particle blends. `premultiplied` takes its texture's color as multiplied by its alpha
 *  already. */
export type BlendMode = "alpha" | "additive" | "premultiplied" | "multiply" | "opaque";

/** What a particle is drawn with: its texture and how it blends. */
export interface ParticleMaterial {
  readonly name: string;
  /** The texture's file in the source project, as the archive names it. */
  readonly texturePath: string | undefined;
  /** The part of the texture drawn: `uv * textureScale + textureOffset`, V running up the image. */
  readonly textureScale: readonly [number, number];
  readonly textureOffset: readonly [number, number];
  readonly blend: BlendMode;
  readonly tint: Color;
  /** A shader the importer does not know, drawn as its texture and blend. */
  readonly customShader: string | undefined;
}

export interface RendererModule {
  readonly mode: RenderMode;
  /** `false` for a renderer that draws only the trails. */
  readonly drawsParticles: boolean;
  readonly material: ParticleMaterial | undefined;
  readonly trailMaterial: ParticleMaterial | undefined;
  /** For `stretched`: how far a particle stretches with its speed and along its size. */
  readonly velocityScale: number;
  readonly lengthScale: number;
}

export interface ParticleSystem {
  readonly id: string;
  readonly name: string;
  /** Relative to the effect's root. */
  readonly transform: Transform;
  readonly main: MainModule;
  readonly emission: EmissionModule | undefined;
  readonly shape: ShapeModule | undefined;
  readonly velocityOverLifetime: VelocityOverLifetimeModule | undefined;
  readonly limitVelocity: LimitVelocityModule | undefined;
  readonly inheritVelocity: InheritVelocityModule | undefined;
  readonly forceOverLifetime: Vector3Module | undefined;
  readonly colorOverLifetime: ColorValue | undefined;
  readonly colorBySpeed: BySpeed<ColorValue> | undefined;
  /** A size multiplier. */
  readonly sizeOverLifetime: SizeValue | undefined;
  readonly sizeBySpeed: BySpeed<SizeValue> | undefined;
  /** Angular velocity, counterclockwise on screen. */
  readonly rotationOverLifetime: Scalar | undefined;
  readonly rotationBySpeed: BySpeed<Scalar> | undefined;
  readonly noise: NoiseModule | undefined;
  readonly collision: CollisionModule | undefined;
  readonly textureSheet: TextureSheetModule | undefined;
  readonly trail: TrailModule | undefined;
  readonly subEmitters: readonly SubEmitter[];
  /** `undefined` for a system whose particles are not drawn. */
  readonly renderer: RendererModule | undefined;
  /** What the system uses that the import leaves out or only approximates, for the report. */
  readonly notes: readonly string[];
}

export interface ImportedEffect {
  readonly name: string;
  readonly systems: readonly ParticleSystem[];
  /** What of the whole effect the import leaves out, for the report. */
  readonly notes: readonly string[];
}

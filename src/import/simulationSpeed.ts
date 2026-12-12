/**
 * A particle system played at its Simulation Speed, as one that plays at normal speed: every
 * time it is given in shorter by the speed, and every rate, speed and acceleration greater.
 * Values over a particle's life or over the system's duration keep their shape.
 */

import type {
  Burst,
  BySpeed,
  EmissionModule,
  ParticleSystem,
  Scalar,
  Vector3Module,
} from "./particleModel";
import { scaledScalar } from "./values";

export function atSimulationSpeed(system: ParticleSystem): ParticleSystem {
  const speed = system.main.simulationSpeed;
  if (speed === 1 || speed <= 0) {
    return system;
  }
  const time = (scalar: Scalar): Scalar => scaledScalar(scalar, 1 / speed);
  const rate = (scalar: Scalar): Scalar => scaledScalar(scalar, speed);
  const acceleration = (scalar: Scalar): Scalar => scaledScalar(scalar, speed * speed);
  const vector = <T extends Vector3Module>(module: T, scale: (scalar: Scalar) => Scalar): T => ({
    ...module,
    x: scale(module.x),
    y: scale(module.y),
    z: scale(module.z),
  });
  const { main, limitVelocity, noise, renderer } = system;
  return {
    ...system,
    main: {
      ...main,
      duration: main.duration / speed,
      startDelay: time(main.startDelay),
      startLifetime: time(main.startLifetime),
      startSpeed: rate(main.startSpeed),
      gravityModifier: acceleration(main.gravityModifier),
      simulationSpeed: 1,
    },
    emission: system.emission === undefined ? undefined : emissionAt(system.emission, speed),
    velocityOverLifetime:
      system.velocityOverLifetime === undefined
        ? undefined
        : vector(system.velocityOverLifetime, rate),
    limitVelocity:
      limitVelocity === undefined
        ? undefined
        : {
            speed: rate(limitVelocity.speed),
            dampen: 1 - Math.pow(1 - limitVelocity.dampen, speed),
            drag: rate(limitVelocity.drag),
          },
    forceOverLifetime:
      system.forceOverLifetime === undefined
        ? undefined
        : vector(system.forceOverLifetime, acceleration),
    colorBySpeed: bySpeedAt(system.colorBySpeed, speed),
    sizeBySpeed: bySpeedAt(system.sizeBySpeed, speed),
    rotationOverLifetime:
      system.rotationOverLifetime === undefined ? undefined : rate(system.rotationOverLifetime),
    rotationBySpeed:
      system.rotationBySpeed === undefined
        ? undefined
        : {
            ...bySpeedRange(system.rotationBySpeed, speed),
            value: rate(system.rotationBySpeed.value),
          },
    noise:
      noise === undefined
        ? undefined
        : { ...noise, strength: rate(noise.strength), scrollSpeed: rate(noise.scrollSpeed) },
    collision:
      system.collision === undefined
        ? undefined
        : {
            ...system.collision,
            minKillSpeed: system.collision.minKillSpeed * speed,
            maxKillSpeed: system.collision.maxKillSpeed * speed,
          },
    renderer:
      renderer === undefined
        ? undefined
        : { ...renderer, velocityScale: renderer.velocityScale / speed },
  };
}

function emissionAt(emission: EmissionModule, speed: number): EmissionModule {
  return {
    ...emission,
    rateOverTime: scaledScalar(emission.rateOverTime, speed),
    bursts: emission.bursts.map((burst): Burst => ({
      ...burst,
      time: burst.time / speed,
      interval: burst.interval / speed,
    })),
  };
}

/** A by-speed module read at speeds `speed` times greater. */
function bySpeedRange<T>(module: BySpeed<T>, speed: number): BySpeed<T> {
  return { ...module, range: [module.range[0] * speed, module.range[1] * speed] };
}

function bySpeedAt<T>(module: BySpeed<T> | undefined, speed: number): BySpeed<T> | undefined {
  return module === undefined ? undefined : bySpeedRange(module, speed);
}

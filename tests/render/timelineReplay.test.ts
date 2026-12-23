import { afterEach, describe, expect, it, vi } from "vitest";

import { TransportStore } from "../../src/model/transport";
import { replayTimeline, SIMULATION_STEP } from "../../src/render/timelineReplay";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Replays a 1 s timeline, noting the simulated time, the playhead and the lap at each take. */
async function replay(loops: boolean, times: readonly number[], onStep?: () => Promise<void>) {
  const requestFrame = vi.fn(() => 1);
  vi.stubGlobal("requestAnimationFrame", requestFrame);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  const transport = new TransportStore(
    () => 1,
    () => false,
    () => loops,
  );
  const steps: number[] = [];
  const taken = await replayTimeline({
    transport,
    advance: (seconds) => steps.push(seconds),
    duration: 1,
    times,
    take: () => ({
      simulated: steps.reduce((sum, step) => sum + step, 0),
      playhead: transport.getTime(),
      lap: transport.getLap(),
      playing: transport.isPlaying(),
    }),
    ...(onStep === undefined ? {} : { onStep }),
  });
  return { taken, steps, transport, requestFrame };
}

describe("timeline replay", () => {
  it("steps at the fixed rate and stops exactly at each time", async () => {
    const { taken, steps, transport, requestFrame } = await replay(true, [0.25, 0.26, 1]);
    expect(taken.map(({ simulated }) => simulated)).toEqual([
      expect.closeTo(0.25),
      expect.closeTo(0.26),
      expect.closeTo(1),
    ]);
    expect(taken[2].playhead).toBeCloseTo(1);
    expect(Math.max(...steps)).toBeLessThanOrEqual(SIMULATION_STEP + 1e-9);
    expect(transport.isPlaying()).toBe(false);
    expect(requestFrame).not.toHaveBeenCalled();
  });

  it("goes into the next laps of a looping timeline", async () => {
    const { taken } = await replay(true, [2.5]);
    expect(taken[0].lap).toBe(2);
    expect(taken[0].playhead).toBeCloseTo(0.5);
    expect(taken[0].simulated).toBeCloseTo(2.5);
  });

  it("holds the last frame of a once-through timeline while the particles live on", async () => {
    const { taken } = await replay(false, [2.5]);
    expect(taken[0]).toMatchObject({ lap: 0, playhead: 1, playing: true });
    expect(taken[0].simulated).toBeCloseTo(2.5);
  });

  it("pauses the transport when a step throws", async () => {
    const stopped = replay(true, [1], () => {
      throw new Error("stopped");
    });
    await expect(stopped).rejects.toThrow("stopped");
  });
});

import { Object3D } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ViewportView } from "../../src/domain/viewportView";
import { type OrbitLimits, ViewportNavigation } from "../../src/render/viewportNavigation";

function navigation(limits?: OrbitLimits) {
  const listeners = new Map<string, (event: unknown) => void>();
  const container = {
    style: {},
    clientHeight: 100,
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  } as unknown as HTMLElement;
  const viewport = new ViewportNavigation(container, limits);
  const moves: { view: ViewportView; isOver: boolean }[] = [];
  viewport.onUserMove((view, isOver) => moves.push({ view, isOver }));
  return {
    viewport,
    moves,
    listeners,
    turnWheel: (deltaY: number): void =>
      listeners.get("wheel")?.({
        deltaY,
        deltaX: 0,
        timeStamp: 0,
        preventDefault: () => undefined,
      }),
  };
}

const CLOSE = { position: [0, 0.5, 0], target: [0, 0, 0], fov: 20 } as const;

describe("viewport navigation", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("keeps to its limits", () => {
    const { viewport } = navigation();
    viewport.setView(CLOSE);
    expect(Math.hypot(...viewport.getView().position)).toBeCloseTo(2);
    const free = navigation({ minDistance: 0.1, maxDistance: 60, maxPolarAngle: Math.PI });
    free.viewport.setView({ ...CLOSE, position: [0, -0.3, 0.4] });
    free.viewport
      .getView()
      .position.forEach((value, axis) => expect(value).toBeCloseTo([0, -0.3, 0.4][axis] ?? 0));
  });

  it("tells a move of the user from the ones it is asked for", () => {
    const { viewport, moves, turnWheel } = navigation();
    const changed = vi.fn();
    viewport.onViewChange(changed);
    viewport.setView({ position: [0, 3, 4], target: [0, 0, 0] });
    viewport.focusOn(new Object3D(), 1);
    expect(changed).toHaveBeenCalled();
    expect(moves).toEqual([]);
    turnWheel(100);
    turnWheel(100);
    expect(moves.map(({ isOver }) => isOver)).toEqual([false, false]);
    vi.runAllTimers();
    expect(moves.map(({ isOver }) => isOver)).toEqual([false, false, true]);
    expect(moves[2]?.view).toEqual(viewport.getView());
  });

  it("lets go of the wheel once disposed of", () => {
    const { viewport, moves, listeners, turnWheel } = navigation();
    turnWheel(100);
    viewport.dispose();
    vi.runAllTimers();
    expect(moves).toHaveLength(1);
    expect(listeners.has("wheel")).toBe(false);
  });
});

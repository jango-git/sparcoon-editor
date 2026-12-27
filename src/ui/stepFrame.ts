import { frameOf, timeOfFrame } from "../model/frames";
import type { Store } from "../model/store";
import type { TransportStore } from "../model/transport";

/** Moves the playhead by whole frames, clamped at the timeline start (`seek` clamps the end). */
export function stepFrame(store: Store, transport: TransportStore, delta: number): void {
  const fps = store.getSource().timeline.fps;
  const frame = frameOf(transport.getTime(), fps);
  transport.seek(timeOfFrame(Math.max(0, frame + delta), fps));
}

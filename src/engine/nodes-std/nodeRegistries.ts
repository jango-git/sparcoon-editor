import type { FXBehaviorNode } from "../behavior/FXBehaviorNode";
import { registerManualBehaviorNodes } from "../behavior/nodes/FXManualBehaviorNodes";
import { FXNodeRegistry } from "../core/live/FXNodeRegistry";
import type { FXRenderNode } from "../render/FXRenderNode";
import { registerManualRenderNodes } from "../render/nodes/FXManualRenderNodes";
import { registerStandardBehaviorNodes, registerStandardRenderNodes } from "./index";

/** A registry of every render node the editor has. */
export function createRenderRegistry(): FXNodeRegistry<FXRenderNode> {
  const registry = new FXNodeRegistry<FXRenderNode>();
  registerStandardRenderNodes(registry);
  registerManualRenderNodes(registry);
  return registry;
}

/** A registry of every behavior node the editor has. */
export function createBehaviorRegistry(): FXNodeRegistry<FXBehaviorNode> {
  const registry = new FXNodeRegistry<FXBehaviorNode>();
  registerStandardBehaviorNodes(registry);
  registerManualBehaviorNodes(registry);
  return registry;
}

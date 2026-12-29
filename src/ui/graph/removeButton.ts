import { attachTooltip } from "../components/tooltip";
import { createElement } from "../dom";
import { actionIcons } from "../icons";

/** The trash button of a node's row, which starts no node drag or selection. */
export function createRemoveButton(title: string, tip: string): HTMLButtonElement {
  const button = createElement("button", { className: "attr__remove confirm-danger" });
  button.innerHTML = actionIcons.trash;
  attachTooltip(button, title, tip);
  button.addEventListener("pointerdown", (event) => event.stopPropagation());
  return button;
}

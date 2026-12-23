/** The list of the sprite sheet screen that picks which emitters and meshes the bake draws. */

import { t } from "../i18n";
import type { SceneModel } from "../model/editorState";
import { createSwitchControl, type SwitchControl } from "./components/switchControl";
import { createElement } from "./dom";
import { sectionTitle, SETTINGS_ROW } from "./panels/settingsRows";
import { field } from "./primitives/field";

export class SpriteSheetObjects {
  public readonly element = createElement("div", { className: "preview-settings" });

  private readonly switches = new Map<string, SwitchControl>();
  private scene: SceneModel | undefined = undefined;
  private leftOut: readonly string[] = [];

  /** @param onChange Called with the ids of the objects the bake leaves out. */
  constructor(private readonly onChange: (leftOut: readonly string[]) => void) {}

  /** Lists the objects of `scene` shown in the viewport, the ones of `leftOut` switched off. */
  public show(scene: SceneModel, leftOut: readonly string[]): void {
    this.leftOut = leftOut;
    if (scene !== this.scene) {
      this.scene = scene;
      this.list(scene);
    }
    for (const [id, drawn] of this.switches) {
      drawn.set(!leftOut.includes(id));
    }
  }

  private list({ emitters, meshes }: SceneModel): void {
    this.switches.clear();
    this.element.replaceChildren(
      sectionTitle(t("spriteSheet.objects")),
      ...[...emitters, ...meshes]
        .filter((object) => object.hidden !== true)
        .map(({ id, name }) => {
          const drawn = createSwitchControl({
            title: name,
            description: t("spriteSheet.objectTip"),
            value: true,
            onChange: (on) =>
              this.onChange(
                on ? this.leftOut.filter((other) => other !== id) : [...this.leftOut, id],
              ),
          });
          this.switches.set(id, drawn);
          return field(name, drawn.element, SETTINGS_ROW);
        }),
    );
  }
}

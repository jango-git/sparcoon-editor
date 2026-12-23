/**
 * The Camera tab of the viewport's right-hand panel: the viewport camera's position, the point it
 * orbits and looks at, and its vertical field of view. The fields follow the camera as it moves,
 * and an edit moves it, held to the orbit's distance and height limits.
 */

import type { ViewportView } from "../../domain/viewportView";
import { t } from "../../i18n";
import type { ViewportCamera } from "../viewportCamera";
import { axisSection, fieldSection } from "./axisFields";
import { cameraFields } from "./cameraFields";

export function createCameraTabContent(camera: ViewportCamera): HTMLElement[] {
  const request = (view: ViewportView): void => camera.request(view);
  const fields = cameraFields({}, request, request);
  const sync = (): void => fields.show(camera.view);
  camera.onChange(sync);
  sync();
  return [
    axisSection(t("field.position"), fields.position),
    axisSection(t("viewport.cameraTarget"), fields.target),
    fieldSection(t("viewport.cameraFov"), [[t("viewport.cameraFovAxis"), fields.fov.element]]),
  ];
}

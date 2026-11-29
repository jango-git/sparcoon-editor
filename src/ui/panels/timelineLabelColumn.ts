/**
 * The timeline's label column width (`--timeline-label-width` on the panel, read by the ruler,
 * every row and the scrollbar). It fits the widest label - its name in full plus every button the
 * row can show - between {@link MIN_LABEL_WIDTH} and {@link MAX_LABEL_WIDTH}, never squeezing the
 * lanes below {@link MIN_LANE_WIDTH}. Dragging the divider pins a width of its own; a double-click
 * on the divider returns to the fitted width. Neither is persisted, like the workspace's own splits.
 */

import { attachDividerDrag } from "../primitives/dividerDrag";
import { clamp } from "../primitives/math";
import type { TimelineViewport } from "./timelineViewport";

/** The narrowest the column gets: an object's icon, a few letters and its buttons. */
const MIN_LABEL_WIDTH = 200;
/** The widest it gets, for a long name. */
const MAX_LABEL_WIDTH = 480;
/** The lanes keep at least this much of the stage, however wide the column is. */
const MIN_LANE_WIDTH = 200;

const WIDTH_PROPERTY = "--timeline-label-width";

/** Sizes the label column of `panel`, whose labels sit in `rows` and lanes in `stage`. */
export class TimelineLabelColumn {
  private pinned: number | undefined;

  constructor(
    private readonly panel: HTMLElement,
    private readonly stage: HTMLElement,
    private readonly rows: HTMLElement,
    private readonly viewport: TimelineViewport,
    handle: HTMLElement,
  ) {
    attachDividerDrag(
      handle,
      "x",
      () => Number.parseFloat(getComputedStyle(panel).getPropertyValue(WIDTH_PROPERTY)),
      (width) => {
        this.pinned = width;
        this.apply(width);
      },
      1,
    );
    handle.addEventListener("dblclick", () => {
      this.pinned = undefined;
      this.fit();
    });
    new ResizeObserver(() => this.fit()).observe(stage);
  }

  /** Re-fits the column to the labels now in `rows`, unless a dragged width is pinned. */
  public fit(): void {
    if (this.pinned !== undefined) {
      this.apply(this.pinned);
      return;
    }
    let widest = 0;
    for (const label of this.rows.querySelectorAll<HTMLElement>(".timeline-row__label")) {
      widest = Math.max(widest, fullLabelWidth(label));
    }
    if (widest > 0) {
      this.apply(Math.ceil(widest));
    }
  }

  private apply(width: number): void {
    const max = Math.max(
      MIN_LABEL_WIDTH,
      Math.min(MAX_LABEL_WIDTH, this.stage.clientWidth - MIN_LANE_WIDTH),
    );
    const next = `${clamp(width, MIN_LABEL_WIDTH, max)}px`;
    if (this.panel.style.getPropertyValue(WIDTH_PROPERTY) === next) {
      return;
    }
    this.panel.style.setProperty(WIDTH_PROPERTY, next);
    this.viewport.refresh();
  }
}

/**
 * The width `label` needs to show its name untruncated: its padding and border, the name's text,
 * every other child at its own width, and the gaps between them. A row action hidden until the
 * row is selected counts at its styled width, so selecting a row never widens the column.
 */
function fullLabelWidth(label: HTMLElement): number {
  const style = getComputedStyle(label);
  if (style.display === "none") {
    return 0;
  }
  let width =
    px(style.paddingLeft) +
    px(style.paddingRight) +
    px(style.borderLeftWidth) +
    px(style.borderRightWidth);
  let items = 0;
  for (const child of label.children) {
    if (!(child instanceof HTMLElement)) {
      continue;
    }
    const childStyle = getComputedStyle(child);
    if (child.classList.contains("timeline-row__name")) {
      width += textWidth(child);
    } else if (childStyle.display !== "none") {
      width += child.getBoundingClientRect().width;
    } else if (child.classList.contains("timeline-row__action")) {
      width += px(childStyle.width);
    } else {
      continue;
    }
    items += 1;
  }
  return width + Math.max(0, items - 1) * px(style.columnGap);
}

/** The width of `element`'s content laid out on one line, however much of it is clipped. */
function textWidth(element: HTMLElement): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect().width;
}

function px(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

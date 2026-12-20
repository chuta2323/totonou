/** @file @brief Scroll a map near its edges during an active mouse or touch drag. */

/** @brief Advance scrolling while the pointer stays inside the viewport's edge zone. */
export function createEdgeScroll(viewport: HTMLElement, updateTarget: (x: number, y: number) => void) {
  let x = 0, y = 0;
  let frame: number | undefined;

  /** @brief Convert distance from a viewport edge into pixels per frame. */
  function speed(value: number, min: number, max: number) {
    const edge = Math.min(48, (max - min) / 3);
    if (value < min || value > max) return 0;
    if (value < min + edge) return -Math.ceil(14 * (min + edge - value) / edge);
    if (value > max - edge) return Math.ceil(14 * (value - max + edge) / edge);
    return 0;
  }

  /** @brief Stop immediately after a drop or when there is no further room to scroll. */
  function step() {
    frame = undefined;
    const bounds = viewport.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return;
    const left = viewport.scrollLeft, top = viewport.scrollTop;
    viewport.scrollLeft += speed(x, bounds.left, bounds.right);
    viewport.scrollTop += speed(y, bounds.top, bounds.bottom);
    if (left === viewport.scrollLeft && top === viewport.scrollTop) return;
    updateTarget(x, y);
    frame = requestAnimationFrame(step);
  }

  return {
    move(clientX: number, clientY: number) {
      x = clientX;
      y = clientY;
      if (frame === undefined) {
        frame = requestAnimationFrame(step);
      }
    },
    stop() {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
        frame = undefined;
      }
    },
  };
}

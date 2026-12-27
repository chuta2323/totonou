/** @file @brief Pan the map by dragging its background with a mouse or pen. */
import {useEffect, type RefObject} from 'react';

/** @brief Register a background drag without delaying ordinary touch scrolling.
 * @param [in] viewport Map scroll container.
 * @param [in] enabled Whether background dragging is available.
 */
export function useViewportPan(viewport: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const element = viewport.current;
    if (!element || !enabled) return;
    const events = new AbortController();
    const options = {signal: events.signal};
    let drag: {id: number; x: number; y: number; active: boolean} | undefined;
    let suppressClick = false;

    element.addEventListener('pointerdown', event => {
      suppressClick = false;
      if (event.pointerType === 'touch' || event.button !== 0 || !(event.target instanceof Element) ||
          event.target.closest('.arrow-hit, button, a, input, textarea, select, [contenteditable]')) return;
      const bounds = element.getBoundingClientRect();
      if (event.clientX - bounds.left >= element.clientWidth || event.clientY - bounds.top >= element.clientHeight) return;
      drag = {id: event.pointerId, x: event.clientX, y: event.clientY, active: false};
    }, options);

    window.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      if (!(event.buttons & 1)) {
        end(event);
        return;
      }
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.active && Math.hypot(dx, dy) < 5) return;
      drag.active = true;
      event.preventDefault();
      element.classList.add('viewport-dragging');
      element.scrollLeft -= dx;
      element.scrollTop -= dy;
      drag.x = event.clientX;
      drag.y = event.clientY;
    }, {...options, passive: false});

    /** @brief End dragging without turning a pan into a background click.
     * @param [in] event Completed pointer gesture.
     */
    function end(event: PointerEvent) {
      if (!drag || drag.id !== event.pointerId) return;
      suppressClick = drag.active;
      drag = undefined;
      element?.classList.remove('viewport-dragging');
    }
    window.addEventListener('pointerup', end, options);
    window.addEventListener('pointercancel', end, options);
    element.addEventListener('click', event => {
      if (!suppressClick) return;
      suppressClick = false;
      event.stopPropagation();
    }, {...options, capture: true});
    return () => {
      events.abort();
      element.classList.remove('viewport-dragging');
    };
  }, [viewport, enabled]);
}

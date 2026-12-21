/** @file @brief Two-finger zoom with a stable map point beneath the gesture. */
import {useEffect, useLayoutEffect, useRef} from 'react';

/** @brief Handle native touch events while retaining one-finger scrolling. */
export function useMapZoom(zoom: number, changeZoom: (value: number) => void) {
  const viewport = useRef<HTMLElement>(null);
  const currentZoom = useRef(zoom);
  const adjustment = useRef({left: 0, top: 0, pending: false});

  useLayoutEffect(() => {
    currentZoom.current = zoom;
    const target = viewport.current;
    const pending = adjustment.current;
    if (!target || !pending.pending) return;
    target.scrollLeft = pending.left;
    target.scrollTop = pending.top;
    pending.pending = false;
  }, [zoom]);

  useEffect(() => {
    const target = viewport.current;
    if (!target) return;
    let gesture: {distance: number; zoom: number; x: number; y: number} | undefined;

    /** @brief Measure the two-finger pinch in viewport coordinates. */
    function measure(touches: TouchList) {
      const rect = target!.getBoundingClientRect();
      const first = touches[0], second = touches[1];
      return {
        distance: Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)),
        x: (first.clientX + second.clientX) / 2 - rect.left,
        y: (first.clientY + second.clientY) / 2 - rect.top,
      };
    }

    /** @brief Capture the map coordinate beneath the initial pinch midpoint. */
    function start(event: TouchEvent) {
      if (event.touches.length !== 2) return;
      const point = measure(event.touches);
      const scale = currentZoom.current;
      gesture = {distance: point.distance, zoom: scale, x: (target!.scrollLeft + point.x) / scale, y: (target!.scrollTop + point.y) / scale};
      if (event.cancelable) {
        event.preventDefault();
      }
    }

    /** @brief Adjust the canvas scale and scroll to the gesture's current position. */
    function move(event: TouchEvent) {
      if (event.touches.length !== 2) return;
      if (!gesture) {
        start(event);
      }
      if (!gesture) return;
      if (event.cancelable) {
        event.preventDefault();
      }
      const point = measure(event.touches);
      const next = Math.min(2, Math.max(0.05, gesture.zoom * point.distance / gesture.distance));
      const left = gesture.x * next - point.x;
      const top = gesture.y * next - point.y;
      if (next === currentZoom.current) {
        target!.scrollLeft = left;
        target!.scrollTop = top;
      } else {
        adjustment.current = {left, top, pending: true};
        changeZoom(next);
      }
    }

    /** @brief Keep the map point beneath the cursor during Ctrl-wheel zoom.
     * @param [in] event Wheel gesture.
     */
    function wheel(event: WheelEvent) {
      if (!target || !event.ctrlKey) return;
      event.preventDefault();
      const rect = target.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const previous = currentZoom.current;
      const next = Math.min(2, Math.max(0.05, previous * Math.exp(-event.deltaY * 0.005)));
      if (previous === next) return;
      const ratio = next / previous;
      adjustment.current = {left: (target.scrollLeft + x) * ratio - x, top: (target.scrollTop + y) * ratio - y, pending: true};
      changeZoom(next);
    }

    /** @brief Discard the pinch after either finger is removed. */
    function stop() {
      gesture = undefined;
    }
    target.addEventListener('wheel', wheel, {passive: false});
    target.addEventListener('touchstart', start, {passive: false});
    target.addEventListener('touchmove', move, {passive: false});
    target.addEventListener('touchend', stop);
    target.addEventListener('touchcancel', stop);
    return () => {
      target.removeEventListener('wheel', wheel);
      target.removeEventListener('touchstart', start);
      target.removeEventListener('touchmove', move);
      target.removeEventListener('touchend', stop);
      target.removeEventListener('touchcancel', stop);
    };
  }, [changeZoom]);
  return viewport;
}

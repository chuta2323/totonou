/** @file @brief Touch branch movement while preserving scrolling and pinch zoom. */
import {createEdgeScroll} from './map-edge-scroll.ts';
import {useEffect, useRef, useState, type RefObject} from 'react';

/** @brief Relative drop placement used by both mouse and touch gestures. */
type DropPosition = 'before' | 'after' | 'child';

/** @brief Choose a drop position from the pointer's vertical position within the target. */
export function dropPosition(bounds: DOMRect, y: number): DropPosition {
  const relative = (y - bounds.top) / bounds.height;
  return relative < 0.25 ? 'before' : relative > 0.75 ? 'after' : 'child';
}

/** @brief Drag selected nodes directly; allow unselected nodes to scroll before a long press. */
export function useMapTouch(viewport: RefObject<HTMLElement | null>, disabled: boolean,
  move: (id: string, target: string, position: DropPosition) => void, edit: (id: string) => void, menu: (id: string) => void) {
  const handlers = useRef({move, edit, menu});
  handlers.current = {move, edit, menu};
  const [destination, setDestination] = useState<{id: string; position: DropPosition}>();
  const [active, setActive] = useState<string>();
  useEffect(() => {
    const target = viewport.current;
    if (!target || disabled) return;
    let finger: {id: string; movable: boolean; direct: boolean; x: number; y: number; started: number} | undefined;
    let dragging = false;
    let timer: number | undefined;
    let lastTap: {id: string; at: number} | undefined;
    let suppressClick = false;
    const scrolling = createEdgeScroll(target, (x, y) => setDestination(locate({clientX: x, clientY: y})));

    /** @brief Release any drag and its visual indicators. */
    function reset() {
      window.clearTimeout(timer);
      scrolling.stop();
      finger = undefined;
      dragging = false;
      setActive(undefined);
      setDestination(undefined);
    }

    /** @brief Identify a valid target inside this map. */
    function locate(touch: Pick<Touch, 'clientX' | 'clientY'>) {
      const node = document.elementFromPoint(touch.clientX, touch.clientY)?.closest<HTMLElement>('[data-map-node]');
      const id = node?.dataset.mapNode;
      if (!node || !id || id === finger?.id || node.dataset.root === 'true' || !target!.contains(node)) return;
      return {id, position: dropPosition(node.getBoundingClientRect(), touch.clientY)};
    }

    /** @brief Arm one-finger touch dragging without interfering with short taps. */
    function start(event: TouchEvent) {
      if (event.touches.length !== 1) {
        reset();
        lastTap = undefined;
        return;
      }
      suppressClick = false;
      const node = (event.target as Element).closest<HTMLElement>('[data-map-node]');
      const id = node?.dataset.mapNode;
      if (!id) return;
      const touch = event.touches[0];
      finger = {id, movable: node.dataset.root !== 'true', direct: node.dataset.root !== 'true' && node.classList.contains('selected'), x: touch.clientX, y: touch.clientY, started: Date.now()};
      if (finger.movable) {
        timer = window.setTimeout(() => {
          if (!finger) return;
          dragging = true;
          setActive(finger.id);
        }, 340);
      }
    }

    /** @brief Track a drop target while allowing ordinary swipes to scroll. */
    function track(event: TouchEvent) {
      if (!finger || event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!dragging) {
        if (Math.hypot(touch.clientX - finger.x, touch.clientY - finger.y) <= 9) return;
        if (!finger.direct) {
          reset();
          lastTap = undefined;
          return;
        }
        window.clearTimeout(timer);
        dragging = true;
        setActive(finger.id);
      }
      if (event.cancelable) {
        event.preventDefault();
      }
      setDestination(locate(touch));
      scrolling.move(touch.clientX, touch.clientY);
    }

    /** @brief Commit the drop or use two short taps to edit the selected node. */
    function end(event: TouchEvent) {
      if (!finger || event.touches.length) return;
      if (dragging) {
        const next = locate(event.changedTouches[0]);
        suppressClick = true;
        if (event.cancelable) {
          event.preventDefault();
        }
        if (next) {
          handlers.current.move(finger.id, next.id, next.position);
        } else {
          const touch = event.changedTouches[0];
          if (Math.hypot(touch.clientX - finger.x, touch.clientY - finger.y) <= 9) {
            handlers.current.menu(finger.id);
          }
        }
        lastTap = undefined;
      } else if (Date.now() - finger.started < 340) {
        const now = Date.now();
        if (lastTap?.id === finger.id && now - lastTap.at < 350) {
          suppressClick = true;
          if (event.cancelable) {
            event.preventDefault();
          }
          handlers.current.edit(finger.id);
          lastTap = undefined;
        } else {
          lastTap = {id: finger.id, at: now};
        }
      } else if (Math.hypot(event.changedTouches[0].clientX - finger.x, event.changedTouches[0].clientY - finger.y) <= 9) {
        suppressClick = true;
        if (event.cancelable) {
          event.preventDefault();
        }
        handlers.current.menu(finger.id);
      }
      reset();
    }

    /** @brief Cancel only the synthetic click immediately following a handled gesture. */
    function click(event: MouseEvent) {
      if (!suppressClick || event.detail === 0) return;
      suppressClick = false;
      event.stopPropagation();
      event.preventDefault();
    }

    /** @brief Suppress the native menu while this editor owns a node long press. */
    function contextMenu(event: MouseEvent) {
      if (finger) {
        event.preventDefault();
      }
    }

    target.addEventListener('touchstart', start, {passive: true});
    target.addEventListener('touchmove', track, {passive: false});
    target.addEventListener('touchend', end, {passive: false});
    target.addEventListener('touchcancel', reset);
    target.addEventListener('click', click, true);
    target.addEventListener('contextmenu', contextMenu);
    return () => {
      window.clearTimeout(timer);
      scrolling.stop();
      target.removeEventListener('touchstart', start);
      target.removeEventListener('touchmove', track);
      target.removeEventListener('touchend', end);
      target.removeEventListener('touchcancel', reset);
      target.removeEventListener('click', click, true);
      target.removeEventListener('contextmenu', contextMenu);
    };
  }, [viewport, disabled]);
  return {active: disabled ? undefined : active, destination: disabled ? undefined : destination};
}

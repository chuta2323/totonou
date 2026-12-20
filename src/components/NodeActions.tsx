/** @file @brief Position node actions near their selection without reducing the map viewport. */
import {useLayoutEffect, useRef, type ReactNode} from 'react';

/** @brief Keep the toolbar under the selection, above it if space is limited.
 * @param [in] props Selected ancestor and the action buttons.
 * @return Floating toolbar within the editor shell.
 */
export function NodeActions({id, wide, children}: {id: string; wide: boolean; children: ReactNode}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    const shell = panel?.closest<HTMLElement>('.shell');
    const viewport = shell?.querySelector<HTMLElement>('.map-viewport');
    if (!panel || !shell || !viewport || !wide) return;
    let frame = 0;

    /** @brief Move the dock after scroll, resize, or a layout update. */
    function place() {
      const node = viewport!.querySelector<HTMLElement>('[data-map-node="' + CSS.escape(id) + '"]');
      if (!node) return;
      const box = node.getBoundingClientRect();
      const bounds = viewport!.getBoundingClientRect();
      const base = shell!.getBoundingClientRect();
      const width = panel!.offsetWidth;
      const height = panel!.offsetHeight;
      const x = Math.max(bounds.left + 8, Math.min(box.x + box.width / 2 - width / 2, bounds.right - width - 8));
      const below = box.bottom + 10;
      const y = Math.max(bounds.top + 6, Math.min(
        below + height <= bounds.bottom - 6 ? below : box.top - height - 10, bounds.bottom - height - 6,
      ));
      panel!.style.left = x - base.left + 'px';
      panel!.style.top = y - base.top + 'px';
    }

    /** @brief Consolidate multiple geometry changes in a browser frame. */
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    }
    place();
    const resize = new ResizeObserver(schedule);
    resize.observe(viewport);
    resize.observe(panel);
    const node = viewport.querySelector('[data-map-node="' + CSS.escape(id) + '"]');
    if (node) {
      resize.observe(node);
    }
    viewport.addEventListener('scroll', schedule, {passive: true});
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      viewport.removeEventListener('scroll', schedule);
      panel.style.removeProperty('left');
      panel.style.removeProperty('top');
    };
  });
  return <section ref={ref} className="actions node-actions" aria-label="編集操作">{children}</section>;
}

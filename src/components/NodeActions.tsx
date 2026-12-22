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
    if (!panel || !shell || !viewport) return;
    const toolbar = panel;
    const editor = shell;
    const map = viewport;
    let frame = 0;

    /** @brief Move the dock after scroll, resize, or a layout update. */
    function place() {
      const node = map.querySelector('[data-map-node="' + CSS.escape(id) + '"]');
      if (!node) return;
      const box = node.getBoundingClientRect();
      const bounds = map.getBoundingClientRect();
      const base = editor.getBoundingClientRect();
      const width = toolbar.offsetWidth;
      const height = toolbar.offsetHeight;
      if (!wide) {
        toolbar.style.left = Math.max(8, (bounds.width - width) / 2 + bounds.left - base.left) + 'px';
        toolbar.style.top = Math.max(bounds.top, bounds.bottom - height - 8) - base.top + 'px';
        return;
      }
      const x = Math.max(bounds.left + 8, Math.min(box.x + box.width / 2 - width / 2, bounds.right - width - 8));
      const obstacles = Array.from(map.querySelectorAll('[data-map-node], .note, .node-branch-control'), item => item.getBoundingClientRect())
        .filter(item => item.right > x - 4 && item.left < x + width + 4);
      const bottom = bounds.bottom + (toolbar.classList.contains('docked') ? height : 0);
      const candidates = [box.bottom + 10, box.top - height - 10, bounds.top + 6, bottom - height - 6,
        ...obstacles.map(item => item.bottom + 6)];
      const y = candidates.find(top => top >= bounds.top + 6 && top + height <= bottom - 6 &&
        obstacles.every(item => item.bottom <= top - 4 || item.top >= top + height + 4));
      toolbar.classList.toggle('docked', y === undefined);
      if (y !== undefined) {
        toolbar.style.left = x - base.left + 'px';
        toolbar.style.top = y - base.top + 'px';
      }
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
      panel.classList.remove('docked');
      panel.style.removeProperty('left');
      panel.style.removeProperty('top');
    };
  });
  return <section ref={ref} className="actions node-actions" aria-label="編集操作">{children}</section>;
}

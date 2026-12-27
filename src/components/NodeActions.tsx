/** @file @brief Position node actions near their selection without reducing the map viewport. */
import {useLayoutEffect, useRef, type ReactNode} from 'react';

/** @brief Keep the toolbar under the selection, above it if space is limited.
 * @param [in] props Selected ancestor and the action buttons.
 * @return Floating toolbar within the editor shell.
 */
export function NodeActions({id, children}: {id: string; children: ReactNode}) {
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
      const gap = 8;
      const centerX = box.left + (box.width - width) / 2;
      const centerY = box.top + (box.height - height) / 2;
      const right = bounds.left + map.clientWidth;
      const bottom = bounds.top + map.clientHeight + (toolbar.classList.contains('docked') ? height : 0);
      const obstacles = Array.from(map.querySelectorAll('[data-map-node], .note, .node-branch-control'), item => item.getBoundingClientRect())
        .filter(rect => rect.right > bounds.left && rect.left < right && rect.bottom > bounds.top && rect.top < bottom)
        .sort((a, b) => a.top - b.top);
      // Search the free vertical intervals at the center, edges and sides of the selection.
      const branch = node.parentElement?.querySelector('.node-branch-control')?.getBoundingClientRect();
      const columns = [centerX, box.left, box.right - width, (branch?.right ?? box.right) + gap, box.left - width - gap];
      const positions = new Set(columns.map(x => Math.max(bounds.left + gap, Math.min(x, right - width - gap))));
      let best = Infinity;
      for (const x of positions) {
        let start = bounds.top + gap;
        for (const rect of [...obstacles, {left: bounds.left, right, top: bottom, bottom}]) {
          if (rect.right <= x - 4 || rect.left >= x + width + 4) continue;
          const end = rect.top - height - gap;
          if (end >= start) {
            const y = Math.max(start, Math.min(centerY, end));
            const distance = Math.hypot(x - centerX, y - centerY);
            if (distance < best) {
              best = distance;
              toolbar.style.left = x - base.left + 'px';
              toolbar.style.top = y - base.top + 'px';
            }
          }
          start = Math.max(start, rect.bottom + gap);
        }
      }
      toolbar.classList.toggle('docked', !Number.isFinite(best));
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

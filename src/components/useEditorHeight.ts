/** @file @brief Keep the active edit form visible above a mobile software keyboard. */
import {useEffect, useState} from 'react';

/** @brief Follow keyboard panning without moving the footer.
 * @return Visible editor bounds at normal page scale. */
export function useEditorHeight() {
  const [bounds, setBounds] = useState<{maxHeight: number; marginTop: number}>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !window.matchMedia('(pointer: coarse)').matches) return;

    /** @brief Keep the editor inside the visible viewport without disabling zoom. */
    function measure() {
      setBounds(Math.abs(viewport!.scale - 1) <= .01 ? {
        maxHeight: Math.round(viewport!.height),
        marginTop: Math.max(0, Math.round(viewport!.offsetTop)),
      } : undefined);
    }
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
    };
  }, []);
  return bounds;
}

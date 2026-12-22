/** @file @brief Keep the active edit form visible above a mobile software keyboard. */
import {useEffect, useState} from 'react';

/** @brief Follow the visual viewport while editing on a touch device. */
export function useEditorHeight(editing: boolean) {
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!editing || !viewport || !window.matchMedia('(pointer: coarse)').matches) {
      setHeight(undefined);
      return;
    }

    /** @brief Keep the editor inside the visible viewport without disabling zoom. */
    function measure() {
      setHeight(Math.abs(viewport!.scale - 1) <= .01 ? Math.round(viewport!.height) : undefined);
    }
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
    };
  }, [editing]);
  return height;
}

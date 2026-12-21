/** @file @brief Map view restoration and persistence independently of the document editor. */
import {useCallback, useEffect, useRef, useState} from 'react';
import {Tree} from '../domain/document.ts';
import {foldedIds} from '../domain/map-view.ts';
import type {Platform, Snapshot} from '../platform/types.ts';

/** @brief Retain presentation state across reloads without adding edit history. */
export function useMapRecovery(platform: Platform, state?: Snapshot) {
  const [zoom, setZoom] = useState(1);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const mapScroll = useRef({left: 0, top: 0});
  const saveMapSoon = useRef<() => void>(() => {});

  /** @brief Reconstitute folded branch IDs from persistent index paths. */
  const restoreMap = useCallback((snapshot: Snapshot) => {
    const map = platform.readMapView?.();
    if (!map) return;
    setZoom(map.zoom);
    mapScroll.current = {left: map.left, top: map.top};
    setFolded(foldedIds(snapshot.doc.roots, map.folded));
  }, [platform]);

  useEffect(() => {
    if (!state || !platform.writeMapView) return;
    const {doc, revision} = state;
    let timer: number | undefined;
    /** @brief Persist current view settings on scroll idle or before the browser closes. */
    function saveView() {
      window.clearTimeout(timer);
      const paths = [...folded].flatMap(node => {
        const path = Tree.pathFor(doc.roots, node);
        return path ? [path] : [];
      });
      platform.writeMapView?.({zoom, ...mapScroll.current, folded: paths}, revision);
    }
    saveMapSoon.current = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(saveView, 150);
    };
    saveMapSoon.current();
    window.addEventListener('pagehide', saveView);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', saveView);
    };
  }, [platform, state?.doc, state?.revision, zoom, folded]);


  /** @brief Remember the map position without touching the document. */
  function trackScroll(left: number, top: number) {
    mapScroll.current = {left, top};
    saveMapSoon.current();
  }

  return {zoom, setZoom, folded, setFolded, mapScroll, restoreMap, trackScroll};
}

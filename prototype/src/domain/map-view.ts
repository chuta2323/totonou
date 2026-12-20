/** @file @brief Map viewport settings and stable node paths. */
import {ROOT_ID, type Node} from './document.ts';

/** @brief Map settings stored separately from document content and edit history. */
export interface MapView {
  zoom: number;
  left: number;
  top: number;
  folded: number[][];
}

/** @brief Resolve a saved node path without trusting generated node IDs. */
export function nodeAtPath(roots: Node[], path: number[]): Node | undefined {
  let node: Node | undefined;
  for (const index of path) {
    node = roots[index];
    if (!node) return;
    roots = node.children;
  }
  return node;
}

/** @brief Restore folded branches that still exist and contain children. */
export function foldedIds(roots: Node[], paths: number[][]): Set<string> {
  const ids = new Set<string>();
  for (const path of paths) {
    if (!path.length && roots.length) {
      ids.add(ROOT_ID);
    } else {
      const node = nodeAtPath(roots, path);
      if (node?.children.length) {
        ids.add(node.id);
      }
    }
  }
  return ids;
}

/** @brief Accept supported legacy and current map settings without affecting document recovery. */
export function parseMapView(view: unknown, folded: unknown): MapView | undefined {
  if (!view || typeof view !== 'object') return;
  const {zoom, left, top} = view as Partial<MapView>;
  if (typeof zoom !== 'number' || !Number.isFinite(zoom) || zoom < 0.05 || zoom > 2.5 ||
      typeof left !== 'number' || !Number.isFinite(left) || left < 0 || left > 100_000_000 ||
      typeof top !== 'number' || !Number.isFinite(top) || top < 0 || top > 100_000_000) return;
  const paths = Array.isArray(folded) ? folded.slice(0, 3001).filter((path): path is number[] =>
    Array.isArray(path) && path.length <= 80 && path.every(index => Number.isSafeInteger(index) && index >= 0)) : [];
  return {zoom, left, top, folded: paths};
}

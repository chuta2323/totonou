/** @file @brief Icons used by the editor toolbar and selection controls. */
const PATHS = {
  new: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z M14 2v6h6 M12 12v6 M9 15h6',
  open: 'M2 18V5a2 2 0 0 1 2-2h5l3 3h7a2 2 0 0 1 2 2 M2 18l3-7h17l-3 9H4a2 2 0 0 1-2-2Z',
  save: 'M5 3h12l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M7 3v6h9V3 M7 21v-8h10v8',
  clipboard: 'M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-1 M9 3h6v4H9Z M15 5h2a2 2 0 0 1 2 2v2 M10 14h12 M18 10l4 4-4 4',
  print: 'M6 8V3h12v5 M6 18H4a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2 M6 14h12v7H6Z M17 11h1',
  undo: 'M9 6 3 12l6 6 M3 12h12a5 5 0 0 1 5 5v2',
  redo: 'm15 6 6 6-6 6 M21 12H9a5 5 0 0 0-5 5v2',
  keyboard: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h1m3 0h1m3 0h1m3 0h1M6 12h1m3 0h1m3 0h1m3 0h1M7 15h10',
  map: 'M3 11h5v4H3zm13-7h5v4h-5zm0 14h5v4h-5zM8 13h4V6h4m-4 7v7h4',
  markdown: 'M3 17V7l4 5 4-5v10M17 7v10m-3-3 3 3 3-3',
  fit: 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6',
  align: 'M3 4v16M7 5h8M7 12h13M7 19h10',
  focus: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M10 10h4v4h-4z',
  edit: 'm15 5 4 4M4 20l4-1L20 7l-4-4L4 15z',
  add: 'M12 5v14M5 12h14',
  image: 'M3 4h18v16H3zm0 13 5-5 4 4 4-6 5 7M8 8h.01',
  table: 'M3 4h18v16H3zm0 5h18m-18 5h18M10 4v16m6-16v16',
  code: 'm7 6-5 6 5 6m10-12 5 6-5 6M14 4l-4 16',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  paste: 'M9 5H5v16h14V5h-4M9 3h6v4H9z',
  note: 'M3 4h18v14H8l-5 4zm4 5h10M7 13h7',
  arrow: 'M4 19 20 5m-7 0h7v7',
  fold: 'm5 9 7 7 7-7',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1',
  ordered: 'M9 6h12M9 12h12M9 18h12M3 4h1v4m-2 0h4m-4 4h4l-4 4h4',
  task: 'M3 4h7v7H3zm1 11 2 2 4-4m3-6h8m-8 10h8',
  remove: 'M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6M10 10v7m4-7v7',
} as const;

/** @brief Show a toolbar glyph. The containing button supplies its accessible name.
 * @param [in] props Icon selection.
 * @return Decorative SVG.
 */
export function EditorIcon({name}: {name: keyof typeof PATHS}) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]}/>
  </svg>;
}

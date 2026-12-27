/** @file @brief Interactive display of the current document layout. */
import {useEffect, useLayoutEffect, useState, useRef, type DragEvent, Fragment} from 'react';
import {dropPosition, useMapTouch} from './useMapTouch.ts';
import {createEdgeScroll} from './map-edge-scroll.ts';
import {useViewportPan} from './useViewportPan.ts';
import {useMapZoom} from './useMapZoom.ts';
import {ROOT_ID, Tree} from '../domain/document.ts';

const CONTROL_WIDTH = 26;
export {CONTROL_WIDTH};

/** @brief Render the computed layout and forward selection gestures. */
export function Mindmap({connector, activeEnd, pickArrow, layout, selected, select, edit, move, disabled, zoom, changeZoom, initialScroll, onScroll, focus, toggleTask, fitRef, addChild, foldBranch, folded, finishOnBackground, openActions, editNote, inlineEdit, inlineId}: {
  connector?: {from: string; to: string};
  activeEnd?: 'from' | 'to';
  pickArrow?: (from: string, to: string, end: 'from' | 'to') => void;
  layout: ReturnType<typeof Tree.layout>;
  selected: string;
  select: (id: string) => void;
  edit: (id: string) => void;
  move: (id: string, target: string, position: 'before' | 'after' | 'child') => void;
  disabled: boolean;
  zoom: number;
  changeZoom: (zoom: number) => void;
  initialScroll: {left: number; top: number};
  onScroll: (left: number, top: number) => void;
  focus?: ReadonlySet<string>;
  toggleTask?: (id: string, checked: boolean, body: string) => void;
  addChild?: (id: string) => void;
  foldBranch?: (id: string) => void;
  folded: ReadonlySet<string>;
  finishOnBackground: () => void;
  openActions: (id: string) => void;
  editNote: (id: string) => void;
  inlineEdit?: React.ReactNode;
  inlineId?: string;
  fitRef: React.RefObject<(() => void) | undefined>;
}) {
  const viewport = useMapZoom(zoom, changeZoom);
  useViewportPan(viewport, !connector);
  const connection = connector && layout.crossLinks.find(edge =>
    (edge.from.id ?? ROOT_ID) === connector.from && (edge.to.id ?? ROOT_ID) === connector.to);
  const ends = connection && Tree.crossEnds(connection);
  const [pointer, setPointer] = useState<{x: number; y: number; node?: string}>();
  const origin = useRef<{x: number; y: number} | undefined>(undefined);
  useEffect(() => { setPointer(undefined); }, [connection]);

  const touch = useMapTouch(viewport, disabled, move, edit, openActions);
  const dragged = useRef<string | null>(null);
  const scroll = useRef<ReturnType<typeof createEdgeScroll> | undefined>(undefined);
  const [dropHint, setDropHint] = useState<{id: string; position: 'before' | 'after' | 'child'}>();
  useEffect(() => {
    const element = viewport.current;
    if (!element || disabled) return;
    const scrolling = createEdgeScroll(element, updateDropHint);
    scroll.current = scrolling;
    return () => {
      scrolling.stop();
      scroll.current = undefined;
    };
  }, [disabled, viewport]);

  /** @brief Recalculate the target after the pointer or the map moves. */
  function updateDropHint(x: number, y: number) {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-map-node]');
    const id = element?.dataset.mapNode;
    if (!element || !id || id === ROOT_ID || id === dragged.current || !viewport.current?.contains(element)) {
      setDropHint(undefined);
      return;
    }
    setDropHint({id, position: dropPosition(element.getBoundingClientRect(), y)});
  }

  /** @brief Clear visual drag feedback and release the scrolling animation. */
  function endDrag() {
    dragged.current = null;
    scroll.current?.stop();
    setDropHint(undefined);
  }
  useLayoutEffect(() => {
    viewport.current?.scrollTo(initialScroll.left, initialScroll.top);
  }, []);

  const editorNode = inlineId && layout.nodes.find(node => (node.id ?? ROOT_ID) === inlineId);
  useLayoutEffect(() => {
    const map = viewport.current;
    if (!map || !editorNode) return;
    /** @brief Scroll only the map, keeping the editor above a resized software keyboard. */
    function reveal() {
      const editor = map!.querySelector<HTMLElement>('.map-inline-box');
      if (!editor || !editor.contains(document.activeElement)) return;
      const rect = editor.getBoundingClientRect();
      const bounds = map!.getBoundingClientRect();
      const right = bounds.left + map!.clientWidth;
      const bottom = bounds.top + map!.clientHeight;
      if (rect.left < bounds.left + 8 || rect.width > map!.clientWidth - 16) {
        map!.scrollLeft += rect.left - bounds.left - 8;
      } else if (rect.right > right - 8) {
        map!.scrollLeft += rect.right - right + 8;
      }
      const field = editor.querySelector('textarea');
      if (rect.height > map!.clientHeight - 16 && field) {
        // A long input may not fit; follow its caret instead of scrolling the entire page.
        const lineHeight = parseFloat(getComputedStyle(field).lineHeight) || 20;
        const lines = field.value.slice(0, field.selectionEnd).split('\n').length;
        const caret = Math.min(rect.bottom, rect.top + (lines * lineHeight + 16) * zoom);
        if (caret > bottom - 8) {
          map!.scrollTop += caret - bottom + 8;
        } else if (caret < bounds.top + 8) {
          map!.scrollTop += caret - bounds.top - 8;
        }
      } else if (rect.top < bounds.top + 8) {
        map!.scrollTop += rect.top - bounds.top - 8;
      } else if (rect.bottom > bottom - 8) {
        map!.scrollTop += rect.bottom - bottom + 8;
      }
    }
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(map);
    return () => resize.disconnect();
  }, [viewport, editorNode, zoom]);

  useLayoutEffect(() => {
    fitRef.current = () => {
      const element = viewport.current;
      if (!element) return;
      changeZoom(Math.max(0.05, Math.min(1, element.clientWidth / layout.width, element.clientHeight / layout.height)));
      element.scrollTo(0, 0);
      onScroll(0, 0);
    };
    return () => { fitRef.current = undefined; };
  }, [layout, changeZoom, fitRef, onScroll]);

  /** @brief Move within the map using one of three drop zones on a target. */
  function drop(event: DragEvent<HTMLButtonElement>, target: string) {
    if (disabled || !dragged.current || target === ROOT_ID) return;
    event.preventDefault();
    move(dragged.current, target, dropPosition(event.currentTarget.getBoundingClientRect(), event.clientY));
    endDrag();
  }

  return <main ref={viewport} className="map-viewport" aria-label="マインドマップ"
    onPointerDown={event => {
      if (inlineEdit && event.target instanceof Element && event.target.closest('button')) {
        // Keep the keyboard open when confirming a label by selecting a node or its child control.
        event.preventDefault();
      }
    }}
    onClick={event => {
      if (event.target instanceof Element && !event.target.closest('button, a, textarea, input, select, [contenteditable]')) {
        finishOnBackground();
      }
    }}
    onDragOver={event => {
      if (disabled || !dragged.current) return;
      updateDropHint(event.clientX, event.clientY);
      scroll.current?.move(event.clientX, event.clientY);
    }}
    onDragLeave={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX <= rect.left || event.clientX >= rect.right || event.clientY <= rect.top || event.clientY >= rect.bottom) {
        scroll.current?.stop();
        setDropHint(undefined);
      }
    }}
    onScroll={event => onScroll(event.currentTarget.scrollLeft, event.currentTarget.scrollTop)}>
    <div className="map-extent" style={{width: layout.width * zoom, height: layout.height * zoom}}>
    <div className="map-canvas" style={{width: layout.width, height: layout.height, transform: `scale(${zoom})`}}>
    <svg width={layout.width} height={layout.height} aria-label="接続線" className="edges">
      {layout.edges.map((edge, index) => <path key={index} d={Tree.edgePath(edge)}
      className={focus && !focus.has(edge.to.id ?? ROOT_ID) ? 'dimmed' : undefined}/>)}
      {layout.crossLinks.map((edge, index) => {
        const from = edge.from.id ?? ROOT_ID;
        const to = edge.to.id ?? ROOT_ID;
        const path = Tree.crossPath(edge);
        return <g key={index} className={focus && (!focus.has(from) || !focus.has(to)) ? 'dimmed' : undefined}>
          <path d={path} className={edge === connection ? 'arrow selected-arrow' : 'arrow'}/>
          {pickArrow && <path d={path} className="arrow-hit" role="button" tabIndex={0}
            aria-label={`矢印を選択: ${edge.from.text} → ${edge.to.text}`}
            onClick={event => {event.stopPropagation(); pickArrow(from, to, 'to');}}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                pickArrow(from, to, 'to');
              }
            }}/>}
        </g>;
      })}
      {ends && pointer && <line className="connector-preview" x1={activeEnd === 'from' ? ends.x2 : ends.x1}
        y1={activeEnd === 'from' ? ends.y2 : ends.y1} x2={pointer.x} y2={pointer.y}/>}
    </svg>
    {layout.nodes.map(node => {
      const id = node.id ?? ROOT_ID;
      const showFold = node.childCount > 0 && Boolean(foldBranch);
      return <div key={id} className={focus && !focus.has(id) ? 'dimmed' : undefined}>
        <button data-connector-target={pointer?.node === id || undefined} data-map-node={id} data-root={node.root} data-drop={touch.destination?.id === id ? touch.destination.position : dropHint?.id === id ? dropHint.position : undefined}
          className={'node' + (node.root ? ' root' : '') + (selected === id ? ' selected' : '') + (touch.active === id ? ' dragging' : '')}
          style={{left: node.x, top: node.y, width: node.w, height: node.h, paddingLeft: node.task ? 6 + CONTROL_WIDTH : undefined, visibility: inlineId === id ? 'hidden' : undefined}}
          onClick={event => {
            if (!inlineEdit) {
              event.currentTarget.focus({preventScroll: true});
            }
            select(id);
          }} onDoubleClick={() => edit(id)}
          onContextMenu={event => {
            if (!disabled && !event.defaultPrevented) {
              event.preventDefault();
              openActions(id);
            }
          }}
          draggable={!disabled && !node.root}
          onDragStart={event => {
            dragged.current = id;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', node.text);
          }}
          onDragEnd={endDrag}
          onDragOver={event => {
            if (!disabled && !node.root && dragged.current && dragged.current !== id) {
              event.preventDefault();
            }
          }}
          onDrop={event => drop(event, id)}>
          {node.image ? <img src={node.image.src} alt={node.image.alt}/> : node.table
            ? <span className="node-table" style={{gridTemplateColumns: `repeat(${node.table.align.length}, minmax(0, 1fr))`}}>
                {node.table.rows.flatMap((row, rowIndex) => row.map((cell, col) =>
                  <span key={rowIndex + ':' + col} className={rowIndex === 0 ? 'table-heading' : ''}
                    style={{textAlign: node.table!.align[col] as 'left' | 'center' | 'right' || 'left'}}>{cell.replace(/\\\|/g, '|')}</span>))}
              </span>
            : node.styledLines?.length ? node.styledLines.map((line, index) =>
                <Fragment key={index}>
                  {index > 0 && '\n'}
                  {line.map((run, key) => <span key={key} className={'run-' + run.kind}>{run.text}</span>)}
                </Fragment>)
              : node.lines.join('\n')}
        </button>
        {(showFold || addChild) && <button type="button" className="node-branch-control"
          disabled={zoom < 0.7}
          aria-label={showFold ? (folded.has(id) ? 'この枝を展開' : 'この枝を折りたたむ') : 'この項目の子を入力'}
          style={{left: node.x + node.w, top: node.y + (node.h - 26) / 2}}
          onClick={() => showFold ? foldBranch?.(id) : addChild?.(id)}>
          {showFold && !folded.has(id) ? '−' : '＋'}
        </button>}
        {node.task && inlineId !== id && <button type="button" className="task-toggle" disabled={!toggleTask || disabled || zoom < 0.7}
          aria-label={node.task.checked ? 'チェックを外す' : '完了にする'} aria-pressed={node.task.checked}
          style={{left: node.x + 3, top: node.y + (node.h - 26) / 2}}
          onClick={() => toggleTask?.(id, node.task!.checked, node.task!.body)}>{node.task.checked ? '☑' : '☐'}</button>}
        {node.noteBox && <button type="button" className="note" disabled={disabled || zoom < 0.7} aria-label={'注釈を表示・編集: ' + node.note} onClick={() => editNote(id)} style={{left: node.noteBox.x, top: node.noteBox.y, width: node.noteBox.w, height: node.noteBox.h}}>{node.note}</button>}
      </div>;
    })}
    {connector && ends && pickArrow && (['from', 'to'] as const).map(end =>
      <button key={end} className="connector-handle" aria-label={end === 'from' ? '始点を変更' : '終点を変更'}
        aria-pressed={activeEnd === end}
        style={{left: end === 'from' ? ends.x1 : ends.x2, top: end === 'from' ? ends.y1 : ends.y2,
          transform: `translate(-50%, -50%) scale(${1 / zoom})`}}
        onClick={event => {
          if (event.detail === 0) {
            pickArrow(connector.from, connector.to, end);
          }
        }}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          origin.current = {x: event.clientX, y: event.clientY};
          pickArrow(connector.from, connector.to, end);
        }}
        onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId) || !origin.current) return;
          if (Math.hypot(event.clientX - origin.current.x, event.clientY - origin.current.y) < 5) return;
          const box = event.currentTarget.parentElement!.getBoundingClientRect();
          const node = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-map-node]');
          setPointer({x: (event.clientX - box.left) / zoom, y: (event.clientY - box.top) / zoom, node: node?.dataset.mapNode});
        }}
        onPointerCancel={() => {origin.current = undefined; setPointer(undefined);}}
        onPointerUp={event => {
          const start = origin.current;
          origin.current = undefined;
          setPointer(undefined);
          if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
          const node = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-map-node]');
          if (node?.dataset.mapNode) {
            select(node.dataset.mapNode);
          }
        }}/>)}
    {editorNode && inlineEdit && <div className="map-inline-box" style={{left: editorNode.x, top: editorNode.y, width: editorNode.w, height: editorNode.h}}>{inlineEdit}</div>}
    </div></div>
  </main>;
}

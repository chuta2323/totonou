/** @file @brief Interactive display of the current document layout. */
import {useLayoutEffect, useRef, type DragEvent} from 'react';
import {dropPosition, useMapTouch} from './useMapTouch.ts';
import {useMapZoom} from './useMapZoom.ts';
import {ROOT_ID, Tree} from '../domain/document.ts';

/** @brief Render the computed layout and forward selection gestures. */
export function Mindmap({layout, selected, select, edit, move, disabled, zoom, changeZoom, initialScroll, onScroll, focus, toggleTask, fitRef}: {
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
  fitRef: React.RefObject<(() => void) | undefined>;
}) {
  const viewport = useMapZoom(zoom, changeZoom);
  const touch = useMapTouch(viewport, disabled, move, edit);
  const dragged = useRef<string | null>(null);
  useLayoutEffect(() => {
    viewport.current?.scrollTo(initialScroll.left, initialScroll.top);
  }, []);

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
    dragged.current = null;
  }

  return <main ref={viewport} className="map-viewport" aria-label="マインドマップ"
    onScroll={event => onScroll(event.currentTarget.scrollLeft, event.currentTarget.scrollTop)}>
    <div className="map-extent" style={{width: layout.width * zoom, height: layout.height * zoom}}>
    <div className="map-canvas" style={{width: layout.width, height: layout.height, transform: `scale(${zoom})`}}>
    <svg width={layout.width} height={layout.height} aria-label="接続線" className="edges">
      {layout.edges.map((edge, index) => <path key={index} d={Tree.edgePath(edge)}
      className={focus && !focus.has(edge.to.id ?? ROOT_ID) ? 'dimmed' : undefined}/>)}
      {layout.crossLinks.map((edge, index) => <path key={index} d={Tree.crossPath(edge)} className={'arrow' + (focus && (!focus.has(edge.from.id ?? ROOT_ID) || !focus.has(edge.to.id ?? ROOT_ID)) ? ' dimmed' : '')}/>)}
    </svg>
    {layout.nodes.map(node => {
      const id = node.id ?? ROOT_ID;
      return <div key={id} className={focus && !focus.has(id) ? 'dimmed' : undefined}>
        <button data-map-node={id} data-root={node.root} data-drop={touch.destination?.id === id ? touch.destination.position : undefined}
          className={'node' + (node.root ? ' root' : '') + (selected === id ? ' selected' : '') + (touch.active === id ? ' dragging' : '')}
          style={{left: node.x, top: node.y, width: node.w, height: node.h}}
          onClick={() => select(id)} onDoubleClick={() => edit(id)}
          draggable={!disabled && !node.root}
          onDragStart={event => {
            dragged.current = id;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', node.text);
          }}
          onDragEnd={() => { dragged.current = null; }}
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
            : node.lines.join('\n')}
        </button>
        {node.task && toggleTask && <button type="button" className="task-toggle" disabled={disabled || zoom < 0.7}
          aria-label={node.task.checked ? 'チェックを外す' : '完了にする'} aria-pressed={node.task.checked}
          style={{left: node.x + node.w, top: node.y + (node.h - 26) / 2}}
          onClick={() => toggleTask(id, node.task!.checked, node.task!.body)}>{node.task.checked ? '☑' : '☐'}</button>}
        {node.noteBox && <small className="note" style={{left: node.noteBox.x, top: node.noteBox.y, width: node.noteBox.w, height: node.noteBox.h}}>{node.note}</small>}
      </div>;
    })}
    </div></div>
  </main>;
}

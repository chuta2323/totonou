/** @file @brief Interactive display of the current document layout. */
import {useRef, type DragEvent} from 'react';
import {ROOT_ID, Tree} from '../domain/document.ts';

/** @brief Render the computed layout and forward selection gestures. */
export function Mindmap({layout, selected, select, edit, move, disabled}: {
  layout: ReturnType<typeof Tree.layout>;
  selected: string;
  select: (id: string) => void;
  edit: (id: string) => void;
  move: (id: string, target: string, position: 'before' | 'after' | 'child') => void;
  disabled: boolean;
}) {
  const dragged = useRef<string | null>(null);

  /** @brief Move within the map using one of three drop zones on a target. */
  function drop(event: DragEvent<HTMLButtonElement>, target: string) {
    if (disabled || !dragged.current || target === ROOT_ID) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const relative = (event.clientY - bounds.top) / bounds.height;
    move(dragged.current, target, relative < 0.25 ? 'before' : relative > 0.75 ? 'after' : 'child');
    dragged.current = null;
  }

  return <main aria-label="マインドマップ">
    <svg width={layout.width} height={layout.height} aria-label="接続線" className="edges">
      {layout.edges.map((edge, index) => <path key={index} d={Tree.edgePath(edge)}/>)}
      {layout.crossLinks.map((edge, index) => <path key={index} d={Tree.crossPath(edge)} className="arrow"/>)}
    </svg>
    {layout.nodes.map(node => {
      const id = node.id ?? ROOT_ID;
      return <div key={id}>
        <button className={'node' + (node.root ? ' root' : '') + (selected === id ? ' selected' : '')}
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
          {node.image ? <img src={node.image.src} alt={node.image.alt}/> : node.lines.join('\n')}
        </button>
        {node.noteBox && <small className="note" style={{left: node.noteBox.x, top: node.noteBox.y, width: node.noteBox.w, height: node.noteBox.h}}>{node.note}</small>}
      </div>;
    })}
  </main>;
}

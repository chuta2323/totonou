/** @file @brief Interactive display of the current document layout. */
import {ROOT_ID, Tree} from '../domain/document.ts';

/** @brief Render the computed layout and forward selection gestures. */
export function Mindmap({layout, selected, select, edit}: {
  layout: ReturnType<typeof Tree.layout>;
  selected: string;
  select: (id: string) => void;
  edit: (id: string) => void;
}) {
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
          onClick={() => select(id)} onDoubleClick={() => edit(id)}>
          {node.image ? <img src={node.image.src} alt={node.image.alt}/> : node.lines.join('\n')}
        </button>
        {node.noteBox && <small className="note" style={{left: node.noteBox.x, top: node.noteBox.y, width: node.noteBox.w, height: node.noteBox.h}}>{node.note}</small>}
      </div>;
    })}
  </main>;
}

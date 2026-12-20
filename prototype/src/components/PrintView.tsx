/** @file @brief Print the complete document without editor chrome. */
import {useEffect, useRef} from 'react';
import {Tree, type Document} from '../domain/document.ts';
import Preview from './Markdown/preview.mjs';

/** @brief Prepare print content before invoking the browser print dialog. */
export function PrintView({doc, markdown, finish}: {doc: Document; markdown: boolean; finish: () => void}) {
  const area = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = area.current;
    if (!target) return;
    let active = true;
    let url: string | undefined;
    if (markdown) {
      Preview.render(target, doc.originalMarkdown ?? Tree.toMarkdown(doc));
    } else {
      url = URL.createObjectURL(new Blob([Tree.toSvg(doc)], {type: 'image/svg+xml'}));
      const image = document.createElement('img');
      image.alt = doc.title;
      image.src = url;
      target.replaceChildren(image);
    }

    window.addEventListener('afterprint', finish);
    const images = Array.from(target.querySelectorAll('img'));
    void Promise.allSettled(images.map(image => image.decode())).then(() => {
      if (active) {
        window.print();
      }
    });
    return () => {
      active = false;
      window.removeEventListener('afterprint', finish);
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  }, [doc, markdown, finish]);

  return <div className="print-view" ref={area} aria-hidden="true"/>;
}

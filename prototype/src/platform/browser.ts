/** @file @brief Isolated browser persistence and logical edit history. */
import {readDocument,writeDocument,Tree,type Document} from '../domain/document.ts';
import ImageExport from './browser/image-export.mjs';
import type {Platform, Snapshot} from './types.ts';

/** @brief Create a browser host with a single recovery document.
 * @return Browser platform */
export function browserPlatform(): Platform {
  const key = 'totonou-phase1:' + new URL('./', location.href).pathname + ':document';
  let baseline: string|null = null;
  let blocked = false;
  let state: Snapshot = {doc:readDocument('# 無題\n- 項目\n','markdown'),revision:0,status:'編集できます',format:'json'};
  delete state.doc.originalMarkdown;
  const undo: Document[] = [], redo: Document[] = [];
  const sizes = new WeakMap<Document, number>();
  let listener: (value:Snapshot)=>void = ()=>{};
  try {
    baseline = localStorage.getItem(key);
    if (baseline !== null) {
      state.doc = readDocument(baseline, 'json');
    } else if (!new URLSearchParams(location.search).has('no-recovery')) {
      const previousKey = 'totonou:recovery:' + new URL('./', location.href).pathname;
      const previous = localStorage.getItem(previousKey);
      if (previous !== null) {
        const record = JSON.parse(previous);
        if (record.version !== 1 || !record.document) throw Error('現行版の復元データを読み取れません。');
        state.doc = readDocument(JSON.stringify(record.document), 'json');
        state.status = '現行版の保存文書を読み込みました。';
      }
    }
  } catch {
    blocked = true;
    state.status = '復元失敗。既存の保存データは上書きしません。';
  }
  /** @brief Reflect document state and history availability. */
  function publish() {
    listener({...state,canUndo:undo.length>0,canRedo:redo.length>0});
  }
  /** @brief Persist the current document without overwriting changes from other tabs. */
  function persist() {
    try {
      if (blocked || localStorage.getItem(key)!==baseline) {
        blocked = true;
        throw Error('保存領域が競合しています。');
      }
      const raw = writeDocument(state.doc,'json');
      if (raw.length>8_000_000) throw Error('保存容量の上限です。');
      localStorage.setItem(key,raw);
      baseline = raw;
      state.status = '自動保存済み';
    } catch {
      state.status = '自動保存不可。JSONを出力してください。';
    }
  }
  /** @brief Apply a new document and persist it.
   * @param [in] doc Document */
  function replace(doc: Document) {
    state = {...state,doc,revision:state.revision+1};
    persist();
    publish();
  }
  /** @brief Bound retained edit history.
   * @param [in,out] list History
   * @param [in] doc Previous document */
  function remember(list: Document[], doc: Document) {
    if (!sizes.has(doc)) {
      sizes.set(doc, writeDocument(doc, 'json').length);
    }
    list.push(doc);
    let size = list.reduce((sum, item) => sum + sizes.get(item)!, 0);
    while (list.length > 60 || (list.length > 1 && size > 4_000_000)) {
      size -= sizes.get(list.shift()!)!;
    }
  }
  /** @brief Download a locally generated file. */
  function download(body: string | Blob, filename: string, mimeType: string) {
    const url = URL.createObjectURL(body instanceof Blob ? body : new Blob([body], {type: mimeType}));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return {
    kind:'browser',
    subscribe(fn){listener=fn;publish();return ()=>{listener=()=>{};};},
    start(){},
    commit(doc,revision){if(revision!==state.revision)return;remember(undo,state.doc);redo.length=0;replace(doc);},
    save() {
      download(writeDocument(state.doc, 'json'), 'totonou.json', 'application/json');
    },
    async exportFile(format) {
      try {
        const doc = state.doc;
        if (format === 'png') {
          download(await ImageExport.create(Tree.toSvg(doc)), 'totonou.png', 'image/png');
          return;
        }
        const exports = {
          md: () => [Tree.toMarkdown(doc), 'text/markdown'],
          opml: () => [Tree.toOpml(doc), 'text/xml'],
          svg: () => [Tree.toSvg(doc), 'image/svg+xml'],
        };
        const [body, type] = exports[format]();
        download(body, 'totonou.' + format, type);
        if (format !== 'svg' && doc.crossLinks?.length) {
          state.status = '書き出しました。矢印を残すにはJSONでも保存してください。';
          publish();
        }
      } catch (error) {
        state.status = String(error);
        publish();
      }
    },
    undo(){const prev=undo.pop();if(prev){remember(redo,state.doc);replace(prev);}},
    redo(){const next=redo.pop();if(next){remember(undo,state.doc);replace(next);}},
    async open(file){
      const revision=state.revision;
      try {
        const raw=await file.text();
        const format = file.name.split('.').pop()?.toLowerCase();
        const doc = format === 'opml' || format === 'mm' || format === 'txt'
          ? Tree.parse(raw, format === 'mm' ? 'mindmap' : format === 'txt' ? 'outline' : 'opml', file.name)
          : readDocument(raw, format === 'md' ? 'markdown' : 'json', file.name);
        delete doc.originalMarkdown;
        if(revision!==state.revision)throw Error('読み込み中に変更されました。');
        remember(undo,state.doc);redo.length=0;replace(doc);
      } catch(error){state.status=String(error);publish();}
    }
  };
}

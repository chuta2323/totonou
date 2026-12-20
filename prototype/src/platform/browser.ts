/** @file @brief Isolated browser persistence and logical edit history. */
import {readDocument,writeDocument,Tree,type Document} from '../domain/document.ts';
import {parseMapView, type MapView} from '../domain/map-view.ts';
import {readLegacyDraft} from './browser/legacy-draft.ts';
import ImageExport from './browser/image-export.mjs';
import type {EditorDraft, Platform, Snapshot} from './types.ts';

/** @brief Create a browser host with a single recovery document.
 * @return Browser platform */
export function browserPlatform(): Platform {
  const key = 'totonou-phase1:' + new URL('./', location.href).pathname + ':document';
  const mapViewKey = key + ':map-view';
  let mapViewBaseline: string | null = null;
  let legacyView: MapView | undefined;
  const draftKey = key + ':draft';
  let draftBaseline: string | null = null;
  let legacyDraft: EditorDraft | undefined;
  const recoveryDisabled = new URLSearchParams(location.search).has('no-recovery');
  let documentStamp: {doc: Document; text: string} | undefined;
  let baseline: string|null = null;
  let blocked = false;
  let state: Snapshot = {doc:readDocument('# 無題\n- 項目\n','markdown'),revision:0,status:'編集できます',format:'json'};
  delete state.doc.originalMarkdown;
  const undo: Document[] = [], redo: Document[] = [];
  const sizes = new WeakMap<Document, number>();
  let listener: (value:Snapshot)=>void = ()=>{};
  try {
    baseline = localStorage.getItem(key);
    if (!recoveryDisabled) {
      draftBaseline = localStorage.getItem(draftKey);
      mapViewBaseline = localStorage.getItem(mapViewKey);
    }
    if (baseline !== null) {
      state.doc = readDocument(baseline, 'json');
    } else if (!recoveryDisabled) {
      const previousKey = 'totonou:recovery:' + new URL('./', location.href).pathname;
      const previous = localStorage.getItem(previousKey);
      if (previous !== null) {
        const record = JSON.parse(previous);
        if (record.version !== 1 || !record.document) throw Error('現行版の復元データを読み取れません。');
        state.doc = readDocument(JSON.stringify(record.document), 'json');
        state.status = '現行版の保存文書を読み込みました。';
        legacyView = parseMapView(record.mapViewport, record.folded);
        try {
          legacyDraft = readLegacyDraft(record, state.doc);
        } catch {
          state.status = '旧版の確定済み文書を読み込みました。入力途中の内容は旧版で確認してください。';
        }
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
      const raw = stampDocument();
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

  /** @brief Identify the exact document a draft applies to. */
  function stampDocument(): string {
    if (documentStamp?.doc !== state.doc) {
      documentStamp = {doc: state.doc, text: writeDocument(state.doc, 'json')};
      sizes.set(state.doc, documentStamp.text.length);
    }
    return documentStamp.text;
  }

  /** @brief Validate stored draft settings before restoring the draft. */
  function readDraft(): EditorDraft | undefined {
    if (blocked || recoveryDisabled) return;
    if (draftBaseline === null) return legacyDraft;
    try {
      const record = JSON.parse(draftBaseline);
      const draft = record.draft as EditorDraft;
      if (record.document !== stampDocument() || !draft ||
          !['markdown', 'rename', 'note', 'image', 'table', 'block', 'new-node'].includes(draft.kind) ||
          typeof draft.value !== 'string' || typeof draft.insert !== 'boolean' ||
          !Array.isArray(draft.path) || !draft.path.every(index => Number.isSafeInteger(index) && index >= 0)) return;
      if (draft.kind === 'new-node' && !['child', 'before', 'after'].includes(draft.placement ?? '')) return;
      if (draft.kind === 'image' || draft.kind === 'table') {
        const media = JSON.parse(draft.value);
        if (draft.kind === 'image' && (typeof media.src !== 'string' || typeof media.alt !== 'string')) return;
        if (draft.kind === 'table' && (!Array.isArray(media.rows) || !media.rows.length || !Array.isArray(media.align) ||
            !media.rows.every((row: unknown) => Array.isArray(row) && row.length === media.align.length && row.every(cell => typeof cell === 'string')))) return;
      }
      return draft;
    } catch {
      return undefined;
    }
  }

  /** @brief Store a draft without clobbering a newer one saved in another tab. */
  function writeDraft(draft: EditorDraft | undefined, revision: number) {
    if (blocked || recoveryDisabled || revision !== state.revision) return;
    try {
      if (localStorage.getItem(key) !== baseline || localStorage.getItem(draftKey) !== draftBaseline) return;
      if (draft) {
        const raw = JSON.stringify({document: stampDocument(), draft});
        localStorage.setItem(draftKey, raw);
        draftBaseline = raw;
      } else if ((draftBaseline !== null && draftBaseline !== '{"dismissed":true}') || legacyDraft) {
        // Mark a migrated draft as dismissed without deleting the old editor's record.
        if (legacyDraft) {
          draftBaseline = JSON.stringify({dismissed: true});
          localStorage.setItem(draftKey, draftBaseline);
          legacyDraft = undefined;
        } else {
          localStorage.removeItem(draftKey);
          draftBaseline = null;
        }
      }
    } catch {
      state.status = '入力途中の内容を復元用に保存できませんでした。';
      publish();
    }
  }

  /** @brief Read map settings only for the document they were recorded with. */
  function readMapView(): MapView | undefined {
    if (blocked || recoveryDisabled) return;
    if (!mapViewBaseline) return legacyView;
    try {
      const record = JSON.parse(mapViewBaseline);
      if (record.document !== stampDocument()) return legacyView;
      return parseMapView(record.view, record.view?.folded);
    } catch {
      return legacyView;
    }
  }

  /** @brief Preserve map settings without creating an undo step. */
  function writeMapView(view: MapView, revision: number) {
    if (blocked || recoveryDisabled || revision !== state.revision) return;
    try {
      if (localStorage.getItem(key) !== baseline || localStorage.getItem(mapViewKey) !== mapViewBaseline) return;
      const raw = JSON.stringify({document: stampDocument(), view});
      if (raw === mapViewBaseline) return;
      localStorage.setItem(mapViewKey, raw);
      mapViewBaseline = raw;
    } catch {
      // Map settings are optional; a quota error must not affect document saving.
    }
  }

  return {
    kind:'browser',
    readMapView,
    writeMapView,
    readDraft,
    writeDraft,
    subscribe(fn){listener=fn;publish();return ()=>{listener=()=>{};};},
    start(){},
    commit(doc,revision){if(revision!==state.revision)throw Error('文書が更新されています。');remember(undo,state.doc);redo.length=0;replace(doc);},
    newDocument() {
      remember(undo, state.doc);
      redo.length = 0;
      replace({title: '無題', roots: [], crossLinks: []});
    },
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

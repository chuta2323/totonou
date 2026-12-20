/** @file @brief Isolated browser persistence and logical edit history. */
import {readDocument,writeDocument,Tree,type Document} from '../domain/document.ts';
import {parseMapView, type MapView} from '../domain/map-view.ts';
import {readLegacyDraft} from './browser/legacy-draft.ts';
import type {EditorDraft, ImportFormat, Platform, Snapshot} from './types.ts';

/** @brief Create a browser host with a single recovery document.
 * @return Browser platform */
export function browserPlatform(): Platform {
  const path = new URL('./', location.href).pathname;
  const key = 'totonou-phase1:' + path + ':document';
  const backupKey = key + ':file-backup';
  const widthKey = 'totonou:node-width:' + path;
  const spacingKey = 'totonou:aligned-layout:' + path;
  const mapViewKey = key + ':map-view';
  let mapViewBaseline: string | null = null;
  let legacyView: MapView | undefined;
  const draftKey = key + ':draft';
  let draftBaseline: string | null = null;
  let ownsDraft = false;
  let recoveryDraft: string | null = null;
  let legacyDraft: EditorDraft | undefined;
  const recoveryDisabled = new URLSearchParams(location.search).has('no-recovery');
  let documentStamp: {doc: Document; text: string; identity?: string} | undefined;
  let baseline: string|null = null;
  let blocked = false;
  let state: Snapshot = {doc:readDocument('# 無題\n- 項目\n','markdown'),revision:0,status:recoveryDisabled ? '自動保存なし' : '編集できます',format:'json'};
  delete state.doc.originalMarkdown;
  const undo: Document[] = [], redo: Document[] = [];
  const sizes = new WeakMap<Document, number>();
  const initialDocument = state.doc;
  let backedUpDocument: string | undefined;
  let listener: (value:Snapshot)=>void = ()=>{};
  if (!recoveryDisabled) {
    try {
      baseline = localStorage.getItem(key);
      draftBaseline = localStorage.getItem(draftKey);
      mapViewBaseline = localStorage.getItem(mapViewKey);
      if (baseline !== null) {
        backedUpDocument = undefined;
        state.doc = readDocument(baseline, 'json');
        const backup = localStorage.getItem(backupKey);
        if (backup !== null && (backup === baseline || backup === documentIdentity())) backedUpDocument = stampDocument();
        if (backup === baseline) markJsonBackup();
      } else {
        const previousKey = 'totonou:recovery:' + path;
        const previous = localStorage.getItem(previousKey);
        if (previous !== null) {
          const record = JSON.parse(previous);
          if (record.version !== 1 || !record.document) throw Error('現行版の復元データを読み取れません。');
          state.doc = readDocument(JSON.stringify(record.document), 'json');
          backedUpDocument = record.exported === true ? stampDocument() : undefined;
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
  }
  /** @brief Reflect document state and history availability. */
  function publish() {
    listener({...state, recoveryDraft: recoveryDraft !== null,canUndo:undo.length>0,canRedo:redo.length>0});
  }
  /** @brief Persist the current document without overwriting changes from other tabs. */
  function persist() {
    if (recoveryDisabled) return;
    try {
      if (blocked || localStorage.getItem(key)!==baseline) {
        blocked = true;
        throw Error('保存領域が競合しています。');
      }
      const raw = stampDocument();
      if (raw.length>8_000_000) throw Error('保存容量の上限です。');
      if (raw !== baseline) {
        const otherDraft = localStorage.getItem(draftKey);
        if (otherDraft !== draftBaseline && otherDraft !== null && otherDraft !== '{"dismissed":true}') {
          state.status = '別のタブに入力途中の内容があります。JSONで保存してください。';
          return;
        }
        localStorage.setItem(key,raw);
        baseline = raw;
      }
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

  /** @brief Derive a filesystem-safe name from the document title.
   * @param [in] title Document title.
   * @param [in] extension Requested suffix.
   * @return Suggested filename.
   */
  function filename(title: string, extension: string): string {
    let base = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, '');
    if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(base)) {
      base = '_' + base;
    }
    return (base || 'untitled') + '.' + extension;
  }

  /** @brief Identify the exact document a draft applies to. */
  function stampDocument(): string {
    if (documentStamp?.doc !== state.doc) {
      documentStamp = {doc: state.doc, text: writeDocument(state.doc, 'json')};
      sizes.set(state.doc, documentStamp.text.length);
    }
    return documentStamp.text;
  }

  /** @brief Compute a compact content identifier for local recovery metadata. */
  function documentIdentity(): string {
    const text = stampDocument();
    const stamp = documentStamp!;
    if (stamp.identity !== undefined) return stamp.identity;
    let first = 0x811c9dc5;
    let second = 0x9e3779b9;
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      first = Math.imul(first ^ code, 0x01000193);
      second = Math.imul(second ^ code, 0x5bd1e995);
    }
    stamp.identity = [text.length, first >>> 0, second >>> 0].join(':');
    return stamp.identity;
  }

  /** @brief Associate a JSON backup with the current browser recovery record. */
  function markJsonBackup() {
    backedUpDocument = stampDocument();
    if (recoveryDisabled || blocked || baseline !== backedUpDocument) return;
    try {
      if (localStorage.getItem(key) === baseline) localStorage.setItem(backupKey, documentIdentity());
    } catch {
      // The JSON file is still available if browser storage is full.
    }
  }

  /** @brief Validate stored draft settings before restoring the draft. */
  function readDraft(): EditorDraft | undefined {
    if (blocked || recoveryDisabled) return;
    if (draftBaseline === null) {
      ownsDraft = legacyDraft !== undefined;
      return legacyDraft;
    }
    if (draftBaseline === '{"dismissed":true}') return;
    recoveryDraft = draftBaseline;
    try {
      const record = JSON.parse(draftBaseline);
      const draft = record.draft as EditorDraft;
      if ((record.identity !== documentIdentity() && record.document !== stampDocument()) || !draft ||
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
      ownsDraft = true;
      recoveryDraft = null;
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
        if (recoveryDraft !== null) return;
        const raw = JSON.stringify({identity: documentIdentity(), draft});
        localStorage.setItem(draftKey, raw);
        draftBaseline = raw;
        ownsDraft = true;
      } else if (ownsDraft && ((draftBaseline !== null && draftBaseline !== '{"dismissed":true}') || legacyDraft)) {
        ownsDraft = false;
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
      if (record.identity !== documentIdentity() && record.document !== stampDocument()) return legacyView;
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
      const raw = JSON.stringify({identity: documentIdentity(), view});
      if (raw === mapViewBaseline) return;
      localStorage.setItem(mapViewKey, raw);
      mapViewBaseline = raw;
    } catch {
      // Map settings are optional; a quota error must not affect document saving.
    }
  }

  /** @brief Parse input first, then replace the current document as a single edit.
   * @param [in] raw Pasted or decoded document.
   * @param [in] format Import format.
   * @param [in] name Optional filename.
   */
  function importText(raw: string, format: ImportFormat, name = '') {
    try {
      const knownExtension = /\.(md|markdown|opml|mm|txt|xml)$/i.test(name);
      let json = format === 'json' || (format === 'auto' && /\.json$/i.test(name));
      if (!json && format === 'auto' && !knownExtension && /^\s*\{/.test(raw)) {
        try {
          const value = JSON.parse(raw.replace(/^\uFEFF/, ''));
          json = value !== null && typeof value === 'object' && Object.hasOwn(value, 'schemaVersion');
        } catch {
          json = /^\s*\{\s*"schemaVersion"/.test(raw);
        }
      }
      const doc = json ? readDocument(raw, 'json', name) : Tree.parse(raw, format, name);
      const warnings = [];
      if (typeof doc.warning === 'string') warnings.push(doc.warning);
      if (state.doc !== initialDocument && stampDocument() !== backedUpDocument) {
        warnings.push('JSONに保存していない変更を置き換えます。');
      }
      if (warnings.length > 0 && !window.confirm(warnings.join('\n') + '\n読み込みますか？')) return;
      delete doc.originalMarkdown;
      remember(undo, state.doc);
      redo.length = 0;
      replace(doc);
      if (json && name) markJsonBackup();
    } catch (error) {
      state.status = String(error);
      publish();
    }
  }

  return {
    kind:'browser',
    /** @brief Read display preferences independently of the document. */
    readMapPreferences() {
      if (!recoveryDisabled) {
        try {
          const width = Number(localStorage.getItem(widthKey));
          const evenSpacing = localStorage.getItem(spacingKey) === 'true';
          return {nodeWidth: Tree.NODE_WIDTH_OPTIONS.includes(width) ? width : Tree.DEFAULT_NODE_WIDTH, evenSpacing};
        } catch {
          // Storage may be disabled for this origin.
        }
      }
      return {nodeWidth: Tree.DEFAULT_NODE_WIDTH, evenSpacing: false};
    },
    /** @brief Save device preferences without editing or overwriting the document.
     * @param [in] nodeWidth Maximum node width in pixels.
     * @param [in] evenSpacing Align nodes of the same depth.
     */
    writeMapPreferences(nodeWidth, evenSpacing) {
      if (recoveryDisabled) return;
      try {
        localStorage.setItem(widthKey, String(nodeWidth));
        localStorage.setItem(spacingKey, String(evenSpacing));
      } catch {
        // Optional display settings remain available for this session.
      }
    },
    readMapView,
    writeMapView,
    readDraft,
    writeDraft,
    exportRecoveryDraft() {
      if (recoveryDraft === null) return;
      download(recoveryDraft, 'totonou-draft.json', 'application/json');
    },
    discardRecoveryDraft() {
      if (recoveryDraft === null || !window.confirm('復元できない下書きを破棄しますか？')) return;
      try {
        if (localStorage.getItem(draftKey) !== recoveryDraft) throw Error('下書きが更新されています。');
        localStorage.setItem(draftKey, '{"dismissed":true}');
        draftBaseline = '{"dismissed":true}';
        recoveryDraft = null;
      } catch (error) {
        state.status = String(error);
      }
      publish();
    },
    subscribe(fn){listener=fn;publish();return ()=>{listener=()=>{};};},
    start(){publish();},
    commit(doc,revision){if(revision!==state.revision)throw Error('文書が更新されています。');remember(undo,state.doc);redo.length=0;replace(doc);},
    newDocument() {
      remember(undo, state.doc);
      redo.length = 0;
      replace({title: '無題', roots: [], crossLinks: []});
    },
    save() {
      download(stampDocument(), filename(state.doc.title, 'json'), 'application/json');
      markJsonBackup();
    },
    async exportFile(format) {
      try {
        const doc = state.doc;
        if (format === 'png') {
          const {default: ImageExport} = await import('./browser/image-export.ts');
          download(await ImageExport.create(Tree.toSvg(doc)), filename(doc.title, 'png'), 'image/png');
          return;
        }
        const exports = {
          md: () => [Tree.toMarkdown(doc), 'text/markdown'],
          opml: () => [Tree.toOpml(doc), 'text/xml'],
          svg: () => [Tree.toSvg(doc), 'image/svg+xml'],
        };
        const [body, type] = exports[format]();
        download(body, filename(doc.title, format), type);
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
    importText,
    async open(file){
      const revision=state.revision;
      try {
        if (file.size > 24_000_000) throw Error('ファイルが大きすぎます。');
        const raw = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
        if (revision !== state.revision) throw Error('読み込み中に変更されました。');
        importText(raw, 'auto', file.name);
      } catch(error){state.status=String(error);publish();}
    }
  };
}

/** @file @brief Shared editor shell and one logical edit per operation. */
import {EditorIcon} from './components/EditorIcon.tsx';
import {NodeActions} from './components/NodeActions.tsx';
import {lazy, Suspense, useCallback,useEffect,useMemo,useRef,useState, type KeyboardEvent} from 'react';
import {flushSync} from 'react-dom';
import {ROOT_ID, Tree, writeDocument, type Edit, type Insertion, type MediaKind} from './domain/document.ts';
import {prepareImage} from './platform/browser/embedded-image.ts';
import {useEditorHeight} from './components/useEditorHeight.ts';
import {useInlineEditor} from './components/useInlineEditor.ts';
import {Header, type OutputFormat} from './components/Header.tsx';
import {Footer} from './components/Footer.tsx';
import {Mindmap, CONTROL_WIDTH} from './components/Mindmap.tsx';
import {useBranchClipboard} from './application/useBranchClipboard.ts';
import {useMapRecovery} from './application/useMapRecovery.ts';
import {nodeAtPath} from './domain/map-view.ts';
import {insertText, renameText, previewEntry, PENDING_ENTRY_ID} from './application/node-entry.ts';
import {applyEdit, applyMarkdown, parseMarkdownDraft, UnmatchedArrows} from './application/commands.ts';
import type {Platform,Snapshot} from './platform/types.ts';

const MediaEditor = lazy(() => import('./components/MediaEditor.tsx'));
const MarkdownEditor = lazy(async () => ({default: (await import('./components/Markdown/Editor.tsx')).MarkdownEditor}));
const PrintView = lazy(async () => ({default: (await import('./components/PrintView.tsx')).PrintView}));

/** @brief Display and edit a document independently of its storage.
 * @param [in] props Host adapter
 * @return Shared editor */
export function App({platform}:{platform:Platform}) {
  const [state,setState]=useState<Snapshot>();
  const currentSnapshot = useRef<Snapshot | undefined>(undefined);
  const writingText = useRef(false);
  const composing = useRef(false);
  const textField = useRef<HTMLTextAreaElement>(null);
  const finishInput = useRef<() => void>(() => {});
  const [placement, setPlacement] = useState<Insertion>('child');
  const [arrowLoss, setArrowLoss] = useState(0);
  const [selected,setSelected]=useState(ROOT_ID);
  const [draft,setDraft]=useState<string|null>(null);
  const [copyNotice, setCopyNotice] = useState('');
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const [error,setError]=useState('');
  const [moreActions, setMoreActions] = useState(false);
  const [preferences, setPreferences] = useState(() =>
    platform.readMapPreferences?.() ?? {nodeWidth: Tree.DEFAULT_NODE_WIDTH, evenSpacing: false});
  const {nodeWidth, evenSpacing} = preferences;
  const [shortcutHelp, setShortcutHelp] = useState(false);
  const itemCount = useMemo(() => {
    const pending = [...(state?.doc.roots ?? [])];
    let count = 0;
    while (pending.length) {
      count++;
      for (const child of pending.pop()!.children) pending.push(child);
    }
    return count;
  }, [state?.doc]);
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 761px)').matches);
  const [focusId, setFocusId] = useState<string>();
  const fitMap = useRef<(() => void) | undefined>(undefined);

  const [printing, setPrinting] = useState(false);
  const finishPrint = useCallback(() => setPrinting(false), []);
  const [markdown, setMarkdown] = useState(false);
  const [sourceDraft, setSourceDraft] = useState<string>();
  const editorBounds = useEditorHeight();
  const [draftRevision, setDraftRevision] = useState<number>();
  const [draftKind, setDraftKind] = useState<'rename' | 'note' | 'new-node' | MediaKind>('rename');
  const [insertMedia, setInsertMedia] = useState(false);
  const restored = useRef(false);
  const [arrowStart, setArrowStart] = useState<{id: string; revision: number; previous?: {from: string; to: string}; end?: 'from' | 'to'}>();
  const {zoom, setZoom, mapScroll, folded, setFolded, restoreMap, trackScroll} = useMapRecovery(platform, state);
  const measureRun = useMemo(() => {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return undefined;
    const {fontFamily, fontSize} = getComputedStyle(document.body);
    return (run: import('./domain/tree.ts').TextRun, root: boolean) => {
      const weight = root || run.kind === 'bold' || run.kind === 'boldItalic' ? 700 : 400;
      const italic = run.kind === 'italic' || run.kind === 'boldItalic' ? 'italic' : 'normal';
      const family = run.kind === 'code' ? 'monospace' : fontFamily;
      context.font = `${italic} ${weight} ${fontSize} ${family}`;
      return context.measureText(run.text.replaceAll('\t', '    ')).width;
    };
  }, []);
  const layout = useMemo(() => state ? Tree.layout(state.doc, folded, nodeWidth, measureRun, undefined, !wide || !evenSpacing, CONTROL_WIDTH) : null,
    [state?.doc, folded, nodeWidth, measureRun, wide, evenSpacing]);
  const editingInline = !markdown && draft !== null && ['rename', 'new-node'].includes(draftKind);
  const modal = !markdown && draft !== null && !editingInline;
  const dialog = useRef<HTMLDialogElement>(null);
  const imageRequest = useRef(0);
  useEffect(() => {
    imageRequest.current++;
    if (modal) {
      const editor = dialog.current!;
      editor.showModal();
      return () => editor.close();
    }
  }, [modal, selected, markdown, draft !== null]);
  const inlineId = draftKind === 'new-node' ? PENDING_ENTRY_ID : selected;
  // Keep persisted drafts in Markdown form and expose only the task body to the editor.
  const taskPrefix = editingInline && draftKind === 'rename' && layout?.nodes.find(node => node.id === selected)?.task
    ? draft?.match(/^\[[ xX]\][ \t]+/)?.[0] ?? '' : '';
  const label = draft?.slice(taskPrefix.length) ?? '';
  const editorSize = useInlineEditor(textField, editingInline, label, nodeWidth, event => {
    if (!['insertParagraph', 'insertLineBreak'].includes(event.inputType) || composing.current || event.isComposing) return;
    if (event.cancelable) {
      event.preventDefault();
      void advanceEntry();
    }
  });
  const preview = useMemo(() => state && editingInline && draftKind === 'new-node'
    ? previewEntry(state.doc, selected, placement) : state?.doc,
    [state?.doc, editingInline, draftKind, selected, placement]);
  // Only the editor dimensions change while typing. Insertion can renumber siblings.
  const baseNodes = useMemo(() => editingInline ? new Map<string, import('./domain/tree.ts').MeasureContent>() : undefined,
    [editingInline, preview, nodeWidth, measureRun]);
  const displayedLayout = useMemo(() => preview && editingInline
    ? Tree.layout(preview, folded, nodeWidth, measureRun, {id: inlineId, ...editorSize, baseNodes}, !wide || !evenSpacing, CONTROL_WIDTH)
    : layout, [baseNodes, preview, editingInline, folded, nodeWidth, measureRun, inlineId, editorSize, wide, evenSpacing, layout]);
  const focusMembers = useMemo(() => {
    const item = focusId && state && Tree.find(state.doc.roots, focusId)?.item;
    if (!item) return;
    const members = new Set<string>();
    const pending = [item];
    while (pending.length) {
      const node = pending.pop()!;
      members.add(node.id);
      pending.push(...node.children);
    }
    return members;
  }, [focusId, state?.doc]);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 761px)');
    const update = () => setWide(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const stop = platform.subscribe(snapshot => {
      currentSnapshot.current = snapshot;
      setState(snapshot);
      if (restored.current) return;
      restored.current = true;
      restoreMap(snapshot);
      const saved = platform.readDraft?.();
      if (!saved) return;
      if (saved.kind === 'markdown') {
        setMarkdown(true);
        setSourceDraft(saved.value);
      } else {
        const nodeId = saved.path.length ? nodeAtPath(snapshot.doc.roots, saved.path)?.id : ROOT_ID;
        if (!nodeId) return;
        setSelected(nodeId);
        setDraftKind(saved.kind);
        setPlacement(saved.placement ?? 'child');
        setInsertMedia(saved.insert);
        setDraft(saved.value);
      }
      setDraftRevision(snapshot.revision);
    });
    platform.start();
    return stop;
  }, [platform, restoreMap]);

  useEffect(() => {
    if (!state) return;
    if (sourceDraft !== undefined) {
      platform.writeDraft?.({kind: 'markdown', value: sourceDraft, path: [], insert: false}, draftRevision ?? -1);
    } else if (draft !== null) {
      const path = Tree.pathFor(state.doc.roots, selected);
      if (path) {
        platform.writeDraft?.({kind: draftKind, value: draft, path, insert: insertMedia, placement}, draftRevision ?? -1);
      }
    } else {
      platform.writeDraft?.(undefined, state.revision);
    }
  }, [platform, state?.doc, state?.revision, draft, draftKind, sourceDraft, selected, draftRevision, insertMedia, placement]);
  // After closing a dialog or deleting a node the browser can return focus to the page.
  useEffect(() => {
    function pageHistory(event: globalThis.KeyboardEvent) {
      if (event.target === document.body && platform.kind === 'vscode' && !state?.busy && draft === null &&
          sourceDraft === undefined && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' &&
          !event.shiftKey && !event.altKey && !event.defaultPrevented) {
        event.preventDefault();
        platform.save();
        return;
      }
      if (event.target !== document.body || state?.busy || draft !== null || sourceDraft !== undefined ||
          event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      (key === 'y' || event.shiftKey ? platform.redo : platform.undo)();
    }
    window.addEventListener('keydown', pageHistory);
    return () => window.removeEventListener('keydown', pageHistory);
  }, [state?.busy, draft, sourceDraft, platform]);
  const target = layout?.nodes.find(node => (node.id ?? ROOT_ID) === selected) ?? layout?.nodes[0];
  const id = target?.id ?? ROOT_ID;
  const canClipboard = Boolean(state && !markdown && !state.busy && draft === null && !arrowStart && state.format === 'json');
  const {copySelection, pasteDevice, handleCopy, handlePaste} =
    useBranchClipboard({state, id, enabled: canClipboard, notify: setError, apply});
  if (!state || !layout || !displayedLayout || !target) return <main>読み込み中…</main>;
  const doc = state.doc;
  const selectedNode = target.root ? undefined : Tree.find(doc.roots, id)?.item;
  const table = Tree.tableInfo(selectedNode?.text ?? '');
  const image = Tree.imageInfo(selectedNode?.text ?? '');
  const block = selectedNode && Tree.nodeBlock(selectedNode)?.kind === 'codeBlock';
  const activeFormat = selectedNode && Tree.nodeFormat(selectedNode, Boolean(target.heading));
  const editable = target.root || Boolean(selectedNode && Tree.isTextNode(selectedNode));
  /** @brief Apply and forward an edit through the selected host.
   * @param [in] edit Logical edit */
  async function apply(edit:Edit, save = false) {
    if(!state||state.busy)return;
    try {
      if (draft !== null && draftRevision !== state.revision) throw Error('文書が更新されました。入力内容を確認し、開き直してください。');
      const document = await applyEdit(platform, state, edit);
      if (document && (edit.kind === 'drop' || edit.kind === 'move')) {
        setFolded(previous => {
          const next = new Set(previous);
          return Tree.expandAncestors(document.roots, edit.id, next) ? next : previous;
        });
        setSelected(edit.id);
      }
      if (document && edit.kind === 'add') {
        setFolded(previous => {
          if (!previous.has(edit.id)) return previous;
          const next = new Set(previous);
          next.delete(edit.id);
          return next;
        });
      }
      if (save) platform.save();
      setDraft(null);
      setError('');
    }
    catch(error){setError(String(error));}
  }
  /** @brief Start editing the selection. */
  function begin(nodeId = id) {
    if (!state || state.busy || draft !== null) return;
    const node = Tree.find(state.doc.roots, nodeId)?.item;
    if (node && state.format === 'json' && !Tree.isTextNode(node)) {
      const kind = Tree.tableInfo(node.text) ? 'table' : Tree.imageInfo(node.text) ? 'image' : Tree.nodeBlock(node)?.kind === 'codeBlock' ? 'block' : undefined;
      if (kind) {
        beginMedia(kind, nodeId);
      }
      return;
    }
    if (nodeId !== ROOT_ID && (!node || !Tree.isTextNode(node))) return;
    flushSync(() => {
      setSelected(nodeId);
      setDraftKind('rename');
      setDraft(node?.text ?? state.doc.title);
      setDraftRevision(state.revision);
    });
  }

  /** @brief Open the device picker in the initiating gesture and ignore stale selections.
   * @param [in] nodeId Image or parent node.
   * @param [in] revision Document revision at the time of the gesture.
   * @param [in] previous Existing image, if replacing one.
   */
  function chooseImage(nodeId: string, revision: number, previous: ReturnType<typeof Tree.imageInfo>) {
    const request = ++imageRequest.current;
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/png,image/jpeg,image/webp';
    picker.onchange = async () => {
      const file = picker.files?.[0];
      if (!file) return;
      try {
        const src = await prepareImage(file);
        if (request !== imageRequest.current) return;
        if (currentSnapshot.current?.revision !== revision) {
          setError('文書が更新されました。画像を選び直してください。');
          return;
        }
        setError('');
        setSelected(nodeId);
        setDraftKind('image');
        setInsertMedia(!previous);
        setDraftRevision(revision);
        setDraft(JSON.stringify({src, alt: previous?.alt ?? ''}));
      } catch (failure) {
        if (request === imageRequest.current) {
          setError(String(failure));
        }
      }
    };
    picker.click();
  }

  /** @brief Edit an existing media node or insert a child node. */
  function beginMedia(kind: MediaKind, nodeId = id) {
    if (!state || state.busy || draft !== null) return;
    const node = Tree.find(state.doc.roots, nodeId)?.item;
    if (kind === 'image') {
      chooseImage(nodeId, state.revision, Tree.imageInfo(node?.text ?? ''));
      return;
    }
    setError('');
    setDraftKind(kind);
    const existing = node ? {table: Tree.tableInfo(node.text), block: Tree.nodeBlock(node)}[kind] : null;
    setSelected(nodeId);
    const initial = {
      table: {rows: [['見出し', '見出し'], ['', '']], align: ['', '']},
      block: {kind: 'codeBlock', language: '', body: ''},
    };
    setInsertMedia(!existing);
    setDraft(JSON.stringify(existing ?? initial[kind]));
    setDraftRevision(state.revision);
  }

  /** @brief Open an unsaved entry anchored to a node in the current document. */
  function startEntry(anchor: string, nextPlacement: Insertion, revision: number) {
    flushSync(() => {
      if (nextPlacement === 'child') {
        setFolded(previous => {
          if (!previous.has(anchor)) return previous;
          const next = new Set(previous);
          next.delete(anchor);
          return next;
        });
      }
      setSelected(anchor);
      setDraftKind('new-node');
      setPlacement(nextPlacement);
      setDraftRevision(revision);
      setDraft('');
      setError('');
    });
    textField.current?.focus({preventScroll: true});
  }

  /** @brief Commit one text edit and optionally continue at its sibling or child. */
  async function confirmText(next?: Insertion, selection?: string, save = false) {
    if (!state || state.busy || draft === null || composing.current || writingText.current) return;
    if (draftRevision !== state.revision) {
      setError('文書が更新されました。入力内容を確認し、開き直してください。');
      return;
    }
    const text = taskPrefix ? taskPrefix + label.trim() : draft.trim();
    if (taskPrefix && !label.trim()) {
      setDraft(null);
      return;
    }
    if (draftKind === 'new-node' && !text) {
      if (save) platform.save();
      setDraft(null);
      const destination = selection ?? id;
      setSelected(destination);
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          document.querySelector<HTMLElement>(`[data-map-node="${CSS.escape(destination)}"]`)?.focus({preventScroll: true});
        }
      });
      return;
    }
    writingText.current = true;
    try {
      const entry = draftKind === 'new-node' ? insertText(doc, id, placement, text) : renameText(doc, id, text);
      const selectedPath = selection ? Tree.pathFor(entry.document.roots, selection) : null;
      if (entry.document !== doc) {
        const committed = platform.commit(entry.document, state.revision);
        if (committed) {
          await committed;
        }
      }
      if (save) platform.save();
      const latest = currentSnapshot.current ?? state;
      const path = selectedPath ?? entry.path;
      const anchor = path.length ? nodeAtPath(latest.doc.roots, path)?.id : ROOT_ID;
      setError('');
      if (next && anchor && latest.format === 'json') {
        if (next === 'child') {
          setFolded(previous => {
            const open = new Set(previous);
            open.delete(anchor);
            return open;
          });
        }
        startEntry(anchor, anchor === ROOT_ID ? 'child' : next, latest.revision);
      } else {
        setDraft(null);
        setSelected(anchor ?? ROOT_ID);
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) {
            document.querySelector<HTMLElement>(`[data-map-node="${CSS.escape(anchor ?? ROOT_ID)}"]`)?.focus({preventScroll: true});
          }
        });
      }
    } catch (failure) {
      setError(String(failure));
    } finally {
      writingText.current = false;
    }
  }

  /** @brief Return commits the label and opens a sibling entry, except for the theme node. */
  function advanceEntry() {
    return confirmText(id === ROOT_ID && draftKind !== 'new-node' ? undefined : 'after');
  }

  /** @brief Dispatch the active editor's draft as one history operation. */
  function commitDraft(save = false) {
    if (draft === null || composing.current) return;
    if (draftKind === 'image' || draftKind === 'table' || draftKind === 'block') {
      void apply({kind: draftKind, id, value: draft, insert: insertMedia}, save);
    } else if (draftKind === 'note') {
      void apply({kind: 'note', id, text: draft});
    } else {
      void confirmText(undefined, undefined, save);
    }
  }

  /** @brief Commit the current label before starting a child of the clicked node. */
  function addAtNode(node: string) {
    if (!state || state.busy || state.format !== 'json' || composing.current || arrowStart) return;
    if (draft === null) {
      startEntry(node, 'child', state.revision);
    } else if (draftKind === 'rename' || draftKind === 'new-node') {
      if (node === PENDING_ENTRY_ID && !draft.trim()) return;
      if (draftKind === 'new-node' && !draft.trim()) {
        startEntry(node, 'child', state.revision);
      } else {
        void confirmText('child', node === PENDING_ENTRY_ID || (draftKind === 'rename' && node === id) ? undefined : node);
      }
    }
  }

  /** @brief Commit the current label when the map background is clicked. */
  function finishOnBackground() {
    setArrowStart(undefined);
    if (draft !== null && (draftKind === 'rename' || draftKind === 'new-node')) {
      void confirmText();
    }
  }

  finishInput.current = finishOnBackground;

  /** @brief Commit a touch keyboard dismissal only after IME finishes.
   * @param [in] editor Input that lost focus. */
  function finishAfterKeyboardDismissal(editor: HTMLTextAreaElement) {
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    requestAnimationFrame(() => {
      if (textField.current === editor && !document.hidden && document.activeElement === document.body && !composing.current && !writingText.current) {
        finishInput.current();
      }
    });
  }

  /** @brief Keep drafts intact when the host sends a status update. */
  function select(nodeId: string) {
    if (!state || state.busy || composing.current) return;
    if (draft !== null) {
      if (nodeId !== PENDING_ENTRY_ID && (nodeId !== id || draftKind === 'new-node') && (draftKind === 'rename' || draftKind === 'new-node')) {
        void confirmText(undefined, nodeId);
      }
      return;
    }
    if (arrowStart) {
      setArrowStart(undefined);
      if (arrowStart.revision !== state.revision) {
        setError('文書が更新されました。矢印の接続先を選び直してください。');
        return;
      }
      const {previous, end} = arrowStart;
      if (previous && end === 'from') {
        void apply({kind: 'arrow', id: nodeId, target: previous.to, previous});
      } else {
        void apply({kind: 'arrow', id: arrowStart.id, target: nodeId, previous});
      }
      return;
    }
    setSelected(nodeId);
    setMoreActions(false);
  }

  /** @brief Switch the view while retaining the selected document. */
  function toggleView() {
    setArrowStart(undefined);
    if (markdown && sourceDraft !== undefined) {
      void saveSource(false, false, true);
      return;
    }
    setMarkdown(!markdown);
    setError('');
  }

  /** @brief Validate a raw source edit against the version it started from. */
  async function saveSource(allowArrowRemoval = false, save = false, returnToMap = false) {
    if (!state || state.busy || sourceDraft === undefined) return;
    try {
      if (draftRevision !== state.revision) throw Error('文書が更新されました。原文と入力内容を確認してください。');
      await applyMarkdown(platform, state, sourceDraft, allowArrowRemoval);
      if (save) platform.save();
      setArrowLoss(0);
      setSourceDraft(undefined);
      if (returnToMap) {
        setMarkdown(false);
      }
      setError('');
    } catch (failure) {
      if (failure instanceof UnmatchedArrows) {
        setArrowLoss(failure.count);
      } else {
        setError(String(failure));
      }
    }
  }
  /** @brief Start editing the annotation on the selected node. */
  function editNote(nodeId = id) {
    if (!state || state.busy) return;
    const note = nodeId === ROOT_ID ? state.doc.note : Tree.find(state.doc.roots, nodeId)?.item.note;
    setSelected(nodeId);
    setError('');
    setDraftKind('note');
    setDraft(note ?? '');
    setDraftRevision(state.revision);
  }

  /** @brief Fold or unfold the selected branch. */
  function toggleFold(nodeId = id) {
    setFolded(previous => {
      const next = new Set(previous);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }

  /** @brief Activate or clear the currently focused branch. */
  function toggleFocus() {
    if (focusMembers) {
      setFocusId(undefined);
    } else if (id !== ROOT_ID) {
      setFocusId(id);
    }
  }

  /** @brief Navigate the visible map using parent, child, or nearest same-depth node. */
  function navigateMap(nodeId: string, key: string) {
    if (!layout) return;
    const node = Tree.find(doc.roots, nodeId);
    let next: string | undefined;
    if (key === 'ArrowLeft' && node) {
      next = node.parent?.id ?? ROOT_ID;
    } else if (key === 'ArrowRight') {
      next = (node ? node.item.children : doc.roots)[0]?.id;
    } else if (node) {
      const current = layout.nodes.find(item => item.id === nodeId);
      if (!current) return;
      const direction = key === 'ArrowUp' ? -1 : 1;
      const center = current.y + current.h / 2;
      let distance = Infinity;
      for (const item of layout.nodes) {
        const delta = (item.y + item.h / 2 - center) * direction;
        if (item.depth === current.depth && item.id && delta > 0 && delta < distance) {
          next = item.id;
          distance = delta;
        }
      }
    }
    if (!next || !layout.nodes.some(item => (item.id ?? ROOT_ID) === next)) return;
    select(next);
    const destination = window.document.querySelector<HTMLElement>(`[data-map-node="${CSS.escape(next)}"]`);
    destination?.focus();
  }

  /** @brief Route the map keyboard shortcuts without intercepting native text shortcuts. */
  function editorKey(event: KeyboardEvent) {
    if (event.defaultPrevented || composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || state?.busy) return;
    if (event.key === 'Escape' && shortcutHelp) {
      setShortcutHelp(false);
      return;
    }
    const shortcut = event.ctrlKey || event.metaKey;
    if (platform.kind === 'vscode' && shortcut && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (sourceDraft !== undefined) void saveSource(false, true);
      else if (draft !== null) commitDraft(true);
      else platform.save();
      return;
    }
    const input = event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input, textarea, select'));
    if (!markdown && draft !== null) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDraft(null);
      } else if (event.key === 'F2' || (shortcut && event.key === 'Enter')) {
        event.preventDefault();
        commitDraft();
      } else if (event.target === textField.current && (draftKind === 'rename' || draftKind === 'new-node') &&
          !event.repeat && !event.altKey && !shortcut && (event.key === 'Enter' || event.key === 'Tab')) {
        if (event.key === 'Tab' && (event.shiftKey || state?.format !== 'json')) return;
        event.preventDefault();
        if (event.key === 'Tab') {
          void confirmText('child');
        } else if (event.shiftKey && !event.nativeEvent.getModifierState('AltGraph')) {
          if (id !== ROOT_ID || draftKind === 'new-node') {
            insertLineBreak();
          }
        } else {
          void advanceEntry();
        }
      }
      return;
    }
    if (input || sourceDraft !== undefined) return;
    if (event.key === '?' && !shortcut && !event.altKey && !event.repeat) {
      event.preventDefault();
      setShortcutHelp(previous => !previous);
      return;
    }
    if (event.key === 'Escape' && arrowStart) {
      event.preventDefault();
      setArrowStart(undefined);
      return;
    }
    const nodeId = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-map-node]')?.dataset.mapNode : undefined;
    if (!markdown && nodeId && !shortcut && !event.altKey && !arrowStart) {
      const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
      if (!event.shiftKey && arrows.includes(event.key)) {
        event.preventDefault();
        navigateMap(nodeId, event.key);
        return;
      }
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        select(nodeId);
        setMoreActions(true);
        return;
      }
      if (state?.format === 'json' && (event.key === 'Enter' || event.key === 'Tab') &&
          (nodeId === id || (event.key === 'Enter' && event.shiftKey)) && !(event.key === 'Tab' && event.shiftKey)) {
        event.preventDefault();
        if (nodeId === ROOT_ID && event.key === 'Enter') {
          if (!event.shiftKey) {
            begin(nodeId);
          }
        } else {
          startEntry(nodeId, event.key === 'Tab' ? 'child' : event.shiftKey ? 'before' : 'after', state.revision);
        }
        return;
      }
    }
    if (shortcut && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (event.key.toLowerCase() === 'y' || event.shiftKey) {
        platform.redo();
      } else {
        platform.undo();
      }
    } else if (!markdown && event.key === 'F2') {
      event.preventDefault();
      begin(nodeId ?? id);
    } else if (!markdown && event.key === 'Delete' && id !== ROOT_ID && !shortcut) {
      event.preventDefault();
      void apply({kind: 'delete', id});
    } else if (!markdown && event.ctrlKey && event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) {
        toggleFocus();
      }
    } else if (!markdown && ((event.ctrlKey && !event.altKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) ||
      (event.altKey && !shortcut && ['ArrowUp', 'ArrowDown'].includes(event.key)))) {
      event.preventDefault();
      void apply({kind: 'move', id, direction: event.key});
    }
  }

  /** @brief Insert a line break without committing the current node. */
  function insertLineBreak() {
    const editor = textField.current;
    if (!editor || draft === null || composing.current) return;
    const {selectionStart, selectionEnd} = editor;
    setDraft(taskPrefix + label.slice(0, selectionStart) + '\n' + label.slice(selectionEnd));
    requestAnimationFrame(() => {
      editor.focus({preventScroll: true});
      editor.setSelectionRange(selectionStart + 1, selectionStart + 1);
    });
  }

  /** @brief Persist only changes explicitly made through a display control.
   * @param [in] width Node width in pixels.
   * @param [in] aligned Whether equal depths are aligned.
   */
  function changePreferences(width: number, aligned: boolean) {
    setPreferences({nodeWidth: width, evenSpacing: aligned});
    platform.writeMapPreferences?.(width, aligned);
  }

  /** @brief Capture the version when the raw Markdown draft begins. */
  function changeSource(value: string) {
    if (!state) return;
    if (sourceDraft === undefined) {
      setDraftRevision(state.revision);
    }
    setArrowLoss(0);
    setError('');
    setSourceDraft(value);
  }

  /** @brief Copy the full document with pending text edits without changing history.
   * @param [in] format Selected clipboard representation.
   */
  async function copyDocument(format: OutputFormat) {
    if (!state) return;
    try {
      let current = doc;
      if (editingInline && draft !== null) {
        const text = taskPrefix ? taskPrefix + label.trim() : draft.trim();
        if (draftKind === 'rename') {
          current = renameText(doc, id, text).document;
        } else if (text) {
          current = insertText(doc, id, placement, text).document;
        }
      }
      if (sourceDraft !== undefined && format !== 'md') {
        current = parseMarkdownDraft(state, sourceDraft);
      }
      if (format === 'png') {
        if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
          throw Error('この環境ではPNGのコピーに対応していません。');
        }
        const svg = Tree.toSvg(current);
        const png = import('./platform/browser/image-export.ts').then(module => module.default.create(svg));
        await navigator.clipboard.write([new ClipboardItem({'image/png': png})]);
      } else {
        const text = {
          json: () => writeDocument(current, 'json'),
          md: () => sourceDraft ?? current.originalMarkdown ?? Tree.toMarkdown(current),
          opml: () => Tree.toOpml(current),
          svg: () => Tree.toSvg(current),
        }[format]();
        await navigator.clipboard.writeText(text);
      }
      setCopyNotice((format === 'md' ? 'Markdown' : format.toUpperCase()) + 'をコピーしました。');
    } catch (failure) {
      setCopyNotice(failure instanceof Error && failure.name === 'Error' ? failure.message : 'クリップボードにコピーできませんでした。');
    }
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyNotice(''), 2500);
  }

  const inlineEdit = editingInline
    ? <textarea className="map-inline-edit" ref={textField} onCompositionStart={() => {composing.current = true;}} onCompositionEnd={event => {
        composing.current = false;
        finishAfterKeyboardDismissal(event.currentTarget);
      }} aria-label="項目名" disabled={state.busy} enterKeyHint="enter" value={label} rows={1}
        onChange={event => setDraft(taskPrefix + event.target.value)} onBlur={event => {
          if (!event.relatedTarget) {
            finishAfterKeyboardDismissal(event.currentTarget);
          }
        }}/>
    : undefined;

  const arrowButton = <button disabled={state.format !== 'json' || state.busy} title="矢印"
    aria-label={arrowStart ? '矢印を取消' : '矢印'} onClick={() => setArrowStart(arrowStart ? undefined : {id, revision: state.revision})}>
    <EditorIcon name="arrow"/>
  </button>;

  return <div className="shell" onKeyDown={editorKey} onCopy={handleCopy} onPaste={handlePaste}>
    <div className="editor-body" style={editorBounds}>
    <Header copyDocument={copyDocument} platform={platform} state={state} editing={draft !== null || sourceDraft !== undefined} markdown={markdown} toggleView={toggleView}
      shortcutHelp={shortcutHelp} toggleHelp={() => setShortcutHelp(value => !value)} print={platform.kind === 'browser' ? () => setPrinting(true) : undefined}/>
    {shortcutHelp && <section id="shortcutPanel" className="actions" aria-label="キーボードショートカット">
      <div className="shortcut-heading">
        <strong>{markdown ? 'Markdown' : 'マインドマップ'}のショートカット</strong>
        <button type="button" onClick={() => setShortcutHelp(false)}>閉じる</button>
      </div>
      <table aria-label="キーボードショートカット">
        <thead><tr><th scope="col">操作</th><th scope="col">キー</th></tr></thead>
        <tbody>
          {(markdown ? [
            ['箇条書きを続ける', 'Enter'],
            ['箇条書き内で改行', 'Shift + Enter'],
            ['階層を下げる', 'Tab'],
            ['階層を上げる', 'Shift + Tab'],
            ['項目の順序を変更', 'Alt + ↑ / ↓'],
            ['変更を確定', 'Ctrl / ⌘ + Enter'],
          ] : [
            ['編集・確定', 'F2'],
            ['子項目を追加', 'Tab'],
            ['下に兄弟を追加', 'Enter'],
            ['上に兄弟を追加', 'Shift + Enter'],
            ['枝の順序・階層を変更', 'Ctrl + ↑ ↓ ← →'],
            ['兄弟の順序を変更', 'Alt + ↑ / ↓'],
            ['フォーカスを切替', 'Ctrl + Space'],
            ['枝をコピー', 'Ctrl / ⌘ + C'],
            ['貼り付け', 'Ctrl / ⌘ + V'],
            ['選択した枝を削除', 'Delete'],
            ['編集を取り消す', 'Esc'],
          ]).map(([action, keys]) => (
            <tr key={action}><th scope="row">{action}</th><td><kbd>{keys}</kbd></td></tr>
          ))}
        </tbody>
        <tbody>
          <tr><th scope="row">元に戻す</th><td><kbd>Ctrl / ⌘ + Z</kbd></td></tr>
          <tr><th scope="row">やり直す</th><td><kbd>Ctrl / ⌘ + Shift + Z</kbd></td></tr>
          <tr><th scope="row">一覧を閉じる</th><td><kbd>Esc</kbd></td></tr>
        </tbody>
      </table>
    </section>}
    {printing && <Suspense fallback={null}><PrintView doc={doc} markdown={markdown} finish={finishPrint}/></Suspense>}
    {markdown ? <Suspense fallback={<main aria-busy="true"/>}><MarkdownEditor
      source={sourceDraft ?? doc.originalMarkdown ?? Tree.toMarkdown(doc)}
      disabled={Boolean(state.busy)} dirty={sourceDraft !== undefined}
      change={changeSource} commit={() => saveSource()} error={error} cancel={() => {setSourceDraft(undefined); setArrowLoss(0); setError('');}}
      arrowLoss={arrowLoss} confirmArrowLoss={() => saveSource(true)} dismissArrowLoss={() => setArrowLoss(0)}/></Suspense>
      : <Mindmap connector={arrowStart?.previous} activeEnd={arrowStart?.end}
        pickArrow={state.format === 'json' && !state.busy && draft === null ? (from, to, end) => {
          setError('');
          setArrowStart({id: from, revision: state.revision, previous: {from, to}, end});
        } : undefined}
        addChild={state.format === 'json' && !state.busy && !arrowStart && (draft === null || draftKind === 'rename' || draftKind === 'new-node') ? addAtNode : undefined}
        foldBranch={draft === null && !state.busy && !arrowStart ? toggleFold : undefined}
        folded={folded} inlineEdit={inlineEdit} inlineId={editingInline ? inlineId : undefined} editNote={editNote} openActions={node => {select(node); setMoreActions(true);}} finishOnBackground={finishOnBackground} fitRef={fitMap} focus={focusMembers} toggleTask={state.format === 'json'
        ? (node, checked, body) => void apply({kind: 'rename', id: node, text: (checked ? '[ ] ' : '[x] ') + body})
        : undefined} initialScroll={mapScroll.current} onScroll={trackScroll} zoom={zoom} changeZoom={setZoom} layout={displayedLayout} selected={editingInline ? inlineId : id} select={select} edit={begin}
        disabled={Boolean(state.busy || draft !== null || arrowStart)}
        move={(source, destination, position) => apply({kind: 'drop', id: source, target: destination, position})}/>}
    {modal && <dialog className="node-dialog" ref={dialog} aria-label={{note: '注釈', table: '表', block: 'コードブロック', image: '画像'}[draftKind as 'note' | MediaKind]}
      onCancel={() => {composing.current = false; setDraft(null); setError('');}}>
      <form onSubmit={event => {event.preventDefault(); commitDraft();}}>
        {draftKind === 'note' && <label>注釈<textarea autoFocus rows={6} value={draft} disabled={state.busy}
          onChange={event => setDraft(event.target.value)}/></label>}
        {(draftKind === 'table' || draftKind === 'image' || draftKind === 'block') &&
          <Suspense fallback={<span role="status">読み込み中…</span>}>
            <MediaEditor kind={draftKind} value={draft} change={setDraft} disabled={Boolean(state.busy)}/>
          </Suspense>}
        {error && <div role="alert">{error}</div>}
        <div className="dialog-actions">
          <button type="button" disabled={state.busy} onClick={() => {setDraft(null); setError('');}}>取消</button>
          <button type="submit" disabled={state.busy}>確定</button>
        </div>
      </form>
    </dialog>}
    {!markdown && draft === null && !arrowStart?.previous && <NodeActions id={id}>
        {state.format === 'json' && <>
          <button disabled={!canClipboard || target.root} className="touch-action" aria-label="枝をコピー" title="枝をコピー" onClick={copySelection}><EditorIcon name="copy"/></button>
          <button disabled={!canClipboard} className="touch-action" aria-label="貼り付け" title="貼り付け" onClick={pasteDevice}><EditorIcon name="paste"/></button>
        </>}
        <button disabled={target.root||state.busy} className="touch-action" aria-label="削除" title="削除" onClick={() => void apply({kind: 'delete', id})}><EditorIcon name="remove"/></button>
        <button disabled={!editable || state.busy} aria-label="注釈" title="注釈" onClick={() => editNote()}><EditorIcon name="note"/></button>
        {!wide && arrowButton}
        {!wide && <button aria-label="その他の編集操作" aria-expanded={moreActions} onClick={() => setMoreActions(!moreActions)}>⋯</button>}
        {!wide && moreActions && <div className="node-formats" role="group" aria-label="編集履歴">
          <button disabled={state.busy || state.canUndo === false} title="元に戻す" aria-label="Undo" onClick={platform.undo}><EditorIcon name="undo"/></button>
          <button disabled={state.busy || state.canRedo === false} title="やり直す" aria-label="Redo" onClick={platform.redo}><EditorIcon name="redo"/></button>
        </div>}
        {(wide || moreActions) && <>
        {state.format === 'json' && <>
          <button disabled={state.busy || (!editable && !table)} aria-label={table ? '表を編集' : '表を追加'} title={table ? '表を編集' : '表を追加'} onClick={() => beginMedia('table')}><EditorIcon name="table"/></button>
          <button disabled={state.busy || (!editable && !block)} aria-label={block ? 'コードブロックを編集' : 'コードブロックを追加'} title={block ? 'コードブロックを編集' : 'コードブロックを追加'} onClick={() => beginMedia('block')}><EditorIcon name="code"/></button>
          <button disabled={state.busy || (!editable && !image)} aria-label={image ? '画像を編集' : '画像を追加'} title={image ? '画像を編集' : '画像を追加'} onClick={() => beginMedia('image')}><EditorIcon name="image"/></button>
        </>}
        {wide && arrowButton}
        {state.format === 'json' && editable && !target.root && <div className="node-formats" role="group" aria-label="リスト形式">
          {([['list', '箇条書き'], ['ordered', '番号付き'], ['task', 'チェック項目']] as const).map(([format, label]) =>
            <button key={format} disabled={state.busy} title={label} aria-label={label} aria-pressed={activeFormat === format}
              onClick={() => apply({kind: 'format', id, format})}><EditorIcon name={format}/></button>)}
        </div>}
        </>}
    </NodeActions>}
    {state.recoveryDraft && <aside className="actions" aria-label="下書きの復元">
      <span>この文書に適用できない下書きが残っています。</span>
      <button onClick={platform.exportRecoveryDraft}>下書きを書き出す</button>
      <button onClick={platform.discardRecoveryDraft}>下書きを破棄</button>
    </aside>}
    </div>
    <Footer message={copyNotice || error || (platform.kind === 'vscode' && (draft !== null || sourceDraft !== undefined) && !state.busy ? '未確定の入力があります。確定してから保存してください。' : arrowStart?.previous ? '端点をドラッグするか、接続するノードを選択してください。余白で取消。' : arrowStart ? '矢印の接続先を選択してください。' : state.status)} count={itemCount} zoom={zoom} changeZoom={setZoom}
      mapControls={!markdown && <div className="map-controls" aria-label="表示設定">
        <label>最大幅 <select aria-label="ノードの最大幅" value={nodeWidth}
          onChange={event => changePreferences(Number(event.target.value), evenSpacing)}>
          {Tree.NODE_WIDTH_OPTIONS.map(width => <option value={width} key={width}>{width} px</option>)}
        </select></label>
        {wide && <button aria-pressed={evenSpacing} aria-label="等間隔" title="等間隔" onClick={() => changePreferences(nodeWidth, !evenSpacing)}><EditorIcon name="align"/></button>}
        <button aria-pressed={Boolean(focusMembers)} disabled={id === ROOT_ID && !focusMembers} aria-label="フォーカス" title="フォーカス" onClick={toggleFocus}><EditorIcon name="focus"/></button>
        <button aria-label="全体表示" title="全体表示" onClick={() => fitMap.current?.()}><EditorIcon name="fit"/></button>
      </div>}/>
  </div>;
}

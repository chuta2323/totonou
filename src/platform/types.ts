/** @file @brief Shared editor-to-host interface. */
import type {MapView} from '../domain/map-view.ts';
import type {Document, Insertion} from '../domain/document.ts';
/** @brief Uncommitted editor state tied to the saved document. */
export interface EditorDraft {
  kind: 'markdown' | 'rename' | 'note' | 'image' | 'table' | 'block' | 'new-node';
  value: string;
  path: number[];
  insert: boolean;
  placement?: Insertion;
}
/** @brief Host document state. */
export interface Snapshot {doc: Document; revision: number; status: string; recoveryDraft?: boolean; busy?: boolean; canUndo?: boolean; canRedo?: boolean; format: 'json'|'markdown'}
/** @brief Accepted formats for importing a browser document. */
export type ImportFormat = 'auto' | 'json' | 'markdown' | 'opml' | 'mindmap' | 'outline';

/** @brief Environment-dependent document operations. */
export interface Platform {
  kind: 'browser'|'vscode';
  subscribe(listener: (value: Snapshot) => void): () => void;
  start(): void;
  commit(doc: Document, revision: number): void | Promise<void>;
  save(): void;
  newDocument?(): void;
  exportRecoveryDraft?(): void;
  discardRecoveryDraft?(): void;
  readDraft?(): EditorDraft | undefined;
  writeDraft?(draft: EditorDraft | undefined, revision: number): void;
  readMapPreferences?(): {nodeWidth: number; evenSpacing: boolean};
  writeMapPreferences?(nodeWidth: number, evenSpacing: boolean): void;
  readMapView?(): MapView | undefined;
  writeMapView?(view: MapView, revision: number): void;
  undo(): void;
  redo(): void;
  exportFile?(format: 'md' | 'opml' | 'svg' | 'png'): Promise<void>;
  importText?(text: string, format: ImportFormat, name?: string): void;
  open?(file: File): Promise<void>;
}

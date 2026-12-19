/** @file @brief Shared editor-to-host interface. */
import type {Document} from '../domain/document.ts';
/** @brief Host document state. */
export interface Snapshot {doc: Document; revision: number; status: string; busy?: boolean; canUndo?: boolean; canRedo?: boolean; format: 'json'|'markdown'}
/** @brief Environment-dependent document operations. */
export interface Platform {
  kind: 'browser'|'vscode';
  subscribe(listener: (value: Snapshot) => void): () => void;
  start(): void;
  commit(doc: Document, revision: number): void | Promise<void>;
  save(): void;
  undo(): void;
  redo(): void;
  exportFile?(format: 'md' | 'opml' | 'svg' | 'png'): Promise<void>;
  open?(file: File): Promise<void>;
}

/** @file @brief Shared editor commands. */
import {editDocument, readDocument, Tree, type Edit} from '../domain/document.ts';
import type {Platform, Snapshot} from '../platform/types.ts';

/** @brief Validate a logical edit and send it to the host. */
export function applyEdit(platform: Platform, snapshot: Snapshot, edit: Edit) {
  const document = editDocument(snapshot.doc, edit);
  if (document !== snapshot.doc) {
    return Promise.resolve(platform.commit(document, snapshot.revision)).then(() => document);
  }
}

/** @brief Report how many existing arrows could not be matched to the edited Markdown. */
export class UnmatchedArrows extends Error {
  constructor(public readonly count: number) {
    super(`${count}件の矢印の接続先を特定できません。`);
  }
}

/** @brief Apply an intentional raw Markdown edit to a Markdown file. */
export function applyMarkdown(platform: Platform, snapshot: Snapshot, source: string, allowArrowRemoval = false) {
  return platform.commit(parseMarkdownDraft(snapshot, source, allowArrowRemoval), snapshot.revision);
}

/** @brief Convert an edited source without touching the document or undo history.
 * @param [in] snapshot Original document.
 * @param [in] source Current Markdown.
 * @param [in] allowArrowRemoval Whether unresolved arrows may be discarded.
 * @return Converted document.
 */
export function parseMarkdownDraft(snapshot: Snapshot, source: string, allowArrowRemoval = false) {
  const original = snapshot.doc;
  const parsed = readDocument(source, 'markdown', original.title + '.md');
  if (snapshot.format === 'json') {
    if (original.jsonExtras && (Object.keys(original.jsonExtras.document).length || Object.keys(original.jsonExtras.nodes).length)) {
      throw Error('補助情報を保持するため、この文書はMindmapで編集してください。');
    }
    const mapped = Tree.remapArrows(original, parsed.roots);
    if (mapped.lost && !allowArrowRemoval) throw new UnmatchedArrows(mapped.lost);
    parsed.crossLinks = mapped.links;
    delete parsed.originalMarkdown;
  }
  return parsed;
}

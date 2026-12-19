/** @file @brief Shared editor commands. */
import {editDocument, readDocument, Tree, type Edit} from '../domain/document.ts';
import type {Platform, Snapshot} from '../platform/types.ts';

/** @brief Validate a logical edit and send it to the host. */
export function applyEdit(platform: Platform, snapshot: Snapshot, edit: Edit) {
  const document = editDocument(snapshot.doc, edit);
  if (document !== snapshot.doc) return platform.commit(document, snapshot.revision);
}

/** @brief Apply an intentional raw Markdown edit to a Markdown file. */
export function applyMarkdown(platform: Platform, snapshot: Snapshot, source: string) {
  const original = snapshot.doc;
  const parsed = readDocument(source, 'markdown', original.title + '.md');
  if (snapshot.format === 'json') {
    if (original.jsonExtras && (Object.keys(original.jsonExtras.document).length || Object.keys(original.jsonExtras.nodes).length)) {
      throw Error('補助情報を保持するため、この文書はMindmapで編集してください。');
    }
    const mapped = Tree.remapArrows(original, parsed.roots);
    if (mapped.lost) throw Error('矢印の接続先を特定できません。Mindmapで編集してください。');
    parsed.crossLinks = mapped.links;
    delete parsed.originalMarkdown;
  }
  return platform.commit(parsed, snapshot.revision);
}

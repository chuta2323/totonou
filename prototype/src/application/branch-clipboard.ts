/** @file @brief Interoperate with branch data copied from the old and new editors. */
import {readDocument, Tree, writeDocument, type Document} from '../domain/document.ts';

export const BRANCH_TYPE = 'application/x-totonou-branch';
const WEB_BRANCH_TYPE = 'web ' + BRANCH_TYPE;
const MAX_CLIPBOARD_LENGTH = 10_000_000;

/** @brief Capture the selected tree, its metadata, and arrows inside the copied branch. */
export function copyBranch(doc: Document, id: string) {
  const branch = Tree.copyBranch(doc, id);
  if (!branch) return;
  const model: Document = {title: 'コピーした枝', roots: [branch.item], crossLinks: branch.links};
  if (doc.jsonExtras) {
    model.jsonExtras = {document: {}, nodes: doc.jsonExtras.nodes};
  }
  const json = writeDocument(model, 'json');
  const markdown = Tree.toMarkdown(model).split('\n').slice(1).join('\n').trimEnd();
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  return {json, markdown, html: '<pre data-totonou-branch="' + escape(json) + '">' + escape(markdown) + '</pre>'};
}

/** @brief Parse structured clipboard data first, with plain text as a fallback. */
export function readBranch(json: string, html = '', plain = ''): Document | undefined {
  if (!json && html && html.length < MAX_CLIPBOARD_LENGTH * 6) {
    const template = document.createElement('template');
    template.innerHTML = html;
    json = template.content.querySelector('pre[data-totonou-branch]')?.getAttribute('data-totonou-branch') ?? '';
  }
  if (json) {
    if (json.length > MAX_CLIPBOARD_LENGTH) throw Error('枝のサイズが上限を超えています。');
    const model = readDocument(json, 'json');
    if (model.roots.length !== 1) throw Error('枝の形式が正しくありません。');
    return model;
  }
  if (!plain) return;
  if (plain.length > MAX_CLIPBOARD_LENGTH) throw Error('貼り付けるテキストが長すぎます。');
  const text = plain.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean).join('\n');
  if (!text) return;
  return {title: 'コピーした枝', roots: [Tree.node(text)], crossLinks: []};
}

/** @brief Copy compatible rich and plain formats to the device clipboard. */
export async function writeBranch(data: NonNullable<ReturnType<typeof copyBranch>>) {
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    const types: Record<string, Blob> = {
      'text/plain': new Blob([data.markdown], {type: 'text/plain'}),
      'text/html': new Blob([data.html], {type: 'text/html'}),
    };
    if (ClipboardItem.supports?.(WEB_BRANCH_TYPE)) {
      types[WEB_BRANCH_TYPE] = new Blob([data.json], {type: BRANCH_TYPE});
    }
    await navigator.clipboard.write([new ClipboardItem(types)]);
  } else {
    await navigator.clipboard.writeText(data.markdown);
  }
}

/** @brief Read device clipboard data via the explicit paste button. */
export async function readDeviceBranch() {
  if (!navigator.clipboard?.read) return readBranch('', '', await navigator.clipboard.readText());
  let plain = '';
  for (const item of await navigator.clipboard.read()) {
    const json = item.types.includes(WEB_BRANCH_TYPE) ? await (await item.getType(WEB_BRANCH_TYPE)).text() : '';
    const html = item.types.includes('text/html') ? await (await item.getType('text/html')).text() : '';
    const branch = readBranch(json, html);
    if (branch) return branch;
    if (!plain && item.types.includes('text/plain')) {
      plain = await (await item.getType('text/plain')).text();
    }
  }
  return readBranch('', '', plain);
}

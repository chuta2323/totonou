/** @file @brief Compatibility and immutable edit regression tests. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {editDocument,readDocument,writeDocument,ROOT_ID,Tree} from '../src/domain/document.ts';

test('legacy JSON preserves annotations, cross links, format and unedited content',()=>{
  const source=JSON.stringify({schemaVersion:1,titleHeading:true,title:'文書',note:'中心注釈',roots:[{text:'親',format:'list',note:'注釈',children:[{text:'子',format:'list',children:[]}]},{text:'別',format:'list',children:[]}],crossLinks:[{from:[0,0],to:[1]}]});
  const doc=readDocument(source,'json');
  const before=writeDocument(doc,'json');
  const result=editDocument(doc,{kind:'rename',id:doc.roots[0].id,text:'変更'});
  assert.equal(writeDocument(doc,'json'),before);
  const canonical=JSON.parse(writeDocument(result,'json'));
  assert.equal(canonical.note,'中心注釈');
  assert.equal(canonical.roots[0].note,'注釈');
  assert.deepEqual(canonical.crossLinks,[{from:[0,0],to:[1]}]);
  assert.equal(canonical.roots[0].children[0].text,'子');
  assert.equal(writeDocument(Tree.parse(writeDocument(result,'json'),'json'),'json'),writeDocument(result,'json'));
  const removed=editDocument(result,{kind:'delete',id:result.roots[0].id});
  assert.equal(JSON.parse(writeDocument(removed,'json')).crossLinks.length,0);
  assert.throws(()=>writeDocument(result,'markdown'));
});
test('Markdown title and hierarchy survive rename/add',()=>{
  const doc=readDocument('# 文書\n- 親\n  - 子\n','markdown');
  const renamed=editDocument(doc,{kind:'rename',id:doc.roots[0].id,text:'改名'});
  const added=editDocument(renamed,{kind:'add',id:ROOT_ID});
  const reopened=readDocument(writeDocument(added,'markdown'),'markdown');
  assert.equal(reopened.roots[0].text,'改名');
  assert.equal(reopened.roots[0].children[0].text,'子');
  assert.equal(reopened.roots[1].text,'新しい項目');
});
test('rejects invalid input and invalid edits',()=>{
  assert.throws(()=>readDocument('{"title":"invalid"}','json'));
  const doc=readDocument('# 文書\n- 項目\n','markdown');
  assert.throws(()=>editDocument(doc,{kind:'rename',id:doc.roots[0].id,text:''}));
  assert.throws(()=>editDocument(doc,{kind:'delete',id:ROOT_ID}));
});

test('title changes preserve Markdown paragraphs, line endings and list syntax', () => {
  const source = '# Title\r\n\r\nFirst paragraph.\r\n\r\n* Item\r\n';
  const document = readDocument(source, 'markdown');
  const updated = editDocument(document, {kind: 'rename', id: ROOT_ID, text: 'Changed'});
  assert.equal(writeDocument(updated, 'markdown'), source.replace('Title', 'Changed'));
  assert.equal(writeDocument(document, 'markdown'), source);
});

test('unknown JSON metadata survives title and node edits', () => {
  const source = '{"schemaVersion":1,"titleHeading":true,"title":"Title","metadata":{"id":"keep"},"roots":[{"text":"Node","children":[],"colour":"blue"}]}';
  const document = readDocument(source, 'json');
  const updated = editDocument(document, {kind: 'rename', id: document.roots[0].id, text: 'Changed'});
  const result = JSON.parse(writeDocument(updated, 'json'));
  assert.deepEqual(result.metadata, {id: 'keep'});
  assert.equal(result.roots[0].colour, 'blue');
  assert.equal(result.roots[0].text, 'Changed');
});

test('rejects a structural Markdown rewrite when source formatting would be lost', () => {
  const source = '# Title\n\nA paragraph\n';
  const document = readDocument(source, 'markdown');
  assert.throws(() => editDocument(document, {kind: 'add', id: ROOT_ID}), /Markdown原文/);
  assert.equal(writeDocument(document, 'markdown'), source);
});

test('structured table and image edits preserve the existing JSON schema and metadata', () => {
  const document = readDocument('{"schemaVersion":1,"titleHeading":true,"title":"Title","roots":[{"text":"Node","children":[],"custom":5}],"crossLinks":[]}', 'json');
  const table = editDocument(document, {kind: 'table', id: document.roots[0].id, insert: true,
    value: JSON.stringify({rows: [['Heading', 'Other'], ['a||b', 'Value']], align: ['right', 'left']})});
  assert.deepEqual(Tree.tableInfo(table.roots[0].children[0].text), {rows: [['Heading', 'Other'], ['a\\|\\|b', 'Value']], align: ['right', 'left']});
  assert.equal(JSON.parse(writeDocument(table, 'json')).roots[0].custom, 5);
  const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=';
  const result = editDocument(table, {kind: 'image', id: ROOT_ID, insert: true, value: JSON.stringify({src, alt: '図'})});
  assert.deepEqual(Tree.imageInfo(result.roots.at(-1)?.text ?? ''), {src, alt: '図'});
  assert.throws(() => editDocument(table, {kind: 'image', id: ROOT_ID, insert: true, value: JSON.stringify({src: 'https://example.invalid/', alt: ''})}));
});

test('block edits choose a fence that does not collide with the body', () => {
  const document = readDocument('{"schemaVersion":1,"titleHeading":true,"title":"Title","roots":[]}', 'json');
  const body = ['let x = 1', '\x60\x60\x60', 'let y = 2'].join('\n');
  const edited = editDocument(document, {kind: 'block', id: ROOT_ID, insert: true,
    value: JSON.stringify({kind: 'codeBlock', language: 'js', body})});
  assert.equal(edited.roots[0].text.split('\n')[0], '\x60\x60\x60\x60js');
  assert.deepEqual(Tree.nodeBlock(edited.roots[0]), {kind: 'codeBlock', language: 'js', body});
  assert.equal(readDocument(writeDocument(edited, 'json'), 'json').roots[0].block, true);
});

test('pasting a branch recreates its internal arrows and retains its metadata', () => {
  const branch = readDocument(JSON.stringify({
    schemaVersion: 1, titleHeading: true, title: 'Branch', roots: [{text: 'Parent', info: 5, children: [{text: 'Child', children: []}]}],
    crossLinks: [{from: [0], to: [0, 0]}],
  }), 'json');
  const result = editDocument(branch, {kind: 'paste', id: ROOT_ID, branch});
  const output = JSON.parse(writeDocument(result, 'json'));
  assert.equal(output.roots.length, 2);
  assert.equal(output.roots[1].info, 5);
  assert.equal(output.roots[1].children[0].text, 'Child');
  assert.deepEqual(output.crossLinks, [{from: [0], to: [0, 0]}, {from: [1], to: [1, 0]}]);
});

test('renaming a heading keeps links to that heading intact', () => {
  const document = readDocument('{"schemaVersion":1,"titleHeading":true,"title":"Title","roots":[{"text":"[go](#before)","format":"list","children":[]},{"text":"Before","format":"heading","children":[]}],"crossLinks":[]}', 'json');
  const result = editDocument(document, {kind: 'rename', id: document.roots[1].id, text: 'After'});
  assert.equal(result.roots[0].text, '[go](#after)');
});

test('text entry adds children and ordered siblings without inserting an empty placeholder', async () => {
  const {insertText} = await import('../src/application/node-entry.ts');
  const original = readDocument('{"schemaVersion":1,"titleHeading":true,"title":"Title","roots":[{"text":"先頭","format":"ordered","children":[]}],"crossLinks":[]}', 'json');
  const first = insertText(original, original.roots[0].id, 'after', '次の項目');
  assert.equal(original.roots.length, 1);
  assert.equal(first.document.roots[1].format, 'ordered');
  assert.deepEqual(first.path, [1]);
  const last = insertText(first.document, first.id, 'child', '子');
  assert.deepEqual(last.path, [1, 0]);
  assert.equal(last.document.roots[1].children[0].text, '子');
});

test('wrapping respects complete graphemes and exact widths at all map sizes', () => {
  const text = 'あé👩‍💻🇯🇵ab'.repeat(25);
  const doc = {title:'文書', roots:[Tree.node(text, [], 'list')]};
  for (const width of Tree.NODE_WIDTH_OPTIONS) {
    const {lines} = Tree.layout(doc, undefined, width).nodes[1];
    assert.ok(lines.length > 1);
    assert.equal(lines.join(''), text);
    assert.deepEqual(lines.flatMap(line => Array.from(new Intl.Segmenter().segment(line), x => x.segment)),
      Array.from(new Intl.Segmenter().segment(text), x => x.segment));
  }
  const ascii = {title:'文書', roots:[Tree.node('a'.repeat(100), [], 'list')]};
  assert.equal(Tree.layout(ascii, undefined, 120).nodes[1].lines[0].length, Math.floor((120 - 28) / 8));
});

/** @brief The layout draft follows actual insertion order and never mutates the saved model. */
test('preview entry is temporary and matches child and sibling placement', async () => {
  const {previewEntry, PENDING_ENTRY_ID} = await import('../src/application/node-entry.ts');
  const original = readDocument('# Theme\n- First\n- Second\n', 'markdown');
  const before = writeDocument(original, 'json');
  const after = previewEntry(original, original.roots[0].id, 'after');
  assert.deepEqual(after.roots.map(node => node.id), [original.roots[0].id, PENDING_ENTRY_ID, original.roots[1].id]);
  const child = previewEntry(original, original.roots[1].id, 'child');
  assert.equal(child.roots[1].children[0].id, PENDING_ENTRY_ID);
  const root = previewEntry({title: 'Theme', roots: []}, ROOT_ID, 'child');
  assert.equal(root.roots[0].id, PENDING_ENTRY_ID);
  assert.equal(writeDocument(original, 'json'), before);
});

test('short footnote IDs avoid collisions and preserve legacy notes', () => {
  const doc = readDocument('# 題名 [^totonou-note-1]\n- 参照 [^1]\n\n[^totonou-note-1]: メモ\n', 'markdown');
  const source = Tree.toMarkdown(doc);
  assert.ok(source.includes('[^2]: メモ'));
  assert.equal(readDocument(source, 'markdown').note, 'メモ');
});

/** @brief Resizing an inline editor must preserve placement without remeasuring adjacent text. */
test('reuse text measurements only within one inline preview', () => {
  const doc = readDocument(JSON.stringify({schemaVersion: 1, title: 'Map', roots: Array.from({length: 200}, (_, i) => ({text: 'Node' + i, children: []}))}), 'json');
  const baseNodes = new Map();
  let calls = 0;
  const measure = (run: {text: string}) => {
    calls++;
    return run.text.length * 8;
  };
  const editor = {id: doc.roots[0].id, w: 80, h: 48};
  Tree.layout(doc, null, 180, measure, {...editor, baseNodes});
  assert.equal(calls, 201);
  calls = 0;
  const resized = {...editor, w: 150, h: 88};
  const cached = Tree.layout(doc, null, 180, measure, {...resized, baseNodes});
  assert.equal(calls, 0);
  assert.deepEqual(cached, Tree.layout(doc, null, 180, measure, resized));
});

test('nested extension fields survive JSON edits without affecting ordinary documents', () => {
  const source = {schemaVersion: 1, titleHeading: true, title: '文書', roots: [{text: '親', children: [{text: '子', children: []}]}], crossLinks: []};
  const plain = readDocument(JSON.stringify(source), 'json');
  assert.equal(plain.jsonExtras, undefined);
  assert.deepEqual(JSON.parse(writeDocument(plain, 'json')), source);
  const extension = {id: 'external', nested: [0, false, null]};
  Object.assign(source.roots[0].children[0], {extension});
  const doc = readDocument('\uFEFF' + JSON.stringify(source), 'json');
  const changed = editDocument(doc, {kind: 'rename', id: doc.roots[0].children[0].id, text: '更新'});
  source.roots[0].children[0].text = '更新';
  assert.deepEqual(JSON.parse(writeDocument(changed, 'json')), source);
});

test('plain inline text keeps UTF-16 offsets and Markdown delimiters still parse', () => {
  const text = '日本語🌳';
  assert.deepEqual(Tree.inlineRuns(text, true), [{kind: 'text', text, start: 0, end: text.length}]);
  assert.deepEqual(Tree.inlineRuns(''), []);
  assert.equal(Tree.inlineRuns('**太字**')[0].kind, 'bold');
  assert.equal(Tree.inlineRuns('[外部](https://example.com)')[0].kind, 'link');
  assert.equal(Tree.inlineRuns('\\*')[0].text, '*');
});

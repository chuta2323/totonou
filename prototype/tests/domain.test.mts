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
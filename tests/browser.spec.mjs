/** @file @brief Static distribution, recovery, history and legacy checks. */
import {test,expect} from '@playwright/test';
test('edit, history, persistence, isolation and offline restart',async({page,context})=>{
  await page.goto('/one/');
  await page.getByRole('button',{name:'無題',exact:true}).click();
  await page.locator('.node.selected').dblclick();
  await page.getByRole('textbox',{name:'項目名'}).fill('変更済み');
  await page.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button',{name:'無題',exact:true})).toBeVisible();
  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.goto('/two/');
  await expect(page.getByRole('button',{name:'無題',exact:true})).toBeVisible();
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.getByRole('button',{name:'無題',exact:true})).toBeVisible();
  await context.setOffline(true);
  await page.goto('/one/');
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.goto('/two/');
  await expect(page.getByRole('button',{name:'無題',exact:true})).toBeVisible();
  await page.goto('/one/?no-recovery');
  await expect(page.getByRole('button',{name:'無題',exact:true})).toBeVisible();
});
/** @brief Recovery-disabled sessions must leave all stored records untouched. */
test('no-recovery isolates the document, history and draft from storage', async ({page}) => {
  await page.goto('/one/');
  const stored = await page.evaluate(() => {
    const key = 'totonou-phase1:/one/:document';
    localStorage.setItem(key, JSON.stringify({
      schemaVersion: 1, title: '通常文書', roots: [], crossLinks: [],
    }));
    for (const name of [key + ':draft', key + ':map-view', 'totonou:recovery:/one/']) {
      localStorage.setItem(name, 'unchanged');
    }
    return JSON.stringify(localStorage);
  });
  await page.addInitScript(() => {
    if (!new URLSearchParams(location.search).has('no-recovery')) return;
    window.storageCalls = [];
    const record = method => {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function(...args) {
        if (this === window.localStorage) {
          window.storageCalls.push([method, ...args]);
        }
        return original.apply(this, args);
      };
    };
    for (const method of ['getItem', 'setItem', 'removeItem', 'clear']) {
      record(method);
    }
  });
  await page.goto('/one/?no-recovery');
  await expect(page.getByRole('status')).toContainText('自動保存なし');
  const item = page.getByRole('button', {name: '無題', exact: true});
  await item.dblclick();
  await page.getByRole('textbox', {name: '項目名'}).fill('隔離モード');
  await page.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(page.getByRole('button', {name: '隔離モード', exact: true})).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(item).toBeVisible();
  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByRole('button', {name: '隔離モード', exact: true})).toBeVisible();
  expect(await page.evaluate(() => window.storageCalls)).toEqual([]);
  await page.reload();
  await expect(item).toBeVisible();
  expect(await page.evaluate(() => window.storageCalls)).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(stored);
  await page.goto('/one/');
  await expect(page.getByRole('button', {name: '通常文書', exact: true})).toBeVisible();
});

/** @brief Exercise legacy JSON editing and export through the current application. */
test('legacy JSON keeps structure, links and unknown metadata', async ({page}) => {
  const document = {schemaVersion: 1, title: '旧形式', titleHeading: true, custom: 'keep',
    roots: [{text: '親', format: 'list', children: [{text: '子', format: 'list', children: []}]}],
    crossLinks: [{from: [], to: [0]}]};
  await page.goto('/one/?no-recovery');
  await page.locator('input[type=file]').setInputFiles({
    name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)),
  });
  await page.getByRole('button', {name: '親', exact: true}).click();
  await page.getByRole('button', {name: 'チェック項目', exact: true}).click();
  await page.getByRole('button', {name: '完了にする'}).click();
  await page.keyboard.press('Control+z');
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: '保存', exact: true}).click();
  await page.getByRole('button', {name: 'JSON', exact: true}).click();
  const {readFile} = await import('node:fs/promises');
  const exported = await download;
  expect(exported.suggestedFilename()).toBe('旧形式.json');
  const saved = JSON.parse(await readFile(await exported.path(), 'utf8'));
  expect(saved.custom).toBe('keep');
  expect(saved.crossLinks).toEqual(document.crossLinks);
  expect(saved.roots[0].text).toBe('[ ] 親');
  expect(saved.roots[0].children[0].text).toBe('子');
});

/** @brief Verify in-preview links reach their actual target without changing the app URL. */
test('Markdown headings and footnotes navigate inside the preview', async ({page}) => {
  await page.goto('/one/?no-recovery');
  await page.getByRole('button', {name: 'Markdownへ'}).click();
  await page.evaluate(() => {
    window.scrolled = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function(options) {
      window.scrolled.push(this.textContent);
      original.call(this, options);
    };
  });
  await page.getByRole('textbox', {name: 'Markdown原文'}).fill(
    '# Cover\n- [jump](#target)\n- Example[^1]\n' + '- filler\n'.repeat(100) +
    '## Target\n\n[^1]: note',
  );
  await page.getByRole('link', {name: 'jump'}).click();
  await page.getByRole('link', {name: '注釈 1'}).click();
  expect(await page.evaluate(() => window.scrolled)).toEqual([
    'Target', expect.stringContaining('note'),
  ]);
});

test('shared VS Code webview sends edits and renders authoritative responses',async({page})=>{
  await page.addInitScript(()=>{
    window.sent=[];
    window.acquireVsCodeApi=()=>({postMessage(message){window.sent.push(message);
      if(message.type==='ready')window.postMessage({type:'document',text:'# 文書\n- 項目\n',format:'markdown',version:1,dirty:false},'*');
      if(message.type==='edit')window.postMessage({type:'document',text:message.text,format:'markdown',version:2,dirty:true,requestId:message.requestId},'*');
    }});
  });
  await page.goto('/one/');
  await page.getByRole('button',{name:'項目',exact:true}).click();
  await page.locator('.node.selected').dblclick();
  await page.getByRole('textbox',{name:'項目名'}).fill('変更');
  await page.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(page.getByRole('button',{name:'変更',exact:true})).toBeVisible();
  const sent=await page.evaluate(()=>window.sent);
  expect(sent.filter(message=>message.type==='edit')).toHaveLength(1);
  expect(sent.find(message=>message.type==='edit').version).toBe(1);
  expect(sent.find(message=>message.type==='edit').text).toContain('変更');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.sent.some(message=>message.type==='save'))).toBe(true);
  expect(await page.evaluate(()=>Object.keys(localStorage).length)).toBe(0);
});

test('JSON import/export, invalid input, theme changes and reference timing',async({page})=>{
  const start=Date.now();
  await page.goto('/one/');
  await expect(page.getByRole('button',{name:'無題',exact:true})).toBeVisible();
  console.log('Static initial navigation to visible node (ms):',Date.now()-start);
  const source={schemaVersion:1,titleHeading:true,title:'既存',roots:[{text:'親',format:'list',note:'注釈',children:[{text:'子',format:'list',children:[]}]}],crossLinks:[{from:[],to:[0]}]};
  await page.locator('input[type=file]').setInputFiles({name:'example.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(source))});
  await expect(page.getByRole('button',{name:'親',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'親',exact:true}).click();
  await page.locator('.node.selected').dblclick();
  await page.getByRole('textbox',{name:'項目名'}).fill('変更済み');
  const editStart=Date.now();
  await page.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  console.log('Edit click to visible node (ms):',Date.now()-editStart);
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.getByRole('button', {name: 'JSON', exact: true}).click();
  const path=await (await download).path();
  const {readFile}=await import('node:fs/promises');
  const data=JSON.parse(await readFile(path,'utf8'));
  expect(data.roots[0].note).toBe('注釈');
  expect(data.crossLinks).toEqual(source.crossLinks);
  expect(data.roots[0].children[0].text).toBe('子');
  await page.locator('input[type=file]').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{}')});
  await expect(page.getByRole('status')).toContainText('JSON');
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.evaluate(()=>document.documentElement.style.setProperty('--surface','#ff0000'));
  await expect(page.getByRole('button',{name:'保存',exact:true})).toHaveCSS('background-color','rgb(255, 0, 0)');
});

test('updating one scope retains the old shell until clients close and leaves the other scope intact',async({page,context,request})=>{
  await page.goto('/one/');
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.reload();
  const other=await context.newPage();
  await other.goto('/two/');
  await other.evaluate(()=>navigator.serviceWorker.ready);
  await other.reload();
  const before=await page.evaluate(()=>caches.keys());
  const oldOne=before.find(key=>key.includes('/one/:'));
  const oldTwo=before.find(key=>key.includes('/two/:'));
  expect(oldOne).toBeTruthy();
  expect(oldTwo).toBeTruthy();
  await request.post('/__update');
  await page.evaluate(async()=>{const reg=await navigator.serviceWorker.ready;await reg.update();});
  await expect.poll(()=>page.evaluate(async()=>Boolean((await navigator.serviceWorker.ready).waiting))).toBe(true);
  const during=await page.evaluate(()=>caches.keys());
  expect(during).toContain(oldOne);
  expect(during).toContain(oldTwo);
  expect(during.some(key=>key.endsWith(':test-update'))).toBe(true);
  await page.reload();
  await expect(page).not.toHaveTitle(/ update$/);
  await page.close();
  await expect.poll(()=>other.evaluate(()=>caches.keys())).not.toContain(oldOne);
  const finalKeys=await other.evaluate(()=>caches.keys());
  expect(finalKeys).toContain(oldTwo);
  expect(finalKeys.some(key=>key.endsWith(':test-update'))).toBe(true);
  await context.setOffline(true);
  const updated=await context.newPage();
  await updated.goto('/one/');
  await expect(updated).toHaveTitle(/ update$/);
  await other.reload();
  await expect(other).not.toHaveTitle(/ update$/);
});

test('opens a legacy recovery document and leaves the recovery record intact', async ({page}) => {
  const legacy = {version: 1, document: {schemaVersion: 1, titleHeading: true, title: '旧版', roots: [], crossLinks: []}};
  await page.addInitScript(value => localStorage.setItem('totonou:recovery:/one/', value), JSON.stringify(legacy));
  await page.goto('/one/');
  await expect(page.getByRole('button', {name: '旧版', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'この項目の子を入力'}).click();
  await page.getByRole('textbox', {name: '項目名'}).fill('新しい項目');
  await page.keyboard.press('F2');
  await expect(page.getByRole('button', {name: '新しい項目', exact: true})).toBeVisible();
  const state = await page.evaluate(() => localStorage.getItem('totonou:recovery:/one/'));
  expect(JSON.parse(state)).toEqual(legacy);
});

test('keeps the draft on rejected VS Code updates', async ({page}) => {
  await page.addInitScript(() => {
    const source = '# 旧見出し\n\n本文';
    window.acquireVsCodeApi = () => ({postMessage(message) {
      if (message.type === 'ready') {
        window.postMessage({type: 'document', text: source, format: 'markdown', version: 1}, '*');
      }
      if (message.type === 'edit') {
        window.postMessage({type: 'document', text: source, format: 'markdown', version: 1, error: '競合', requestId: message.requestId}, '*');
      }
    }});
  });
  await page.goto('/one/');
  await page.locator('.node.selected').dblclick();
  await page.getByRole('textbox', {name: '項目名'}).fill('入力中の見出し');
  await page.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(page.getByRole('status')).toContainText('競合');
  await expect(page.getByRole('textbox', {name: '項目名'})).toHaveValue('入力中の見出し');
});

test('table and text drafts survive reload without entering undo history before confirmation', async ({page}) => {
  await page.goto('/one/');
  await page.locator('.node.selected').dblclick();
  await page.getByRole('textbox', {name: '項目名'}).fill('保存前タイトル');
  await page.reload();
  await expect(page.getByRole('textbox', {name: '項目名'})).toHaveValue('保存前タイトル');
  await page.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(page.getByRole('button', {name: '保存前タイトル', exact: true})).toBeVisible();
  await page.getByRole('button', {name: '表を追加', exact: true}).click();
  await expect(page.locator('dialog:modal')).toBeVisible();
  await page.getByRole('textbox', {name: '1行1列', exact: true}).fill('科目');
  await page.getByRole('button', {name: '行を追加', exact: true}).click();
  await page.getByRole('textbox', {name: '3行1列', exact: true}).fill('数学');
  await page.reload();
  await expect(page.getByRole('textbox', {name: '3行1列', exact: true})).toHaveValue('数学');
  await page.getByRole('button', {name: '確定', exact: true}).click();
  await expect(page.getByRole('button', {name: /科目.*数学/})).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', {name: /科目.*数学/})).toHaveCount(0);
});

test('loads a local image and prepares full-document print content', async ({page}) => {
  await page.addInitScript(() => { window.print = () => { window.printed = true; }; });
  await page.goto('/one/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name: '画像を追加'}).click();
  await (await chooser).setFiles({
    name: 'one.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=', 'base64'),
  });
  await expect(page.locator('.image-fields img')).toHaveCount(1);
  await page.getByRole('textbox', {name: '代替テキスト'}).fill('サンプル画像');
  await page.getByRole('button', {name: '確定', exact: true}).click();
  await expect(page.getByRole('img', {name: 'サンプル画像'})).toBeVisible();
  await page.getByRole('button', {name: '印刷', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.printed)).toBe(true);
  await page.emulateMedia({media: 'print'});
  await expect(page.locator('.print-view img')).toBeVisible();
  await expect(page.getByRole('button', {name: '保存', exact: true})).toBeHidden();
});

test('two-finger pinch changes the map scale', async ({browser}) => {
  const context = await browser.newContext({hasTouch: true, isMobile: true});
  try {
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:4173/one/');
    await expect(page.getByRole('slider', {name: '倍率'})).toHaveValue('100');
    const bounds = await page.locator('.map-viewport').boundingBox();
    const client = await context.newCDPSession(page);
    const y = bounds.y + 60;
    await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: 100, y, id: 1}, {x: 200, y, id: 2}]});
    await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: 65, y, id: 1}, {x: 235, y, id: 2}]});
    await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await expect(page.getByRole('slider', {name: '倍率'})).toHaveValue('170');
  } finally {
    await context.close();
  }
});

test('migrates unfinished legacy Markdown without changing its recovery record', async ({page}) => {
  const old = {
    version: 1, view: 'markdown', path: [], title: '旧文書',
    document: {schemaVersion: 1, titleHeading: true, title: '旧文書', roots: [], crossLinks: []},
    markdown: '# 旧文書\n- 入力中', refs: [],
  };
  await page.addInitScript(value => localStorage.setItem('totonou:recovery:/one/', value), JSON.stringify(old));
  await page.goto('/one/');
  await expect(page.getByRole('textbox', {name: 'Markdown原文'})).toHaveValue(old.markdown);
  await page.getByRole('textbox', {name: 'Markdown原文'}).press('Control+Enter');
  await expect(page.getByRole('main', {name: 'Markdown', exact: true})).toContainText('入力中');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('totonou:recovery:/one/')))).toEqual(old);
  await page.reload();
  await expect(page.getByRole('button', {name: '入力中', exact: true})).toBeVisible();
});

test('touch long press moves a branch into another node', async ({browser}) => {
  const context = await browser.newContext({hasTouch: true, isMobile: true, viewport: {width: 650, height: 700}});
  try {
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:4173/one/');
    await page.locator('input[type=file]').setInputFiles({
      name: 'move.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
        schemaVersion: 1, titleHeading: true, title: '移動', roots: [{text: '移動する項目', children: []}, {text: '移動先', children: []}], crossLinks: [],
      })),
    });
    const node = page.getByRole('button', {name: '移動する項目', exact: true});
    const target = page.getByRole('button', {name: '移動先', exact: true});
    await expect(node).toBeVisible();
    const from = await node.boundingBox(), to = await target.boundingBox();
    const client = await context.newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: from.x + from.width / 2, y: from.y + from.height / 2}]});
    await expect(node).toHaveClass(/dragging/);
    await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: to.x + to.width / 2, y: to.y + to.height / 2}]});
    await expect(target).toHaveAttribute('data-drop', 'child');
    await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    const state = await page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')));
    expect(state.roots).toHaveLength(1);
    expect(state.roots[0].children[0].text).toBe('移動する項目');
  } finally {
    await context.close();
  }
});

test('Markdown list commands and inline styles update the source without changing the saved document prematurely', async ({page}) => {
  await page.goto('/one/');
  await page.getByRole('button', {name: 'Markdownへ'}).click();
  const source = page.getByRole('textbox', {name: 'Markdown原文'});
  await source.fill('# 文書\n- 一つ');
  await source.press('End');
  await source.press('Enter');
  await expect(source).toHaveValue('# 文書\n- 一つ\n- ');
  await expect(page.getByRole('button', {name: /^(確定|取消)$/})).toHaveCount(0);
  await expect(page.getByRole('toolbar', {name: 'Markdownの書式'})).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('totonou-phase1:/one/:document'))).toBeNull();
  await source.fill('# 文書\n- **一つ**');
  await page.getByRole('button', {name: 'Mindmapへ'}).click();
  await expect(page.locator('.map-viewport')).toContainText('一つ');
});

test('structured clipboard copies a branch in one undo step without dropping its metadata', async ({page}) => {
  await page.goto('/one/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'branch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      schemaVersion: 1, titleHeading: true, title: '文書', roots: [{text: '親', custom: 5, children: [{text: '子', children: []}]}],
      crossLinks: [{from: [0], to: [0, 0]}],
    })),
  });
  const parent = page.getByRole('button', {name: '親', exact: true});
  await parent.click();
  const clipboard = await parent.evaluateHandle(element => {
    const data = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('copy', {clipboardData: data, bubbles: true, cancelable: true}));
    return data;
  });
  const root = page.getByRole('button', {name: '文書', exact: true});
  await root.click();
  await root.evaluate((element, data) => element.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true})), clipboard);
  await expect(parent).toHaveCount(2);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')));
  expect(saved.roots[1].custom).toBe(5);
  expect(saved.crossLinks).toHaveLength(2);
  await page.keyboard.press('Control+z');
  await expect(parent).toHaveCount(1);
});

test('restores a legacy code block draft and opens a dedicated editor on double click', async ({page}) => {
  const legacy = {version: 1, path: [], document: {schemaVersion: 1, titleHeading: true, title: '文書', roots: [], crossLinks: []},
    dialog: {kind: 'block', existing: false, language: 'js', body: 'const x = 1;'}};
  await page.addInitScript(value => localStorage.setItem('totonou:recovery:/one/', value), JSON.stringify(legacy));
  await page.goto('/one/');
  await expect(page.getByRole('textbox', {name: '内容', exact: true})).toHaveValue('const x = 1;');
  await page.getByRole('button', {name: '確定', exact: true}).click();
  const codeNode = page.getByRole('button', {name: /const x = 1/});
  await codeNode.dblclick();
  await expect(page.locator('dialog select, dialog input')).toHaveCount(0);
  await page.getByRole('textbox', {name: '内容', exact: true}).fill('const x = 2;');
  await page.getByRole('button', {name: '確定', exact: true}).click();
  await expect(page.getByRole('button', {name: /const x = 2/})).toBeVisible();
  await page.getByRole('button', {name: 'Markdownへ'}).click();
  await expect(page.getByLabel('Markdown原文')).toHaveValue(/`{3}js/);
});

test('migrates legacy zoom, scroll and collapsed branches without altering the old record', async ({page}) => {
  await page.setViewportSize({width: 420, height: 680});
  const legacy = {version: 1, mapViewport: {zoom: 1.7, left: 125, top: 0}, folded: [[0]],
    document: {schemaVersion: 1, titleHeading: true, title: '旧版', roots: [
      {text: '親', children: [{text: '一時非表示', children: []}]},
      {text: '別の枝', children: [{text: '表示中', children: []}]},
    ], crossLinks: []}};
  await page.addInitScript(value => localStorage.setItem('totonou:recovery:/one/', value), JSON.stringify(legacy));
  await page.goto('/one/');
  await expect(page.getByRole('button', {name: '等倍に戻す'})).toHaveText('170%');
  await expect(page.getByRole('button', {name: '一時非表示', exact: true})).toHaveCount(0);
  await expect.poll(() => page.locator('.map-viewport').evaluate(element => element.scrollLeft)).toBe(125);
  await page.locator('.map-viewport').evaluate(element => { element.scrollLeft = 190; });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document:map-view'))?.view.left)).toBe(190);
  await page.reload();
  await expect.poll(() => page.locator('.map-viewport').evaluate(element => element.scrollLeft)).toBe(190);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('totonou:recovery:/one/')))).toEqual(legacy);
});

test('map display controls, checklist toggling and keyboard undo work independently', async ({page}) => {
  await page.goto('/one/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'view.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      schemaVersion: 1, titleHeading: true, title: '文書',
      roots: [{text: '[ ] 確認する', children: []}, {text: '別の枝', children: []}], crossLinks: [],
    })),
  });
  await page.getByRole('button', {name: /確認する/}).click();
  await page.getByRole('button', {name: 'フォーカス', exact: true}).click();
  await expect(page.locator('.dimmed').getByRole('button', {name: '別の枝', exact: true})).toBeVisible();
  await page.getByRole('button', {name: '完了にする', exact: true}).click();
  await expect(page.getByRole('button', {name: 'チェックを外す', exact: true})).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', {name: '完了にする', exact: true})).toBeVisible();
  await page.getByRole('combobox', {name: 'ノードの最大幅'}).selectOption('120');
  await expect(page.getByRole('combobox', {name: 'ノードの最大幅'})).toHaveValue('120');
  await page.getByRole('button', {name: '等倍に戻す'}).click();
  await expect(page.getByRole('slider', {name: '倍率'})).toHaveValue('100');
  await page.getByRole('button', {name: '全体表示', exact: true}).click();
  await expect(page.getByRole('slider', {name: '倍率'})).toHaveValue('100');
});

test('new document asks before replacing content and supports undo', async ({page}) => {
  await page.goto('/one/');
  await page.getByRole('button', {name: 'この項目の子を入力'}).click();
  await page.getByRole('textbox', {name: '項目名'}).fill('新しい項目');
  await page.keyboard.press('F2');
  const button = page.getByRole('button', {name: '新規', exact: true});
  page.once('dialog', dialog => dialog.dismiss());
  await button.click();
  await expect(page.getByRole('button', {name: '新しい項目', exact: true})).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await button.click();
  await expect(page.getByRole('button', {name: '新しい項目', exact: true})).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', {name: '新しい項目', exact: true})).toBeVisible();
});

for (const hasTouch of [false, true]) {
  test.describe(hasTouch ? 'touch panel' : 'desktop panel', () => {
    test.use({hasTouch});
    test('compact commands, exclusive list formats and undoable branch deletion', async ({page}) => {
      await page.goto('/one/');
      await page.locator('input[type=file]').setInputFiles({
        name: 'branch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
          schemaVersion: 1, title: '計画', roots: [{text: '親', children: [{text: '子', children: []}]}],
        })),
      });
      const parent = page.getByRole('button', {name: '親', exact: true});
      const child = page.getByRole('button', {name: '子', exact: true});
      await parent.click();
      const panel = page.locator('.node-actions');
      for (const name of ['編集', '＋ 子項目']) {
        await expect(panel.getByRole('button', {name, exact: true})).toHaveCount(0);
      }
      for (const name of ['枝をコピー', '貼り付け', '削除']) {
        await expect(panel.getByRole('button', {name, exact: true})).toHaveCount(hasTouch ? 1 : 0);
      }
      const formats = panel.getByRole('group', {name: 'リスト形式'});
      for (const name of ['番号付き', 'チェック項目', '箇条書き']) {
        await formats.getByRole('button', {name}).click();
        await expect(formats.getByRole('button', {pressed: true})).toHaveAccessibleName(name);
      }
      if (hasTouch) {
        await panel.getByRole('button', {name: '削除', exact: true}).tap();
      } else {
        await parent.press('Delete');
      }
      await expect(parent).toHaveCount(0);
      await expect(child).toHaveCount(0);
      await page.keyboard.press('Control+z');
      await expect(child).toBeVisible();
    });
  });
}

test('node entry confirms one edit at a time and continues with child and sibling entries', async ({page}) => {
  await page.goto('/one/');
  const item = page.getByRole('button', {name: '無題', exact: true});
  await item.locator('..').getByRole('button', {name: 'この項目の子を入力'}).click();
  let editor = page.getByRole('textbox', {name: '項目名'});
  await expect(editor).toBeFocused();
  await expect(page.locator('.draft-form')).toHaveCount(0);
  const originalEditor = await editor.elementHandle();
  await editor.fill('最初の子');
  await editor.dispatchEvent('compositionstart');
  await editor.dispatchEvent('keydown', {key: 'Enter', bubbles: true, isComposing: true});
  expect(await page.evaluate(() => localStorage.getItem('totonou-phase1:/one/:document'))).toBeNull();
  await editor.dispatchEvent('compositionend');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', {name: '最初の子', exact: true})).toBeVisible();
  await expect(editor).toHaveValue('');
  await expect(editor).toBeFocused();
  expect(await originalEditor.evaluate(element => element === document.activeElement)).toBe(true);
  await editor.fill('次の子');
  await page.keyboard.press('Tab');
  await expect(editor).toHaveValue('');
  await editor.fill('孫ノード');
  await page.getByRole('button', {name: '無題', exact: true}).click();
  await expect(editor).toHaveCount(0);
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')));
  expect((await read()).roots.map(child => child.text)).toEqual(['最初の子', '次の子']);
  expect((await read()).roots[1].children[0].text).toBe('孫ノード');
  await page.keyboard.press('Control+z');
  expect((await read()).roots[1].children).toHaveLength(0);
});

test('recovers unfinished node entry without saving a placeholder and confirms it on the map background', async ({page}) => {
  await page.goto('/one/');
  await page.getByRole('button', {name: 'この項目の子を入力'}).click();
  const editor = page.getByRole('textbox', {name: '項目名'});
  await editor.fill('復元する子');
  await page.reload();
  await expect(editor).toHaveValue('復元する子');
  expect(await page.evaluate(() => localStorage.getItem('totonou-phase1:/one/:document'))).toBeNull();
  await page.locator('.map-viewport').click({position: {x: 2, y: 2}});
  await expect(page.getByRole('button', {name: '復元する子', exact: true})).toBeVisible();
  await expect(editor).toHaveCount(0);
});

test('narrow map opens secondary actions from the menu and the node context menu', async ({page}) => {
  await page.setViewportSize({width: 420, height: 700});
  await page.goto('/one/');
  const menu = page.getByRole('button', {name: 'その他の編集操作'});
  const note = page.getByRole('button', {name: '表を追加', exact: true});
  await expect(note).toHaveCount(0);
  await menu.click();
  await expect(note).toBeVisible();
  await menu.click();
  await page.getByRole('button', {name: '無題', exact: true}).click({button: 'right'});
  await expect(note).toBeVisible();
  await expect(page.getByRole('button', {name: '無題', exact: true})).toHaveClass(/selected/);
});

test('Markdown retains matched arrows and waits for explicit consent before removing unmatched arrows', async ({page}) => {
  await page.goto('/one/');
  const data = {
    schemaVersion: 1, titleHeading: true, title: 'リンク', roots: ['甲', '乙', '丙'].map(text => ({text, children: [], format: 'list'})),
    crossLinks: [{from: [], to: [0]}, {from: [1], to: [2]}],
  };
  await page.locator('input[type=file]').setInputFiles({name: 'arrows.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))});
  await page.getByRole('button', {name: 'Markdownへ'}).click();
  const editor = page.getByRole('textbox', {name: 'Markdown原文'});
  await editor.fill('# リンク\n- 甲\n- 乙\n');
  await page.getByRole('textbox', {name: 'Markdown原文'}).press('Control+Enter');
  const choice = page.getByRole('alertdialog', {name: '矢印の解除を確認'});
  await expect(choice).toContainText('1件');
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')));
  expect((await read()).crossLinks).toEqual(data.crossLinks);
  await choice.getByRole('button', {name: '編集に戻る'}).click();
  await expect(editor).toHaveValue('# リンク\n- 甲\n- 乙\n');
  await page.getByRole('textbox', {name: 'Markdown原文'}).press('Control+Enter');
  await choice.getByRole('button', {name: '該当する矢印を解除して反映'}).click();
  await expect(choice).toHaveCount(0);
  expect((await read()).crossLinks).toEqual([{from: [], to: [0]}]);
});

test('arrow navigation and Shift+Enter insert a sibling above the focused node', async ({page}) => {
  await page.goto('/one/');
  await page.getByRole('button', {name: 'この項目の子を入力'}).click();
  await page.getByRole('textbox', {name: '項目名'}).fill('新しい項目');
  await page.keyboard.press('F2');
  const root = page.getByRole('button', {name: '無題', exact: true});
  const first = page.getByRole('button', {name: '新しい項目', exact: true});
  await root.focus();
  await root.press('ArrowRight');
  await expect(first).toBeFocused();
  await first.press('Shift+Enter');
  await page.getByRole('textbox', {name: '項目名'}).fill('上の項目');
  await expect(page.locator('.draft-form')).toHaveCount(0);
  await page.keyboard.press('F2');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')));
  expect(saved.roots.map(node => node.text)).toEqual(['上の項目', '新しい項目']);
});

test('an active map drag auto-scrolls near the viewport boundary and stops at drag end', async ({page}) => {
  await page.setViewportSize({width: 950, height: 400});
  await page.goto('/one/');
  await page.locator('input[type=file]').setInputFiles({name: 'long.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({schemaVersion: 1, title: '長いマップ', titleHeading: true,
      roots: Array.from({length: 30}, (_, index) => ({text: '項目' + index, children: []})), crossLinks: []}))});
  const node = page.getByRole('button', {name: '項目0', exact: true});
  const viewport = page.locator('.map-viewport');
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await node.dispatchEvent('dragstart', {dataTransfer});
  const bounds = await viewport.boundingBox();
  await viewport.dispatchEvent('dragover', {dataTransfer, clientX: bounds.x + 70, clientY: bounds.y + bounds.height - 3});
  await expect.poll(() => viewport.evaluate(element => element.scrollTop)).toBeGreaterThan(30);
  await node.dispatchEvent('dragend', {dataTransfer});
  const stopped = await viewport.evaluate(element => element.scrollTop);
  await viewport.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await viewport.evaluate(element => element.scrollTop)).toBe(stopped);
});

/** @brief Compare the compact map area and verify annotation editing from its label. */
test('compact toolbar keeps the map usable and opens notes in place', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/one/');
  const value = {schemaVersion: 1, titleHeading: true, title: '計画',
    roots: [{text: '準備', format: 'list', note: '確認事項',
      children: [{text: '調査', format: 'list', children: []}]}, {text: '実施', format: 'list', children: []}],
    crossLinks: []};
  await page.locator('input[type=file]').setInputFiles({
    name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
  });
  await page.getByRole('button', {name: '準備', exact: true}).click();
  const canvas = await page.locator('.map-viewport').boundingBox();
  expect(canvas.height).toBeGreaterThanOrEqual(627);
  await page.getByRole('button', {name: '注釈を表示・編集: 確認事項'}).click();
  await expect(page.locator('dialog:modal')).toBeVisible();
  const note = page.getByRole('textbox', {name: '注釈', exact: true});
  await note.click();
  await note.fill('変更済み');
  await page.getByRole('button', {name: '確定', exact: true}).click();
  await expect(page.getByRole('button', {name: '注釈を表示・編集: 変更済み'})).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', {name: '注釈を表示・編集: 確認事項'})).toBeVisible();
});

test('save menu downloads each format', async ({page}) => {
  await page.goto('/one/');
  for (const [label, extension] of Object.entries({JSON: 'json', Markdown: 'md', OPML: 'opml', SVG: 'svg', PNG: 'png'})) {
    await page.getByRole('button', {name: '保存', exact: true}).click();
    const download = page.waitForEvent('download');
    await page.locator('#save-options').getByRole('button', {name: label}).click();
    expect((await download).suggestedFilename()).toBe('無題.' + extension);
    await expect(page.locator('#save-options')).toBeHidden();
  }
});

test('header and footer separate document commands from map controls', async ({page}) => {
  await page.goto('/one/');
  const header = page.locator('header');
  await expect(header.getByRole('button', {name: /Undo|Redo/})).toHaveCount(0);
  await expect(header.locator('.view-tools [aria-label="キーボードショートカット"]')).toBeVisible();
  await expect(header.locator('.document-line, .paste-import, .map-tools')).toHaveCount(0);
  for (const width of [320, 390, 1024]) {
    await page.setViewportSize({width, height: 700});
    const tools = page.locator('footer .map-tools');
    await expect(tools).toBeVisible();
    await expect(tools.locator('.zoom-control > :first-child')).toHaveAttribute('aria-label', '全体表示');
    await expect(tools.getByRole('button', {name: '拡大'})).toHaveCSS('border-radius', '50%');
    const box = await tools.boundingBox();
    expect(box.height).toBeLessThanOrEqual(28);
    for (const name of ['縮小', '拡大']) {
      const step = tools.getByRole('button', {name});
      await expect(step).toHaveCSS('height', '22px');
      await expect(step).toHaveCSS('width', '22px');
    }
    const percentage = tools.locator('.zoom-control > :first-child + .actual-size');
    await expect(percentage).toBeVisible();
    expect(await percentage.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeCloseTo(width - (width > 760 ? 14 : 8), 0);
    expect(await tools.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await header.getByRole('button', {name: 'Markdownへ'}).click();
  await expect(page.locator('footer .map-tools')).toHaveCount(0);
  await header.getByRole('button', {name: 'キーボードショートカット'}).click();
  const shortcuts = page.locator('#shortcutPanel table');
  await expect(shortcuts.getByRole('row', {name: /箇条書きを続ける/})).toContainText('Enter');
  await page.keyboard.press('Escape');
  await expect(shortcuts).toBeHidden();
});

/** @brief Protect a recovered edit and allow replacement after a JSON backup. */
test('replacement distinguishes a recovered edit from a JSON backup', async ({page}) => {
  await page.goto('/one/');
  const file = page.locator('input[type=file]');
  const loadMarkdown = (name, text) => file.setInputFiles({
    name, mimeType: 'text/markdown', buffer: Buffer.from(text),
  });
  await loadMarkdown('first.md', '# 計画\n- 先に残す\n');
  const original = page.getByRole('button', {name: '先に残す', exact: true});
  await expect(original).toBeVisible();
  await page.reload();
  const warning = page.waitForEvent('dialog');
  const pendingImport = loadMarkdown('second.md', '# 別の計画\n- 新しい項目\n');
  const dialog = await warning;
  expect(dialog.message()).toContain('JSONに保存していない変更');
  await dialog.dismiss();
  await pendingImport;
  await expect(original).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: '保存', exact: true}).click();
  await page.getByRole('button', {name: 'JSON', exact: true}).click();
  expect((await download).suggestedFilename()).toBe('計画.json');
  await page.reload();
  await loadMarkdown('second.md', '# 別の計画\n- 新しい項目\n');
  await expect(page.getByRole('button', {name: '新しい項目', exact: true})).toBeVisible();
});

/** @brief Keep original image bytes in Markdown and show a bounded edit field. */
test('Markdown compacts embedded images without changing saved bytes', async ({page}) => {
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=';
  await page.goto('/one/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'embedded.md', mimeType: 'text/markdown',
    buffer: Buffer.from('# 画像\n- ![原本](data:image/png;base64,' + image + ')\n'),
  });
  await page.getByRole('button', {name: 'Markdownへ'}).click();
  const source = page.getByRole('textbox', {name: 'Markdown原文'});
  await expect(source).toHaveValue(/totonou-image:1/);
  await source.press('End');
  await source.press('Enter');
  await source.press('N');
  const expected = 'data:image/png;base64,' + image;
  await expect.poll(() => page.evaluate(() => localStorage.getItem('totonou-phase1:/one/:document:draft'))).toContain(expected);
  await source.blur();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('totonou-phase1:/one/:document'))).toContain(expected);
});

test('large JSON retains draft recovery after the browser records a file backup', async ({page}) => {
  await page.goto('/one/');
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 202;
    const context = canvas.getContext('2d');
    const pixels = context.createImageData(202, 202);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = Math.random() * 255;
      pixels.data[i + 1] = Math.random() * 255;
      pixels.data[i + 2] = Math.random() * 255;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL();
  });
  const document = {schemaVersion: 1, title: '画像入り', titleHeading: true, roots: [
    {text: '準備', children: []},
    ...Array.from({length: 7}, (_, i) => ({text: '![画像' + i + '](' + png + ')', children: []})),
  ]};
  await page.locator('input[type=file]').setInputFiles({
    name: 'large.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)),
  });
  const subject = page.getByRole('button', {name: '準備', exact: true});
  await subject.dblclick();
  await page.getByRole('textbox', {name: '項目名'}).fill('入力途中');
  await page.reload();
  await expect(page.getByRole('textbox', {name: '項目名'})).toHaveValue('入力途中');
});

test('protects a draft owned by another tab and offers export for a mismatched record', async ({page, context}) => {
  const key = 'totonou-phase1:/one/:document';
  await page.goto('/one/');
  const other = await context.newPage();
  await other.goto(page.url());
  const node = tab => tab.getByRole('button', {name: '無題', exact: true});
  const draft = tab => tab.getByRole('textbox', {name: '項目名'});
  await node(page).dblclick();
  await draft(page).fill('最初の下書き');
  await node(other).dblclick();
  await draft(other).fill('別タブの入力');
  await other.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(other.getByRole('status')).toContainText('別のタブに入力途中');
  const original = await page.evaluate(key => localStorage.getItem(key + ':draft'), key);
  expect(original).toContain('最初の下書き');
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({
    schemaVersion: 1, titleHeading: true, title: '外部で更新', roots: [], crossLinks: [],
  })), key);
  await page.reload();
  await expect(draft(page)).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: '下書きを書き出す'}).click();
  const {readFile} = await import('node:fs/promises');
  expect(await readFile(await (await download).path(), 'utf8')).toBe(original);
  expect(await page.evaluate(key => localStorage.getItem(key + ':draft'), key)).toBe(original);
});

test('floating toolbar leaves the parent node clickable', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 800});
  await page.goto('/one/');
  await page.getByRole('combobox', {name: 'ノードの最大幅'}).selectOption('400');
  await page.getByRole('button', {name: '等間隔'}).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      schemaVersion: 1, titleHeading: true, title: '計画', roots: [
        {text: '準備', note: '確認事項', children: [{text: '調査', children: []}]},
        {text: '**実施**', children: []},
      ],
    })),
  });
  await page.getByRole('button', {name: '準備', exact: true}).click();
  const root = page.getByRole('button', {name: '計画', exact: true});
  await root.click();
  await expect(root).toHaveClass(/selected/);
  await expect(page.getByRole('status')).toContainText('3 項目');
});

test('auto detects imported JSON regardless of its first property', async ({page}) => {
  await page.goto('/one/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      custom: '保持', schemaVersion: 1, titleHeading: true, title: '計画', roots: [{text: '準備', children: []}],
    })),
  });
  await expect(page.getByRole('button', {name: '準備', exact: true})).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')).custom)).toBe('保持');
});

test('VS Code save shortcut commits the draft before requesting the file save', async ({page}) => {
  await page.addInitScript(() => {
    window.operations = [];
    window.acquireVsCodeApi = () => ({postMessage(message) {
      window.operations.push(message.type);
      if (message.type === 'ready') {
        window.postMessage({type: 'document', text: '# 計画\n- 項目\n', format: 'markdown', version: 1, dirty: false}, '*');
      }
      if (message.type === 'edit') {
        window.postMessage({type: 'document', text: message.text, format: 'markdown', version: 2, dirty: true, requestId: message.requestId}, '*');
      }
    }});
  });
  await page.goto('/one/');
  await page.getByRole('button', {name: '項目', exact: true}).dblclick();
  await page.getByRole('textbox', {name: '項目名'}).fill('変更後');
  await expect(page.getByRole('status')).toContainText('未確定');
  await page.keyboard.press('Control+s');
  await expect(page.getByRole('button', {name: '変更後', exact: true})).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.operations)).toEqual(['ready', 'edit', 'save']);
});

/** @brief Keep the saved document and permit JSON rescue when browser storage fails. */
test('storage quota failure preserves the original and exports current edits', async ({page}) => {
  const key = 'totonou-phase1:/one/:document';
  await page.goto('/one/');
  await page.getByRole('button', {name: 'この項目の子を入力'}).click();
  await page.getByRole('textbox', {name: '項目名'}).fill('新しい項目');
  await page.keyboard.press('F2');
  const node = page.getByRole('button', {name:'新しい項目', exact:true});
  await node.dblclick();
  await page.getByRole('textbox', {name:'項目名'}).fill('保存済み');
  await page.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(page.getByRole('status')).toContainText('自動保存済み');
  const original = await page.evaluate(key => localStorage.getItem(key), key);
  expect(original).toContain('保存済み');
  await page.evaluate(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(name, value) {
      if (name === key) throw new DOMException('Test quota', 'QuotaExceededError');
      return set.call(this, name, value);
    };
  }, key);
  await page.getByRole('button', {name:'保存済み', exact:true}).dblclick();
  await page.getByRole('textbox', {name:'項目名'}).fill('救出する編集');
  await page.getByRole('textbox', {name: '項目名'}).press('F2');
  await expect(page.getByRole('button', {name:'救出する編集', exact:true})).toBeVisible();
  await expect(page.getByRole('status')).toContainText('自動保存不可');
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original);
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name:'保存', exact:true}).click();
  await page.getByRole('button', {name: 'JSON', exact: true}).click();
  const {readFile} = await import('node:fs/promises');
  expect(JSON.parse(await readFile(await (await download).path(), 'utf8')).roots[0].text).toBe('救出する編集');
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original);
});

/** @brief Establish reproducible performance and layout reference measurements. */
test('Phase 8 baseline measurements', async ({browser}) => {
  test.setTimeout(180000);
  const {measureBaseline} = await import('./phase8-baseline.mjs');
  await measureBaseline(browser, 'http://127.0.0.1:4173/one/');
});

/** @brief New local documents start with the theme only, without changing restored documents. */
test('initial document contains only the theme node', async ({page}) => {
  await page.goto('/one/');
  await expect(page.locator('[data-map-node]')).toHaveCount(1);
  await expect(page.getByRole('button', {name: '無題', exact: true})).toHaveClass(/root/);
});

/** @brief Native Return, stable input focus, scale locking and multiline geometry on a small touch viewport. */
test('mobile software Return keeps a focused sibling entry and preserves page scale', async ({browser}) => {
  const context = await browser.newContext({hasTouch: true, isMobile: true, viewport: {width: 390, height: 844},
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
  try {
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:4173/one/');
    const meta = page.locator('meta[name=viewport]');
    const originalMeta = await meta.getAttribute('content');
    const slider = page.locator('.zoom-control input');
    await expect(slider).toBeHidden();
    await page.getByRole('button', {name: '縮小', exact: true}).tap();
    await expect(slider).toHaveValue('90');
    await page.getByRole('button', {name: 'この項目の子を入力'}).tap();
    const field = page.getByRole('textbox', {name: '項目名'});
    await expect(field).toBeFocused();
    await expect(meta).toHaveAttribute('content', /minimum-scale=1,maximum-scale=1/);
    const initial = await field.boundingBox();
    await field.fill('1行目\n2行目\n3行目\n4行目');
    expect((await field.boundingBox()).height).toBeGreaterThan(initial.height);
    const handle = await field.elementHandle();
    const submitReturn = () => field.evaluate(editor => editor.dispatchEvent(new InputEvent('beforeinput', {inputType: 'insertLineBreak', bubbles: true, cancelable: true})));
    await field.dispatchEvent('compositionstart');
    await submitReturn();
    await expect(field).toHaveValue('1行目\n2行目\n3行目\n4行目');
    await field.dispatchEvent('compositionend');
    await submitReturn();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    expect(await handle.evaluate(element => element === document.activeElement)).toBe(true);
    await field.fill('2番目');
    await submitReturn();
    await expect(field).toHaveValue('');
    await submitReturn();
    await expect(field).toHaveCount(0);
    await expect(meta).toHaveAttribute('content', originalMeta);
    await expect(slider).toHaveValue('90');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')).roots.map(node => node.text))).toEqual(['1行目\n2行目\n3行目\n4行目', '2番目']);
    expect(await page.evaluate(() => window.visualViewport.scale)).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    // Closing the keyboard mid-composition must wait for conversion to finish.
    const node = page.getByRole('button', {name: '2番目', exact: true});
    await node.tap();
    await node.tap();
    await expect(field).toBeFocused();
    await field.fill('変換確定');
    await field.dispatchEvent('compositionstart');
    await field.evaluate(editor => editor.blur());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    await expect(field).toHaveValue('変換確定');
    await field.dispatchEvent('compositionend');
    await expect(field).toHaveCount(0);
    await expect(page.getByRole('button', {name: '変換確定', exact: true})).toBeVisible();
  } finally {
    await context.close();
  }
});

/** @brief Selected branches drag immediately, without taking scrolling away from unselected branches. */
test('selected mobile node supports direct drag', async ({browser}) => {
  const context = await browser.newContext({hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}});
  try {
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:4173/one/');
    const value = {schemaVersion: 1, title: '計画', roots: [{text: '移動元', children: []}, {text: '移動先', children: []}]};
    await page.locator('input[type=file]').setInputFiles({name: 'drag.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value))});
    const from = page.getByRole('button', {name: '移動元', exact: true});
    const to = page.getByRole('button', {name: '移動先', exact: true});
    await from.tap();
    await expect(from).toHaveCSS('touch-action', 'none');
    await expect(to).toHaveCSS('touch-action', 'manipulation');
    const start = await from.boundingBox();
    const end = await to.boundingBox();
    const client = await context.newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: start.x + start.width / 2, y: start.y + start.height / 2}]});
    await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: end.x + end.width / 2, y: end.y + end.height / 2}]});
    await expect(from).toHaveClass(/dragging/);
    await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')).roots[0].children[0]?.text)).toBe('移動元');
  } finally {
    await context.close();
  }
});

test.describe('compact touch editors', () => {
  test.use({hasTouch: true, isMobile: true, viewport: {width: 360, height: 680}});
  /** @brief Simulate keyboard resize and Safari panning while the document stays fixed. */
  for (const markdown of [false, true]) {
    test(`keeps mobile bars anchored in ${markdown ? 'Markdown' : 'map'} view`, async ({page}) => {
      await page.goto('/one/');
      await expect(page.locator('header [aria-controls="shortcutPanel"]')).toBeHidden();
      if (markdown) {
        await page.getByRole('button', {name: 'Markdownへ'}).tap();
        await page.locator('.source').fill('line\n'.repeat(120));
      } else {
        await page.getByRole('button', {name: 'この項目の子を入力'}).tap();
        await page.locator('.map-inline-edit').fill('line\n'.repeat(30));
      }
      const footer = page.locator('footer');
      const before = await footer.boundingBox();
      await page.evaluate(() => {
        Object.defineProperties(visualViewport, {height: {value: 350}, offsetTop: {value: 40}});
        visualViewport.dispatchEvent(new Event('resize'));
      });
      await expect.poll(async () => (await page.locator('header').boundingBox()).y).toBe(40);
      const main = page.locator('main');
      const box = await main.boundingBox();
      expect(box.y + box.height).toBe(390);
      expect(await main.evaluate(element => {
        element.scrollTop = 80;
        return element.scrollTop;
      })).toBeGreaterThan(0);
      expect(await footer.boundingBox()).toEqual(before);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });
  }
  test('opens native image selection, cancels replacements and folds on the node', async ({page}) => {
    await page.goto('/one/');
    const panel = page.locator('.node-actions');
    const dialog = page.locator('dialog:modal');
    await expect(panel.getByRole('button')).toHaveCount(6);
    const labels = await panel.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
    expect(labels).toEqual(['枝をコピー', '貼り付け', '削除', '注釈', '矢印', 'その他の編集操作']);
    await panel.getByRole('button', {name: 'その他の編集操作'}).tap();
    await expect(panel.getByLabel('Undo')).toBeVisible();
    await expect(panel.getByLabel('Redo')).toBeVisible();
    for (const name of ['注釈', '表を追加', 'コードブロックを追加']) {
      await panel.getByRole('button', {name, exact: true}).tap();
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await dialog.getByText('取消').tap();
    }
    const file = {name: 'sample.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=', 'base64')};
    const picker = page.waitForEvent('filechooser');
    await panel.getByRole('button', {name: '画像を追加'}).tap();
    await (await picker).setFiles(file);
    await dialog.getByLabel('代替テキスト').fill('原本');
    await dialog.getByText('確定').tap();
    const image = page.getByRole('img', {name: '原本'});
    await image.tap();
    const replacement = page.waitForEvent('filechooser');
    await image.tap();
    await (await replacement).setFiles(file);
    await expect(dialog.getByLabel('代替テキスト')).toHaveValue('原本');
    await dialog.getByText('取消').tap();
    await expect(panel.getByRole('button', {name: '折りたたむ'})).toHaveCount(0);
    await page.getByLabel('この枝を折りたたむ').tap();
    await expect(image).toHaveCount(0);
    await page.getByLabel('この枝を展開').tap();
    await expect(image).toBeVisible();
  });
});

test('header copies the entire document including uncommitted text in either view', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async text => {window.copied = text;},
      write: async ([item]) => {window.copied = (await item.getType('image/png')).type;}}});
  });
  await page.setViewportSize({width: 320, height: 680});
  await page.goto('/one/');
  const header = page.locator('.brand-row');
  const copy = header.getByRole('button', {name: 'クリップボードにコピー'});
  await expect(header.getByRole('button', {name: '印刷'})).toHaveAttribute('title', '印刷');
  await expect(copy).toBeVisible();
  await page.locator('.node.root').dblclick();
  await page.getByLabel('項目名').fill('テスト');
  await copy.click();
  await page.locator('#copy-options').getByText('Markdown', {exact: true}).click();
  expect(await page.evaluate(() => window.copied)).toContain('# テスト');
  await page.keyboard.press('F2');
  await page.getByLabel('Markdownへ').click();
  const source = page.getByLabel('Markdown原文');
  const raw = '# テスト\n- 項目1\n- 項目2';
  await source.fill(raw);
  await copy.click();
  await page.locator('#copy-options').getByText('Markdown', {exact: true}).click();
  expect(await page.evaluate(() => window.copied)).toBe(raw);
  await expect(page.getByRole('status')).toContainText('Markdownをコピーしました');
  await expect(page.getByText('Markdownをコピー', {exact: true})).toHaveCount(0);
  for (const [name, marker] of [['JSON', 'schemaVersion'], ['SVG', '<svg'], ['OPML', '<opml'], ['PNG', 'image/png']]) {
    await copy.click();
    await page.locator('#copy-options').getByText(name, {exact: true}).click();
    await expect.poll(() => page.evaluate(() => window.copied)).toContain(marker);
  }
  await expect(source).toHaveValue(raw);
});

test('task labels hide Markdown and retain completion after editing', async ({page}) => {
  await page.goto('/one/');
  await page.locator('input[type=file]').setInputFiles({name:'tasks.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({
    schemaVersion:1, title:'予定', titleHeading:true, roots:['[x] 完了', '[ ] 予定分'].map(text => ({text, children:[], format:'list'})),
  }))});
  for (const body of ['完了','予定分']) {
    await page.locator('.node').filter({hasText:body}).dblclick();
    const input = page.getByLabel('項目名');
    await expect(input).toHaveValue(body);
    await input.fill(body + '追記');
    await input.press('F2');
  }
  await page.getByLabel('Markdownへ').click();
  await expect(page.getByLabel('Markdown原文')).toHaveValue(/\[x\] 完了追記[\s\S]*\[ \] 予定分追記/);
});

test('arrow endpoint click and drag reconnect one link with undo', async ({page}) => {
  await page.goto('/one/');
  await page.locator('input[type=file]').setInputFiles({name:'arrow.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({
    schemaVersion:1, title:'計画', titleHeading:true, roots:['甲','乙','丙'].map(text => ({text, children:[], format:'list'})), crossLinks:[{from:[0],to:[1]}],
  }))});
  const links = () => page.evaluate(() => JSON.parse(localStorage.getItem('totonou-phase1:/one/:document')).crossLinks);
  const arrow = page.locator('.arrow-hit');
  await arrow.click();
  await page.getByRole('button', {name:'丙',exact:true}).click();
  expect(await links()).toEqual([{from:[0],to:[2]}]);
  await page.keyboard.press('Control+z');
  expect(await links()).toEqual([{from:[0],to:[1]}]);
  await arrow.click();
  await page.getByLabel('始点を変更').dragTo(page.getByRole('button', {name:'丙',exact:true}));
  expect(await links()).toEqual([{from:[2],to:[1]}]);
});

test('touch reconnect supports tapping the start handle and cancelling on blank space', async ({browser}) => {
  const page = await browser.newPage({hasTouch:true, isMobile:true, viewport:{width:390,height:844}});
  try {
    await page.goto('http://127.0.0.1:4173/one/');
    await page.locator('input[type=file]').setInputFiles({name:'touch.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
      schemaVersion:1,title:'地図',titleHeading:true,roots:['北','南','東'].map(text=>({text,children:[],format:'list'})),crossLinks:[{from:[0],to:[1]}],
    }))});
    await page.locator('.arrow-hit').tap();
    await page.getByLabel('始点を変更').tap();
    await page.getByRole('button',{name:'東',exact:true}).tap();
    await expect(page.locator('.arrow-hit')).toHaveAttribute('aria-label','矢印を選択: 東 → 南');
    await page.locator('.arrow-hit').tap();
    await page.locator('.map-viewport').tap({position:{x:6,y:6}});
    await expect(page.locator('.connector-handle')).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test('map keeps a single checkbox and consistent text insets', async ({page}) => {
  await page.goto('/one/');
  const labels = ['iiiiiiiiiiiiiii', 'WWWWWWWW', '文字幅の確認', '[ ] チェック項目'];
  await page.locator('input[type=file]').setInputFiles({name:'widths.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
    schemaVersion:1,title:'一覧',titleHeading:true,roots:labels.map(text=>({text,children:[],format:'list'})),
  }))});
  await expect(page.locator('.task-toggle')).toHaveCount(1);
  await expect(page.locator('.node .run-task')).toHaveCount(0);
  const gaps = await page.locator('.node:not(.root)').evaluateAll(nodes => nodes.map(node => {
    const text = node.querySelector('span').getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return box.right - text.right;
  }));
  for (const gap of gaps) expect(Math.abs(gap - 14)).toBeLessThan(2);
});

test('toolbar stays close to a middle sibling on desktop and to a lone node on mobile', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/one/');
  const panel = page.locator('.node-actions');
  const root = await page.locator('.node.root').boundingBox();
  expect((await panel.boundingBox()).y - root.y - root.height).toBeCloseTo(8, 0);
  await page.setViewportSize({width:1280,height:800});
  await page.locator('input[type=file]').setInputFiles({name:'siblings.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
    schemaVersion:1,title:'親',titleHeading:true,roots:Array.from({length:8},(_,i)=>({text:'項目'+i,children:[]})),
  }))});
  const item = page.getByRole('button',{name:'項目4',exact:true});
  await item.click();
  const box = await item.boundingBox();
  const tools = await panel.boundingBox();
  expect(Math.abs(box.y - tools.y)).toBeLessThan(10);
  expect(tools.x - box.x - box.width).toBeLessThan(42);
});

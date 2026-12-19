/** @file @brief Static distribution, recovery, history and legacy checks. */
import {test,expect} from '@playwright/test';
test('edit, history, persistence, isolation and offline restart',async({page,context})=>{
  await page.goto('/one/');
  await page.getByRole('button',{name:'項目',exact:true}).click();
  await page.getByRole('button',{name:'編集',exact:true}).click();
  await page.getByRole('textbox',{name:'項目名'}).fill('変更済み');
  await page.getByRole('button',{name:'確定'}).click();
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Undo'}).click();
  await expect(page.getByRole('button',{name:'項目',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Redo'}).click();
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.goto('/two/');
  await expect(page.getByRole('button',{name:'項目',exact:true})).toBeVisible();
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.getByRole('button',{name:'項目',exact:true})).toBeVisible();
  await context.setOffline(true);
  await page.goto('/one/');
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  await page.goto('/two/');
  await expect(page.getByRole('button',{name:'項目',exact:true})).toBeVisible();
});
for(const path of ['roundtrip','recovery']){
  test('legacy '+path,async({page})=>{
    await page.goto('/legacy/tests/'+path+'.html');
    await expect(page.locator('#result')).toContainText('PASS',{timeout:45000});
  });
}
test('shared VS Code webview sends edits and renders authoritative responses',async({page})=>{
  await page.addInitScript(()=>{
    window.sent=[];
    window.acquireVsCodeApi=()=>({postMessage(message){window.sent.push(message);
      if(message.type==='ready')window.postMessage({type:'document',text:'# 文書\n- 項目\n',format:'markdown',version:1,dirty:false},'*');
      if(message.type==='edit')window.postMessage({type:'document',text:message.text,format:'markdown',version:2,dirty:true},'*');
    }});
  });
  await page.goto('/one/');
  await page.getByRole('button',{name:'項目',exact:true}).click();
  await page.getByRole('button',{name:'編集',exact:true}).click();
  await page.getByRole('textbox',{name:'項目名'}).fill('変更');
  await page.getByRole('button',{name:'確定'}).click();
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
  await expect(page.getByRole('button',{name:'項目',exact:true})).toBeVisible();
  console.log('Static initial navigation to visible node (ms):',Date.now()-start);
  const source={schemaVersion:1,titleHeading:true,title:'既存',roots:[{text:'親',format:'list',note:'注釈',children:[{text:'子',format:'list',children:[]}]}],crossLinks:[{from:[],to:[0]}]};
  await page.locator('input[type=file]').setInputFiles({name:'example.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(source))});
  await expect(page.getByRole('button',{name:'親',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'親',exact:true}).click();
  await page.getByRole('button',{name:'編集',exact:true}).click();
  await page.getByRole('textbox',{name:'項目名'}).fill('変更済み');
  const editStart=Date.now();
  await page.getByRole('button',{name:'確定'}).click();
  await expect(page.getByRole('button',{name:'変更済み',exact:true})).toBeVisible();
  console.log('Edit click to visible node (ms):',Date.now()-editStart);
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'保存',exact:true}).click();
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

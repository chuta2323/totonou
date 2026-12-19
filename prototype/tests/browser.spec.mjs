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
/** @file @brief Record a synthetic, reproducible startup, edit and viewport baseline. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readdir, stat} from 'node:fs/promises';

/**
 * @brief Measure cold startup and saved edits, and record screenshots for layout comparisons.
 * @param [in] browser Chromium instance.
 * @param [in] base Deployment URL ending in a slash.
 * @param [in] app Repository name.
 */
export async function measureBaseline(browser, base, app) {
  const sadamaru = app === 'sadamaru';
  const key = sadamaru ? 'sadamaru:editor:/one/' : 'totonou-phase1:/one/:document';
  const fixture = sadamaru ? {version:3, source:'flowchart TD\n' + Array.from({length:79}, (_,i) => ' N'+i+'[Node'+i+'] --> N'+(i+1)+'[Node'+(i+1)+']').join('\n'), positions:Object.fromEntries(Array.from({length:80},(_,i)=>['N'+i,{x:100+220*(i%8),y:100+100*Math.floor(i/8)}])), labels:{}, routes:{}} :
    {schemaVersion:1,title:'Benchmark',titleHeading:true,roots:Array.from({length:200},(_,i)=>({text:'Node'+i,children:[]})),crossLinks:[]};
  const metrics = [];
  const output = 'test-results/phase8';
  await mkdir(output, {recursive:true});
  for (let i = 0; i < 11; i++) {
    const context = await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1,serviceWorkers:'block'});
    try {
      await context.addInitScript(({key, fixture}) => {
        localStorage.setItem(key, JSON.stringify(fixture));
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function(name, value) {
          set.call(this, name, value);
          if (name === key && value.includes('Changed')) window.savedAt = performance.now();
        };
      }, {key, fixture});
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(base, {waitUntil:'domcontentloaded'});
      const node = sadamaru ? page.locator('#canvas [data-node="N0"]') : page.getByRole('button',{name:'Node0',exact:true});
      await node.waitFor();
      const startup = await page.evaluate(() => ({ms:performance.now(), bytes:[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')].reduce((n,r)=>n+r.transferSize,0)}));
      if (sadamaru) {
        await page.waitForFunction(async key => (await navigator.locks.query()).held.some(lock => lock.name === key),key);
      }
      await node.dblclick();
      const input = sadamaru ? page.locator('#inlineText') : page.getByRole('textbox',{name:'項目名'});
      await input.fill('Changed');
      await page.evaluate(()=>{window.editAt=performance.now();});
      if (sadamaru) {
        await input.press('Control+Enter');
      } else {
        await page.getByRole('button',{name:'確定',exact:true}).click();
      }
      const changed = sadamaru ? page.locator('#canvas').getByText('Changed',{exact:true}) : page.getByRole('button',{name:'Changed',exact:true});
      await changed.waitFor();
      const visible = await page.evaluate(()=>performance.now()-window.editAt);
      await page.waitForFunction(()=>window.savedAt!==undefined);
      const saved = await page.evaluate(()=>window.savedAt-window.editAt);
      const surface = sadamaru ? page.locator('#surface') : page.locator('.map-viewport');
      // Measure frame intervals while a real pointer moves along the drawing area.
      const box = await surface.boundingBox();
      const target = sadamaru ? await changed.boundingBox() : {x:box.x+box.width/2,y:box.y+box.height/2,width:0,height:0};
      const x = Math.min(box.x+box.width-60, Math.max(box.x+50,target.x+target.width/2));
      const y = Math.min(box.y+box.height-60, Math.max(box.y+50,target.y+target.height/2));
      await page.mouse.move(x,y);
      await page.mouse.down({button:'left'});
      await page.evaluate(()=>{
        window.frameTimes=[];
        window.recordFrames=true;
        const record=time=>{
          window.frameTimes.push(time);
          if (window.recordFrames) requestAnimationFrame(record);
        };
        requestAnimationFrame(record);
      });
      for(let step=1;step<=20;step++) {
        await page.mouse.move(x+step*2,y+step);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
      }
      const frames = await page.evaluate(()=>{
        window.recordFrames=false;
        return window.frameTimes.slice(1).map((v,i)=>v-window.frameTimes[i]);
      });
      await page.mouse.up({button:'left'});
      const frameMs = frames.reduce((a,b)=>a+b,0)/Math.max(1,frames.length);
      if (i) metrics.push({startup:startup.ms, bytes:startup.bytes, visible, saved, frameMs});
    } finally {
      await context.close();
    }
  }
  const median = values => {const sorted = [...values].sort((a,b)=>a-b);return (sorted[4]+sorted[5])/2;};
  const assetSizes = await Promise.all((await readdir('dist/assets')).filter(f=>/\.(js|css)$/.test(f)).map(async f=>({file:f,bytes:(await stat('dist/assets/'+f)).size})));
  console.log('PHASE8_BASELINE '+JSON.stringify({app,browser:browser.version(),fixture:sadamaru?'80 nodes / 79 edges':'200 nodes',samples:metrics,median:Object.fromEntries(Object.keys(metrics[0]).map(k=>[k,median(metrics.map(m=>m[k]))])),assets:assetSizes}));
  for (const mobile of [false,true]) {
    const viewport = mobile ? {width:390,height:844}:{width:1280,height:800};
    const context = await browser.newContext({viewport,hasTouch:mobile,isMobile:mobile,deviceScaleFactor:1,serviceWorkers:'block'});
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(base);
      const small = sadamaru ? {version:3,source:'stateDiagram-v2\n A --> B : start',positions:{A:{x:100,y:100},B:{x:100,y:220}},labels:{},routes:{}} :
        {schemaVersion:1,title:'計画',titleHeading:true,roots:[{text:'準備',note:'確認事項',children:[{text:'調査',children:[]}]},{text:'実施',children:[]}],crossLinks:[]};
      if (sadamaru) page.once('dialog',d=>d.accept());
      await page.locator(sadamaru?'#file':'input[type=file]').setInputFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(small))});
      const node = sadamaru?page.locator('#canvas [data-node="A"]'):page.getByRole('button',{name:'準備',exact:true});
      await node.waitFor();
      const capture = async name => {
        const filename = output+'/'+viewport.width+'-'+name+'.png';
        const bytes = await page.screenshot({path:filename,animations:'disabled',caret:'hide'});
        const surfaceLocator = page.locator(sadamaru?'#surface':'.map-viewport');
        const surface = await surfaceLocator.count() ? await surfaceLocator.boundingBox() : null;
        console.log('PHASE8_SCREEN '+JSON.stringify({app,viewport,name,surface,hash:createHash('sha256').update(bytes).digest('hex')}));
      };
      await capture('normal');
      await node.click();
      await capture('selected');
      await node.dblclick();
      const field = sadamaru?page.locator('#inlineText'):page.getByRole('textbox',{name:'項目名'});
      await field.waitFor();
      await capture('edit');
      await page.getByRole('button',{name:'取消',exact:true}).click();
      await page.getByRole('button',{name:'Markdownへ',exact:true}).click();
      await capture('alternate');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    } finally {
      await context.close();
    }
  }
}

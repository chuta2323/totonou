/** @file @brief Record a synthetic, reproducible startup, edit and viewport baseline. */
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {resolve,sep,extname} from 'node:path';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readdir, stat} from 'node:fs/promises';

/**
 * @brief Measure cold startup and saved edits, and record screenshots for layout comparisons.
 * @param [in] browser Chromium instance.
 * @param [in] base Deployment URL ending in a slash.
 */
export async function measureBaseline(browser, base) {
  const app = 'totonou';
  const key = 'totonou-phase1:/one/:document';
  const fixture = {schemaVersion:1,title:'Benchmark',titleHeading:true,roots:Array.from({length:200},(_,i)=>({text:'Node'+i,children:[]})),crossLinks:[]};
  const metrics = [];
  const output = 'test-results/phase8';
  await mkdir(output, {recursive:true});
  const variants = {step2:'3cf9e77a8cc70308cf9d3eb37d3ff932c3933b89', current:null};
  const roots = {};
  for(const [version,sha] of Object.entries(variants)){
    if(!sha){ roots[version]=resolve('dist'); continue; }
    const cwd=resolve(output,version);
    await mkdir(cwd,{recursive:true});
    execFileSync('git',['fetch','--no-tags','--depth=1','origin',sha]);
    const archive=execFileSync('git',['archive',sha,'src','public','index.html','vite.config.ts','package.json'],{maxBuffer:16*1024*1024});
    execFileSync('tar',['-xf','-'],{cwd,input:archive});
    execFileSync(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'build'],{cwd,stdio:'inherit'});
    roots[version]=resolve(cwd,'dist');
  }
  let root;
  const server=createServer(async(req,res)=>{
    try{
      const path=new URL(req.url,'http://localhost').pathname;
      const file=resolve(root,path.slice(5)||'index.html');
      if(!path.startsWith('/one/')||!file.startsWith(root+sep))throw Error('invalid path');
      const data=await readFile(file);
      res.writeHead(200,{'Content-Type':{'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png'}[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(data);
    }catch{res.writeHead(404).end();}
  }).listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port+'/one/';
  try{
  const versions=Object.keys(roots);
  for (let i = 0; i < 11; i++) {
    const order=versions.slice(i%versions.length).concat(versions.slice(0,i%versions.length));
    for(const version of order){
    root=roots[version];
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
      await page.goto(url, {waitUntil:'domcontentloaded'});
      const node = page.getByRole('button',{name:'Node0',exact:true});
      await node.waitFor();
      const startup = await page.evaluate(() => ({ms:performance.now(), bytes:[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')].reduce((n,r)=>n+r.transferSize,0)}));
      await node.dblclick();
      const input = page.getByRole('textbox',{name:'項目名'});
      await input.fill('Changed');
      await page.evaluate(()=>{window.editAt=performance.now();});
      await page.getByRole('button',{name:'確定',exact:true}).click();
      const changed = page.getByRole('button',{name:'Changed',exact:true});
      await changed.waitFor();
      const visible = await page.evaluate(()=>performance.now()-window.editAt);
      await page.waitForFunction(()=>window.savedAt!==undefined);
      const saved = await page.evaluate(()=>window.savedAt-window.editAt);
      const surface = page.locator('.map-viewport');
      // Measure frame intervals while a real pointer moves along the drawing area.
      const box = await surface.boundingBox();
      const target = {x:box.x+box.width/2,y:box.y+box.height/2,width:0,height:0};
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
      const sample={startup:startup.ms, bytes:startup.bytes, visible, saved, frameMs};
      if(i){
        console.log('PAIRED '+JSON.stringify({version,i,...sample}));
        if(version==='current')metrics.push(sample);
      }
      if(i===10 && version==='current'){
        const scroll=await surface.evaluate(el=>{el.scrollTop=0; return el.scrollHeight-el.clientHeight;});
        assert.ok(scroll>100);
        const start=await surface.evaluate(el=>{
          const r=el.getBoundingClientRect();
          for(let y=r.bottom-30;y>r.top+120;y-=15)for(let x=r.left+40;x<r.right-40;x+=40){
            const hit=document.elementFromPoint(x,y);
            if(el.contains(hit)&&!hit.closest('button,a,input,textarea,select,[contenteditable]'))return {x,y};
          }
        });
        assert.ok(start);
        await page.mouse.move(start.x,start.y);
        await page.mouse.down();
        await page.mouse.move(start.x,start.y-100,{steps:10});
        await page.mouse.up();
        assert.ok(await surface.evaluate(el=>el.scrollTop>50));
        for(let j=0;j<60;j++){
          const title=j===0?'Changed':'Round'+(j-1);
          await page.getByRole('button',{name:title,exact:true}).dblclick();
          await input.fill('Round'+j);
          await page.getByRole('button',{name:'確定',exact:true}).click();
          await page.getByRole('button',{name:'Round'+j,exact:true}).waitFor();
        }
        const last=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
        assert.equal(last.roots.length,200);
        assert.equal(last.roots[0].text,'Round59');
        console.log('STRESS PASS 60 edits and viewport pan');
      }
    } finally {
      await context.close();
    }
    }
  }
  }finally{server.close();}
  const median = values => {const sorted = [...values].sort((a,b)=>a-b);return (sorted[4]+sorted[5])/2;};
  const assetSizes = await Promise.all((await readdir('dist/assets')).filter(f=>/\.(js|css)$/.test(f)).map(async f=>({file:f,bytes:(await stat('dist/assets/'+f)).size})));
  console.log('PHASE8_BASELINE '+JSON.stringify({app,browser:browser.version(),fixture:'200 nodes',samples:metrics,median:Object.fromEntries(Object.keys(metrics[0]).map(k=>[k,median(metrics.map(m=>m[k]))])),assets:assetSizes}));
  for (const mobile of [false,true]) {
    const viewport = mobile ? {width:390,height:844}:{width:1280,height:800};
    const context = await browser.newContext({viewport,hasTouch:mobile,isMobile:mobile,deviceScaleFactor:1,serviceWorkers:'block'});
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(base);
      const small = {schemaVersion:1,title:'計画',titleHeading:true,roots:[{text:'準備',note:'確認事項',children:[{text:'調査',children:[]}]},{text:'実施',children:[]}],crossLinks:[]};
      await page.locator('input[type=file]').setInputFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(small))});
      const node = page.getByRole('button',{name:'準備',exact:true});
      await node.waitFor();
      const capture = async name => {
        const filename = output+'/'+viewport.width+'-'+name+'.png';
        const bytes = await page.screenshot({path:filename,animations:'disabled',caret:'hide'});
        const surfaceLocator = page.locator('.map-viewport');
        const surface = await surfaceLocator.count() ? await surfaceLocator.boundingBox() : null;
        console.log('PHASE8_SCREEN '+JSON.stringify({app,viewport,name,surface,hash:createHash('sha256').update(bytes).digest('hex')}));
      };
      await capture('normal');
      await node.click();
      await capture('selected');
      await node.dblclick();
      const field = page.getByRole('textbox',{name:'項目名'});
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

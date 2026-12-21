/** @file @brief Relative static output and scoped application-shell cache generation. */
import {defineConfig} from 'vite';
import {readdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
export default defineConfig({
  base:'./',
  define: {'import.meta.env.PACKAGE_VERSION': JSON.stringify(process.env.npm_package_version)},
  plugins:[{name:'offline-shell',async closeBundle(){
    const root=resolve('dist');
    const paths=(await readdir(root,{recursive:true,withFileTypes:true})).filter(entry=>entry.isFile()&&!['sw.js', 'web.config', '.nojekyll'].includes(entry.name)).map(entry=>resolve(entry.parentPath,entry.name)).sort();
    const hash=createHash('sha256');
    for(const path of paths){hash.update(path.slice(root.length));hash.update(await readFile(path));}
    const version=hash.digest('hex').slice(0,16);
    const assets=paths.map(path=>'./'+path.slice(root.length+1).replaceAll('\\','/'));
    const script=`const PREFIX='totonou:'+self.registration.scope+':';
const CACHE=PREFIX+${JSON.stringify(version)};
const ASSETS=${JSON.stringify(assets)};
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS.map(path=>new Request(path,{cache:'reload'}))))));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key))))));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(!url.href.startsWith(self.registration.scope))return;
  const shell=new URL('./index.html',self.registration.scope);
  if(event.request.mode==='navigate'&&(url.pathname===new URL(self.registration.scope).pathname||url.pathname===shell.pathname)){
    event.respondWith(caches.open(CACHE).then(cache=>cache.match(shell.href)).then(hit=>hit||fetch(event.request)));return;
  }
  if(ASSETS.some(path=>new URL(path,self.registration.scope).href===url.href)){
    event.respondWith(caches.open(CACHE).then(cache=>cache.match(event.request)).then(hit=>hit||fetch(event.request)));
  }
});`;
    await writeFile(resolve(root,'sw.js'),script);
  }}]
});

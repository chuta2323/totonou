const PREFIX='totonou:'+self.registration.scope+':';
const CACHE=PREFIX+"414a00c25e23a994";
const ASSETS=["./assets/index-BzqJDzQv.js","./assets/index-C7CBxolY.css","./icons/icon-192.png","./icons/icon-512.png","./index.html","./manifest.webmanifest"];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS.map(path=>new Request(path,{cache:'reload'}))))));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key))))));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(!url.href.startsWith(self.registration.scope))return;
  const shell=new URL('./index.html',self.registration.scope);
  if(event.request.mode==='navigate'&&(url.href===self.registration.scope||url.href===shell.href)){
    event.respondWith(caches.open(CACHE).then(cache=>cache.match(shell.href)).then(hit=>hit||fetch(event.request)));return;
  }
  if(ASSETS.some(path=>new URL(path,self.registration.scope).href===url.href)){
    event.respondWith(caches.open(CACHE).then(cache=>cache.match(event.request)).then(hit=>hit||fetch(event.request)));
  }
});
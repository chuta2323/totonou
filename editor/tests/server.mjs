/** @file @brief Test-only static server under two distinct subpaths. */
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
const root=resolve('dist');
const repo=resolve('tests/legacy');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
let upgraded=false;
http.createServer(async(req,res)=>{
  try {
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/__update'&&req.method==='POST'){upgraded=true;res.writeHead(204).end();return;}
    const match=path.match(/^\/(one|two|legacy)\/(.*)$/);
    if(!match || match[2] === 'web.config'){res.writeHead(404).end();return;}
    const base=match[1]==='legacy'?repo:root;
    const file=resolve(base, match[2]||'index.html');
    if(!file.startsWith(base+sep)){res.writeHead(404).end();return;}
    let bytes=await readFile(file);
    if(upgraded&&match[1]==='one'){
      if(match[2]==='sw.js')bytes=Buffer.from(bytes.toString().replace(/const CACHE=PREFIX\+"[^"]+";/,'const CACHE=PREFIX+"test-update";'));
      if(match[2]==='index.html'||!match[2])bytes=Buffer.from(bytes.toString().replace('</title>',' update</title>'));
    }
    res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(bytes);
  }catch{if(!res.headersSent)res.writeHead(404);res.end();}
}).listen(4173,'127.0.0.1');

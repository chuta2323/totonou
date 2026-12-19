/** @file @brief Test-only static server under two distinct subpaths. */
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
const root=resolve('dist');
const repo=resolve('..');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
http.createServer(async(req,res)=>{
  try {
    const path=new URL(req.url,'http://localhost').pathname;
    const match=path.match(/^\/(one|two|legacy)\/(.*)$/);
    if(!match){res.writeHead(404).end();return;}
    const base=match[1]==='legacy'?repo:root;
    const file=resolve(base, match[2]||'index.html');
    if(!file.startsWith(base+sep)){res.writeHead(404).end();return;}
    const bytes=await readFile(file);
    res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'}).end(bytes);
  }catch{if(!res.headersSent)res.writeHead(404);res.end();}
}).listen(4173,'127.0.0.1');
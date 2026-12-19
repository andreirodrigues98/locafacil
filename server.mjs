import http from 'node:http';
import { readFile, stat, realpath } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=await realpath(fileURLToPath(new URL('./public/',import.meta.url)));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.pdf':'application/pdf','.json':'application/json; charset=utf-8','.wasm':'application/wasm','.ttf':'font/ttf'};
const csp="default-src 'self'; script-src 'self' https://www.gstatic.com https://apis.google.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://*.googleapis.com https://*.firebaseapp.com https://www.gstatic.com https://viacep.com.br; worker-src 'self'; frame-src https://*.firebaseapp.com https://accounts.google.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Content-Security-Policy':csp};
const inside=path=>path===root||path.startsWith(root+sep);
const port=Number(process.env.PORT||4173),host=process.env.HOST||'0.0.0.0';
http.createServer(async(req,res)=>{
 const end=(code,message,extra={})=>res.writeHead(code,{...headers,'Content-Type':'text/plain; charset=utf-8',...extra}).end(req.method==='HEAD'?undefined:message);
 if(!['GET','HEAD'].includes(req.method)){end(405,'Método não permitido.',{Allow:'GET, HEAD'});return}
 try{
  const url=new URL(req.url,'http://localhost');
  const path=resolve(root,'.'+decodeURIComponent(url.pathname));
  if(!inside(path)){end(403,'Acesso não permitido.');return}
  const file=await realpath((await stat(path)).isDirectory()?resolve(path,'index.html'):path);
  if(!inside(file)){end(403,'Acesso não permitido.');return}
  const info=await stat(file);
  if(!info.isFile()){end(404,'Arquivo não encontrado.');return}
  const content=req.method==='HEAD'?undefined:await readFile(file);
  res.writeHead(200,{...headers,'Content-Type':types[extname(file).toLowerCase()]||'application/octet-stream','Content-Length':content?.byteLength??info.size}).end(content);
 }catch{end(404,'Arquivo não encontrado.')}
}).listen(port,host,()=>console.log('LocaFácil: http://localhost:'+port));

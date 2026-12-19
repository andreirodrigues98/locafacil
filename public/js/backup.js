// Minimal uncompressed ZIP writer. Keeps original receipt bytes unchanged.
const encoder=new TextEncoder(),limit=256*1024*1024;
export const BACKUP_MAX_BYTES=limit;
const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0});
export function crc32(bytes){let c=0xffffffff;for(const byte of bytes)c=table[(c^byte)&255]^(c>>>8);return (c^0xffffffff)>>>0}
const bytes=v=>typeof v==="string"?encoder.encode(v):v instanceof Uint8Array?v:new Uint8Array(v);
export class BackupZip{
 constructor(){this.parts=[];this.directory=[];this.offset=0;this.names=new Set();}
 add(name,data){
  if(typeof name!=="string"||!name||name.startsWith("/")||name.includes("\\")||name.split("/").some(n=>!n||n===".."||n==="." )||this.names.has(name))throw new Error("Nome de arquivo de backup inválido.");
  const value=bytes(data),n=encoder.encode(name),size=value.byteLength;
  if(n.length>65535||this.offset+size+30+n.length>limit||this.directory.length>=65534)throw new Error("O backup ultrapassa o limite desta exportação. Gere uma cópia somente dos dados.");
  const crc=crc32(value),header=new Uint8Array(30+n.length),v=new DataView(header.buffer),central=new Uint8Array(46+n.length),c=new DataView(central.buffer);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,33,true);v.setUint32(14,crc,true);v.setUint32(18,size,true);v.setUint32(22,size,true);v.setUint16(26,n.length,true);header.set(n,30);
  c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x800,true);c.setUint16(14,33,true);c.setUint32(16,crc,true);c.setUint32(20,size,true);c.setUint32(24,size,true);c.setUint16(28,n.length,true);c.setUint32(42,this.offset,true);central.set(n,46);
  this.parts.push(header,value);this.directory.push(central);this.offset+=header.length+size;this.names.add(name);
 }
 finish(){
  const size=this.directory.reduce((sum,b)=>sum+b.length,0),end=new Uint8Array(22),v=new DataView(end.buffer);
  if(this.offset+size+22>limit)throw new Error("O backup ultrapassa o limite desta exportação. Gere uma cópia somente dos dados.");
  v.setUint32(0,0x06054b50,true);v.setUint16(8,this.directory.length,true);v.setUint16(10,this.directory.length,true);v.setUint32(12,size,true);v.setUint32(16,this.offset,true);
  return new Blob([...this.parts,...this.directory,end],{type:"application/zip"});
 }
}
const ext={"application/pdf":"pdf","image/jpeg":"jpg","image/png":"png"};
export async function assembleBackup(source,{includeFiles=true,openFile,check=()=>{},progress=()=>{}}={}){
 const manifest={...source,format:"locafacil-backup",formatVersion:1,originalFilesIncluded:includeFiles,files:[],warnings:[]};
 const files=source.collections.arquivos||[],ready=files.filter(f=>f.state==="ready");
 const unavailable=files.length-ready.length;
 if(unavailable)manifest.warnings.push(unavailable+" arquivo(s) ainda não concluído(s), sem original disponível.");
 const readyIds=new Set(ready.map(f=>f.id));
 // Record mismatched links explicitly rather than silently claiming they were included.
 for(const [chargeId,payments] of Object.entries(source.payments||{}))for(const p of payments)if(p.kind==="pagamento"){
  for(const id of new Set([p.attachmentId,...(Array.isArray(p.extraReceiptIds)?p.extraReceiptIds:[])].filter(Boolean)))if(!readyIds.has(id))manifest.warnings.push("Comprovante indisponível: "+id+" (despesa "+chargeId+").");
 }
 if(!includeFiles){for(const f of files)manifest.files.push({id:f.id,path:null,state:f.state});check();return {blob:new Blob([JSON.stringify(manifest,null,2)],{type:"application/json"}),warnings:manifest.warnings,fileCount:0}}
 const estimate=ready.reduce((sum,f)=>sum+(Number(f.size)||0),0);
 if(estimate>limit-1024*1024)throw new Error("Os anexos ultrapassam o limite de 256 MB deste backup. Você pode exportar somente os dados.");
 const zip=new BackupZip();let count=0;
 for(const f of files){
  check();
  if(f.state!=="ready"){manifest.files.push({id:f.id,path:null,state:f.state});continue}
  const original=await openFile(f);check();
  const content=new Uint8Array(await original.blob.arrayBuffer());check();
  if(content.length!==f.size||original.contentType!==f.contentType||!ext[f.contentType])throw new Error("Não foi possível conferir um dos arquivos. Nenhuma cópia incompleta foi baixada.");
  const name="arquivos/"+String(++count).padStart(6,"0")+"."+ext[f.contentType];
  zip.add(name,content);manifest.files.push({id:f.id,path:name,state:"ready",originalName:f.name});progress(count,ready.length);
 }
 check();zip.add("dados.json",JSON.stringify(manifest,null,2));
 return {blob:zip.finish(),warnings:manifest.warnings,fileCount:count};
}

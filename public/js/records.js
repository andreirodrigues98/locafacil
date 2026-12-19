import { FIREBASE_VERSION, APP_VERSION } from "./config.js";
import { validDate, today, clean } from "./model.js";
import * as late from "./late.js";
import {receiptIds,MAX_RECEIPTS} from "./documents.js";

let api,db,initPromise;
async function init(){
 if(!initPromise){
  const base=`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
  initPromise=Promise.all([import(`${base}/firebase-app.js`),import(`${base}/firebase-firestore.js`)]).then(([a,b])=>{api=b;db=b.getFirestore(a.getApp());}).catch(e=>{initPromise=null;throw e});
 }
 await initPromise;
}
const names=["imoveis","inquilinos","locacoes","contratos"];
const sub=(uid,name)=>api.collection(db,"locadores",uid,name);
const ref=(uid,name,id)=>api.doc(sub(uid,name),id);
const stamp=()=>api.serverTimestamp();
const read=s=>({...s.data(),id:s.id});
const assert=(condition,message)=>{if(!condition)throw new Error(message)};
export async function verifyAccess(uid){
 await init();
 const account=await api.getDocFromServer(api.doc(db,"locadores",uid));
 if(!account.exists()||account.data().ativo!==true){
  const error=new Error("Sua conta ainda não está liberada. Fale com o responsável.");error.code="locafacil/access-denied";throw error;
 }
}
export async function loadRecords(uid){
 await verifyAccess(uid);
 const snapshots=await Promise.all(names.map(name=>api.getDocsFromServer(sub(uid,name))));
 return Object.fromEntries(names.map((name,i)=>[name,snapshots[i].docs.map(read)]));
}
export async function saveProperty(uid,id,data){
 await init();
 if(!id){
  const r=api.doc(sub(uid,"imoveis"));
  const record={...data,activeLeaseId:null,createdAt:stamp(),updatedAt:stamp()};
  await api.setDoc(r,record);
  return {imoveis:{id:r.id,...data,activeLeaseId:null}};
 }
 const r=ref(uid,"imoveis",id);
 return api.runTransaction(db,async tx=>{
  const s=await tx.get(r);assert(s.exists(),"Imóvel não encontrado.");
  const old=s.data();
  assert(!old.activeLeaseId||data.status==="disponivel","Encerre a locação antes de marcar o imóvel em manutenção.");
  tx.update(r,{...data,updatedAt:stamp()});
  return {imoveis:{...read(s),...data}};
 });
}
export async function saveTenant(uid,id,data){
 await init();
 const r=id?ref(uid,"inquilinos",id):api.doc(sub(uid,"inquilinos"));
 if(id) await api.updateDoc(r,{...data,updatedAt:stamp()});
 else await api.setDoc(r,{...data,createdAt:stamp(),updatedAt:stamp()});
 return {inquilinos:{id:r.id,...data}};
}
export async function createLease(uid,propertyId,tenantId,data){
 await init();
 assert(propertyId&&tenantId,"Selecione um imóvel e um inquilino.");
 const p=ref(uid,"imoveis",propertyId),t=ref(uid,"inquilinos",tenantId),l=api.doc(sub(uid,"locacoes"));
 return api.runTransaction(db,async tx=>{
  const [ps,ts]=await Promise.all([tx.get(p),tx.get(t)]);
  assert(ps.exists()&&ts.exists(),"Imóvel ou inquilino não encontrado.");
  const prop=ps.data(),tenant=ts.data();
  assert(!prop.activeLeaseId&&prop.status==="disponivel","Este imóvel não está mais disponível. Atualize os registros.");
  const lease={...data,propertyId,tenantId,propertyName:prop.name,tenantName:tenant.name,status:"ativa",endDate:null,endReason:""};
  tx.set(l,{...lease,createdAt:stamp(),updatedAt:stamp()});
  tx.update(p,{activeLeaseId:l.id,updatedAt:stamp()});
  return {locacoes:{id:l.id,...lease},imoveis:{...read(ps),activeLeaseId:l.id}};
 });
}
export async function editLease(uid,id,data){
 await init();
 const l=ref(uid,"locacoes",id);
 return api.runTransaction(db,async tx=>{
  const [s,c]=await Promise.all([tx.get(l),tx.get(ref(uid,"contratos",id))]);assert(s.exists()&&s.data().status==="ativa","Esta locação já foi encerrada.");
  assert(!c.exists(),"Altere os dados contratuais na área do contrato.");
  tx.update(l,{...data,updatedAt:stamp()});
  return {locacoes:{...read(s),...data}};
 });
}
export async function endLease(uid,id,endDate,endReason){
 await init();
 assert(validDate(endDate)&&endDate<=today(),"Informe uma data de saída válida, até hoje.");
 const l=ref(uid,"locacoes",id);
 return api.runTransaction(db,async tx=>{
  const s=await tx.get(l);assert(s.exists()&&s.data().status==="ativa","Esta locação já foi encerrada.");
  const lease=s.data();assert(endDate>=lease.startDate,"A data de saída não pode ser anterior à entrada.");
  const p=ref(uid,"imoveis",lease.propertyId),ps=await tx.get(p);
  assert(ps.exists()&&ps.data().activeLeaseId===id,"Não foi possível localizar o vínculo. Atualize os registros.");
  const changes={status:"encerrada",endDate,endReason};
  tx.update(l,{...changes,updatedAt:stamp()});
  tx.update(p,{activeLeaseId:null,updatedAt:stamp()});
  return {locacoes:{...read(s),...changes},imoveis:{...read(ps),activeLeaseId:null}};
 });
}
export function dataError(e){
 if(e?.code==="locafacil/access-denied")return "Sua conta ainda não está liberada. Fale com o responsável.";
 if(e?.code==="permission-denied")return "Não foi possível acessar seus registros. Fale com o responsável pelo sistema.";
 if(["unavailable","deadline-exceeded","failed-precondition"].includes(e?.code))return "Não foi possível carregar os registros. Confira sua conexão e tente novamente.";
 if(e?.code)return "Não foi possível concluir a operação. Atualize os registros e tente novamente.";
 return e?.message||"Não foi possível concluir a operação.";
}

export async function saveContract(uid,leaseId,expectedVersion,values){
 await init();
 const l=ref(uid,"locacoes",leaseId), c=ref(uid,"contratos",leaseId), h=api.doc(api.collection(c,"historico"));
 return api.runTransaction(db,async tx=>{
  const [ls,cs]=await Promise.all([tx.get(l),tx.get(c)]);
  assert(ls.exists()&&ls.data().status==="ativa","A locação não está mais ativa.");
  const lease=ls.data(),previous=cs.exists()?cs.data():null;
  assert((previous?.version||0)===expectedVersion,"O contrato foi atualizado em outro dispositivo. Atualize os registros.");
  const {id,createdAt,updatedAt,eventId,version,...rest}=values;
  const next={...rest,leaseId,initialRentCents:previous?.initialRentCents??lease.rentCents,
   version:(previous?.version||0)+1,eventId:h.id,createdAt:previous?.createdAt??stamp(),updatedAt:stamp()};
  if(!previous){assert(next.eventType==="cadastro"&&next.rentCents===lease.rentCents,"Confira o valor inicial do aluguel.")}
  else assert(next.eventType!=="cadastro","Selecione a alteração do contrato.");
  tx.set(c,next);
  tx.set(h,next);
  // Preserve existing lease records when their financial terms did not change.
  if(lease.rentCents!==next.rentCents||lease.dueDay!==next.dueDay)tx.update(l,{rentCents:next.rentCents,dueDay:next.dueDay,updatedAt:stamp()});
  return {contratos:{id:leaseId,...next},locacoes:{...read(ls),rentCents:next.rentCents,dueDay:next.dueDay}};
 });
}
export async function loadContractHistory(uid,leaseId){
 await init();
 const history=await api.getDocsFromServer(api.collection(ref(uid,"contratos",leaseId),"historico"));
 return history.docs.map(read).sort((a,b)=>b.version-a.version);
}

export async function createFullLease(uid,draft,values){
 await init();
 const p=ref(uid,"imoveis",draft.propertyId),t=draft.tenant?api.doc(sub(uid,"inquilinos")):ref(uid,"inquilinos",draft.tenantId);
 const l=api.doc(sub(uid,"locacoes")),c=ref(uid,"contratos",l.id),h=api.doc(api.collection(c,"historico"));
 return api.runTransaction(db,async tx=>{
  const ps=await tx.get(p),ts=draft.tenant?null:await tx.get(t);
  assert(ps.exists()&&(draft.tenant||ts.exists()),"Imóvel ou inquilino não encontrado.");
  const prop=ps.data(),tenant=draft.tenant||ts.data();
  assert(!prop.activeLeaseId&&prop.status==="disponivel","Este imóvel não está mais disponível. Selecione outro imóvel.");
  const {startDate,rentCents,notes}=draft.lease;
  const lease={startDate,rentCents,dueDay:values.dueDay,notes,propertyId:p.id,tenantId:t.id,propertyName:prop.name,tenantName:tenant.name,status:"ativa",endDate:null,endReason:""};
  assert(values.eventType==="cadastro"&&values.rentCents===rentCents,"Confira o valor inicial do aluguel.");
  const {id,createdAt,updatedAt,eventId,version,...rest}=values;
  const contract={...rest,leaseId:l.id,initialRentCents:rentCents,version:1,eventId:h.id,createdAt:stamp(),updatedAt:stamp()};
  if(draft.tenant)tx.set(t,{...tenant,createdAt:stamp(),updatedAt:stamp()});
  tx.set(l,{...lease,createdAt:stamp(),updatedAt:stamp()});
  tx.update(p,{activeLeaseId:l.id,updatedAt:stamp()});
  tx.set(c,contract);tx.set(h,contract);
  return {locacoes:{id:l.id,...lease},imoveis:{...read(ps),activeLeaseId:l.id},contratos:{id:l.id,...contract},...(draft.tenant?{inquilinos:{id:t.id,...tenant}}:{})};
 });
}

export async function loadCharges(uid,month){
 assert(typeof month==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&month.slice(0,4)>="1900","Selecione um mês válido.");
 await init();
 const q=api.query(sub(uid,"cobrancas"),api.where("competencia","==",month));
 return (await api.getDocsFromServer(q)).docs.map(read);
}
export async function ensureCharges(uid,rows){
 await init();
 const confirmed=[];
 // Create only missing deterministic records; never overwrite an existing month.
 for(let i=0;i<rows.length;i+=3){
  const group=rows.slice(i,i+3),refs=group.map(r=>ref(uid,"cobrancas",r.id));
  const saved=await api.runTransaction(db,async tx=>{
   const docs=await Promise.all(refs.map(r=>tx.get(r)));
   const result=[];
   for(let j=0;j<group.length;j++)if(!docs[j].exists()){
    const {id,...data}=group[j];tx.set(refs[j],{...data,createdAt:stamp(),updatedAt:stamp()});result.push(group[j]);
   }else result.push(read(docs[j]));
   return result;
  });confirmed.push(...saved);
 }
 return confirmed;
}
export async function saveCharge(uid,id,leaseId,month,values){
 await init();
 const r=id?ref(uid,"cobrancas",id):api.doc(sub(uid,"cobrancas")),audit=api.doc(api.collection(r,"alteracoes"));
 return api.runTransaction(db,async tx=>{
  if(!id){
   const row={...values,leaseId,competencia:month,key:"manual",source:"manual",fixed:false,snapshotEventId:null,paidCents:0,lastPaymentId:null,lastEditId:null};
   tx.set(r,{...row,createdAt:stamp(),updatedAt:stamp()});return {id:r.id,...row};
  }
  const s=await tx.get(r);assert(s.exists(),"Cobrança não encontrada.");const old=s.data();
  const data={...values};
  if(old.source==="contrato"){
   data.label=old.label;
   if(old.fixed){data.flow=old.flow;assert(data.baseCents!==null,"Informe o valor da despesa.");}

  }
  const total=data.baseCents===null?null:data.baseCents+data.extraCents-data.discountCents;
  assert(total===null?!old.paidCents:total>=old.paidCents,"O total não pode ser menor que os pagamentos registrados.");
  assert(!old.paidCents||data.flow===old.flow,"Não é possível mudar a responsabilidade após um pagamento.");
  const change={...data,lastEditId:audit.id,updatedAt:stamp()};
  tx.update(r,change);tx.set(audit,{before:old,after:{...old,...change},createdAt:stamp()});return {...read(s),...data,lastEditId:audit.id};
 });
}
export async function loadPayments(uid,id){
 await init();
 return (await api.getDocsFromServer(api.collection(ref(uid,"cobrancas",id),"pagamentos"))).docs.map(read).sort((a,b)=>b.date.localeCompare(a.date)||(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));
}
export async function loadLateSettings(uid){
 await init();const s=await api.getDocFromServer(ref(uid,"configuracoes","encargos"));
 return s.exists()?s.data().policy:{...late.ZERO_POLICY};
}
export async function saveLateSettings(uid,policy){
 await init();assert(late.validPolicy(policy),"Confira os encargos.");
 await api.setDoc(ref(uid,"configuracoes","encargos"),{policy,updatedAt:stamp()});return policy;
}
export async function registerPayments(uid,items,date,method,note,attachmentId=null,extraReceiptIds=[]){
 await init();
 assert(validDate(date)&&date<=today(),"Informe uma data de pagamento válida, até hoje.");
 assert(items.length>0&&items.length<=3&&new Set(items.map(x=>x.id)).size===items.length,"Selecione até três cobranças por vez.");
 assert(Array.isArray(extraReceiptIds)&&extraReceiptIds.length<MAX_RECEIPTS&&(!extraReceiptIds.length||attachmentId&&items.length===1)&&new Set([attachmentId,...extraReceiptIds]).size===extraReceiptIds.length+1,"Anexe até quatro comprovantes para uma despesa ou um para o grupo.");
 const refs=items.map(x=>ref(uid,"cobrancas",x.id)),payments=refs.map(r=>api.doc(api.collection(r,"pagamentos")));
 return api.runTransaction(db,async tx=>{
  const snaps=await Promise.all(refs.map(r=>tx.get(r))),cfg=await tx.get(ref(uid,"configuracoes","encargos")),patch=[],paymentsSaved=[];
  const defaultPolicy=cfg.exists()?cfg.data().policy:late.ZERO_POLICY,context=[];
  const files=await Promise.all([attachmentId,...extraReceiptIds].filter(Boolean).map(id=>tx.get(ref(uid,"arquivos",id))));
  for(const file of files)assert(file.exists()&&file.data().state==="ready"&&file.data().kind==="comprovante","Comprovante indisponível.");
  // Read all references before any write.
  for(const s of snaps){
   assert(s.exists(),"Cobrança não encontrada.");const old=s.data(),ls=await tx.get(ref(uid,"locacoes",old.leaseId));
   assert(ls.exists(),"Locação não encontrada.");let contract=null;
   if(old.key==="aluguel"&&old.flow==="receber"&&!old.lateState){
    const cs=await tx.get(api.doc(api.collection(ref(uid,"contratos",old.leaseId),"historico"),old.snapshotEventId));
    assert(cs.exists(),"Histórico do contrato não localizado. Atualize os registros.");contract=cs.data();
   }
   if(!old.lateState&&old.lastPaymentId){
    const prior=await tx.get(api.doc(api.collection(ref(uid,"cobrancas",s.id),"pagamentos"),old.lastPaymentId));
    if(prior.exists()&&prior.data().kind==="pagamento")assert(date>=prior.data().date,"A data não pode ser anterior ao último pagamento.");
   }
   for(const file of files)assert(file.data().tenantId===ls.data().tenantId,"Anexe comprovantes de um inquilino por vez.");
   context.push({lease:ls.data(),contract});
  }
  for(let i=0;i<items.length;i++){
   const s=snaps[i],old=s.data(),item=items[i],{lease,contract}=context[i];
   const policy=late.policyFor(old,contract,defaultPolicy);
   const plan=late.paymentPlan(old,policy,date,item.amount,item.mode??"integral",item.negotiated??0,payments[i].id);
   if(item.expectedBalance!==undefined)assert(item.expectedBalance===late.principal(old)&&item.expectedFee===plan.calculatedFeeCents,"O saldo ou os encargos mudaram. Atualize e confira os valores.");
   const {remainingCents,...math}=plan;
   const pay={kind:"pagamento",...math,date,method,note,attachmentId,...(extraReceiptIds.length?{extraReceiptIds}:{}),originalId:null,reversedBy:null,createdAt:stamp()};
   const change={paidCents:old.paidCents+math.principalCents,lateState:math.lateAfter,lastPaymentId:payments[i].id};
   tx.set(payments[i],pay);tx.update(refs[i],{...change,updatedAt:stamp()});patch.push({...read(s),...change});
   paymentsSaved.push({id:payments[i].id,chargeId:s.id,...pay});
  }
  return {patch,payments:paymentsSaved};
 });
}
export async function reversePayment(uid,id,paymentId,note,expectedPaid,expectedLast){
 await init();const r=ref(uid,"cobrancas",id),original=api.doc(api.collection(r,"pagamentos"),paymentId),rev=api.doc(api.collection(r,"pagamentos"));
 return api.runTransaction(db,async tx=>{
  const [s,p]=await Promise.all([tx.get(r),tx.get(original)]);
  assert(s.exists()&&p.exists()&&p.data().kind==="pagamento"&&!p.data().reversedBy,"Este pagamento já foi estornado ou não existe.");
  const old=s.data(),orig=p.data(),before=old.lateState||null;
  if(expectedPaid!==undefined)assert(old.paidCents===expectedPaid&&old.lastPaymentId===expectedLast,"O pagamento mudou. Atualize os registros.");
  assert(!before||before.lastActivePaymentId===paymentId,"O pagamento mais recente precisa ser corrigido primeiro.");
  const principalCents=orig.principalCents??orig.amountCents;
  assert(old.paidCents>=principalCents,"Não foi possível estornar este pagamento.");
  const pay={kind:"estorno",amountCents:orig.amountCents,principalCents,feeCents:orig.feeCents||0,calculatedFeeCents:orig.calculatedFeeCents||0,waivedFeeCents:orig.waivedFeeCents||0,lateDays:orig.lateDays||0,chargedDays:orig.chargedDays||0,lateMode:orig.lateMode||"integral",lateBefore:before,lateAfter:orig.lateBefore||null,attachmentId:null,date:today(),method:orig.method,note,originalId:paymentId,reversedBy:null,createdAt:stamp()};
  const change={paidCents:old.paidCents-principalCents,lateState:pay.lateAfter,lastPaymentId:rev.id};
  tx.set(rev,pay);tx.update(original,{reversedBy:rev.id});tx.update(r,{...change,updatedAt:stamp()});return {...read(s),...change};
 });
}

// A replacement records the original payment and the new one in a single transaction.
export async function correctPayment(uid,id,paymentId,values){
 await init();
 const r=ref(uid,"cobrancas",id),original=api.doc(api.collection(r,"pagamentos"),paymentId),replacement=api.doc(api.collection(r,"pagamentos"));
 return api.runTransaction(db,async tx=>{
  const [s,p]=await Promise.all([tx.get(r),tx.get(original)]);
  assert(s.exists()&&p.exists(),"Pagamento não encontrado.");
  const old=s.data(),orig=p.data();
  assert(orig.kind==="pagamento"&&!orig.reversedBy&&(old.lateState?.lastActivePaymentId===paymentId),"O pagamento mudou. Atualize e tente novamente.");
  const prior={...old,paidCents:old.paidCents-orig.principalCents,lateState:orig.lateBefore||null};
  const policy=orig.lateAfter.policy;
  const plan=late.paymentPlan(prior,policy,values.date,values.amount,values.mode,values.negotiated,replacement.id);
  assert(values.expectedBalance===late.principal(prior)&&values.expectedFee===plan.calculatedFeeCents,"O saldo mudou. Confira o pagamento novamente.");
  const keep=values.attachmentId===undefined;
  const fileId=keep?orig.attachmentId||null:values.attachmentId;
  const extraReceiptIds=keep?(orig.extraReceiptIds||[]):(values.extraReceiptIds||[]);
  assert(extraReceiptIds.length<MAX_RECEIPTS&&(!extraReceiptIds.length||fileId)&&new Set([fileId,...extraReceiptIds]).size===extraReceiptIds.length+1,"Confira os comprovantes.");
  if(fileId){
   const [l,...files]=await Promise.all([tx.get(ref(uid,"locacoes",old.leaseId)),...[fileId,...extraReceiptIds].map(fid=>tx.get(ref(uid,"arquivos",fid)))]);
   assert(l.exists()&&files.every(f=>f.exists()&&f.data().state==="ready"&&f.data().kind==="comprovante"&&f.data().tenantId===l.data().tenantId),"Comprovante indisponível.");
  }
  const {remainingCents,...math}=plan;
  const pay={kind:"pagamento",...math,date:values.date,method:values.method,note:values.note,attachmentId:fileId,...(extraReceiptIds.length?{extraReceiptIds}:{}),originalId:paymentId,reversedBy:null,createdAt:stamp()};
  const change={paidCents:prior.paidCents+math.principalCents,lateState:math.lateAfter,lastPaymentId:replacement.id};
  tx.set(replacement,pay);tx.update(original,{reversedBy:replacement.id});tx.update(r,{...change,updatedAt:stamp()});
  return {...read(s),...change};
 });
}
// Clear all active payments using the existing immutable audit records.
// Each update is atomic; notify the caller immediately if one succeeds.
export async function markUnpaid(uid,row,payments,onChange){
 const active=new Map(payments.filter(p=>p.kind==="pagamento"&&!p.reversedBy).map(p=>[p.id,p]));
 let current=row;
 while(current.paidCents>0){
  const id=current.lateState?.lastActivePaymentId||[...active.keys()][0];
  assert(id&&active.has(id),"Não foi possível localizar o pagamento. Atualize os dados.");
  current=await reversePayment(uid,row.id,id,"Situação corrigida pelo locador.",current.paidCents,current.lastPaymentId);
  active.delete(id);onChange(current);
 }
 return current;
}
export async function loadChargeEdits(uid,id){
 await init();
 return (await api.getDocsFromServer(api.collection(ref(uid,"cobrancas",id),"alteracoes"))).docs.map(read).sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));
}
export async function loadYearCharges(uid,year){
 assert(typeof year==="string"&&/^\d{4}$/.test(year)&&year>="1900","Selecione um ano válido.");
 await init();
 const q=api.query(sub(uid,"cobrancas"),api.where("competencia",">=",year+"-01"),api.where("competencia","<=",year+"-12"));
 return (await api.getDocsFromServer(q)).docs.map(read);
}


const CHUNK=512*1024, MAX_FILE=8*CHUNK;
const kinds=["comprovante","conta","contrato","documento"];
function detectFile(bytes){
 if(bytes.length>=5&&String.fromCharCode(...bytes.slice(0,5))==="%PDF-")return "application/pdf";
 if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))return "image/png";
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return "image/jpeg";
 return "";
}
export async function uploadFile(uid,file,context,onProgress=()=>{}){
 await init();
 assert(file&&file.size>0&&file.size<=MAX_FILE,"Selecione um arquivo PDF, PNG ou JPG de até 4 MB.");
 assert(kinds.includes(context.kind)&&context.tenantId,"Selecione o registro do documento.");
 const bytes=new Uint8Array(await file.arrayBuffer()),contentType=detectFile(bytes);
 assert(contentType,"Arquivo inválido. Utilize PDF, PNG ou JPG.");
 const name=clean(file.name,160)||"Anexo",chunkCount=Math.ceil(bytes.length/CHUNK),r=api.doc(sub(uid,"arquivos"));
 const record={name,contentType,size:bytes.length,chunkCount,kind:context.kind,tenantId:context.tenantId,leaseId:context.leaseId||null,chargeId:context.chargeId||null,state:"uploading"};
 const written=[];
 try{
  await api.setDoc(r,{...record,createdAt:stamp(),updatedAt:stamp()});
  for(let i=0;i<chunkCount;i++){
   const cr=api.doc(api.collection(r,"partes"),String(i));
   await api.setDoc(cr,{index:i,data:api.Bytes.fromUint8Array(bytes.slice(i*CHUNK,(i+1)*CHUNK))});
   written.push(cr);onProgress(i+1,chunkCount);
  }
  await api.updateDoc(r,{state:"ready",updatedAt:stamp()});
  return {id:r.id,...record,state:"ready"};
 }catch(e){
  // If the server committed the finalize but the response was lost, retain and reuse the file.
  try{const check=await api.getDocFromServer(r);if(check.exists()&&check.data().state==="ready")return read(check);
   for(const cr of written)await api.deleteDoc(cr);await api.deleteDoc(r);
  }catch{}
  throw e;
 }
}
export async function listFiles(uid,tenantId,chargeId=null){
 await init();
 const q=api.query(sub(uid,"arquivos"),api.where(chargeId?"chargeId":"tenantId","==",chargeId||tenantId));
 return (await api.getDocsFromServer(q)).docs.map(read).filter(x=>x.state==="ready"&&x.tenantId===tenantId).sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));
}
export async function getFileMetadata(uid,id,tenantId){
 await init();const snap=await api.getDocFromServer(ref(uid,"arquivos",id));
 return snap.exists()&&snap.data().state==="ready"&&snap.data().tenantId===tenantId?read(snap):null;
}
export async function openFile(uid,id){
 await init();const r=ref(uid,"arquivos",id),snap=await api.getDocFromServer(r);
 assert(snap.exists()&&snap.data().state==="ready","Arquivo indisponível.");
 const d=snap.data();assert(d.size>0&&d.size<=MAX_FILE&&d.chunkCount===Math.ceil(d.size/CHUNK),"Arquivo inválido.");
 const parts=await Promise.all(Array.from({length:d.chunkCount},(_,i)=>api.getDocFromServer(api.doc(api.collection(r,"partes"),String(i)))));
 const bytes=new Uint8Array(d.size);
 for(let i=0;i<parts.length;i++){const p=parts[i];assert(p.exists()&&p.data().index===i,"Arquivo incompleto.");const b=p.data().data.toUint8Array();
  assert(b.length===Math.min(CHUNK,d.size-i*CHUNK),"Arquivo incompleto.");bytes.set(b,i*CHUNK);
 }
 assert(detectFile(bytes)===d.contentType,"Arquivo inválido.");
 return {name:d.name,contentType:d.contentType,blob:new Blob([bytes],{type:d.contentType})};
}
// An original receipt can be added later without changing any amount or status.
export async function attachPaymentFile(uid,chargeId,paymentId,fileId){
 await init();const charge=ref(uid,"cobrancas",chargeId),payment=api.doc(api.collection(charge,"pagamentos"),paymentId);
 return api.runTransaction(db,async tx=>{
  const [p,c,f]=await Promise.all([tx.get(payment),tx.get(charge),tx.get(ref(uid,"arquivos",fileId))]);
  assert(p.exists()&&c.exists()&&p.data().kind==="pagamento"&&!p.data().reversedBy,"O registro foi corrigido. Abra o pagamento atual.");
  const old=p.data(),ids=receiptIds(old);if(ids.includes(fileId))return;
  assert(ids.length<MAX_RECEIPTS,"Este registro já possui quatro comprovantes.");
  const l=await tx.get(ref(uid,"locacoes",c.data().leaseId));
  assert(l.exists()&&f.exists()&&f.data().kind==="comprovante"&&f.data().state==="ready"&&f.data().tenantId===l.data().tenantId,"Comprovante indisponível.");
  tx.update(payment,old.attachmentId?{extraReceiptIds:[...(old.extraReceiptIds||[]),fileId]}:{attachmentId:fileId});
 });
}

// Remove a mistaken association, not the immutable original or its other links.
export async function detachPaymentFile(uid,chargeId,paymentId,fileId){
 await init();const charge=ref(uid,"cobrancas",chargeId),payment=api.doc(api.collection(charge,"pagamentos"),paymentId);
 return api.runTransaction(db,async tx=>{
  const p=await tx.get(payment);
  assert(p.exists()&&p.data().kind==="pagamento"&&!p.data().reversedBy,"O registro foi corrigido. Abra o pagamento atual.");
  const ids=receiptIds(p.data());
  if(!ids.includes(fileId))return;
  const remaining=ids.filter(id=>id!==fileId);
  tx.update(payment,{attachmentId:remaining[0]||null,extraReceiptIds:remaining.slice(1)});
 });
}

// Explicit, read-only export. All reads use the authenticated locador's namespace.
export async function exportBackupData(uid,{check=()=>{},progress=()=>{}}={}){
 await init();check();
 const startedAt=new Date().toISOString();
 const account=await api.getDocFromServer(api.doc(db,"locadores",uid));check();
 assert(account.exists()&&account.data().ativo===true,"Sua conta ainda não está liberada.");
 const collectionNames=[...names,"cobrancas","arquivos"];
 async function list(collection){check();const snapshot=await api.getDocsFromServer(collection);check();return snapshot.docs.map(s=>({...s.data(),id:s.id}))}
 progress("Lendo cadastros e registros…");
 const values=await Promise.all(collectionNames.map(name=>list(sub(uid,name))));
 const collections=Object.fromEntries(collectionNames.map((name,i)=>[name,values[i]]));
 const cfg=await api.getDocFromServer(ref(uid,"configuracoes","encargos"));check();
 const contractHistory=Object.create(null),payments=Object.create(null),chargeEdits=Object.create(null);
 for(const [i,c] of collections.contratos.entries()){
  progress("Histórico dos contratos: "+(i+1)+" de "+collections.contratos.length);
  contractHistory[c.id]=await list(api.collection(ref(uid,"contratos",c.id),"historico"));
 }
 for(const [i,c] of collections.cobrancas.entries()){
  progress("Histórico das despesas: "+(i+1)+" de "+collections.cobrancas.length);
  [payments[c.id],chargeEdits[c.id]]=await Promise.all(["pagamentos","alteracoes"].map(name=>list(api.collection(ref(uid,"cobrancas",c.id),name))));
 }
 check();
 return {appVersion:APP_VERSION,startedAt,exportedAt:new Date().toISOString(),accountId:uid,account:account.data(),collections,settings:{encargos:cfg.exists()?cfg.data():null},contractHistory,payments,chargeEdits};
}

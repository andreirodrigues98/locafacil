import {balance,monthLabel} from "./finance.js";
import {daysUntil,dateLabel,digits,validDate} from "./model.js";

export const dueWindow=7;
export const filters={todos:"Todas em aberto",atraso:"Em atraso",proximas:"Próximos 7 dias",semvalor:"Sem valor"};
export function pendingStatus(row,now){
 const amount=balance(row),days=daysUntil(row.dueDate,now);
 if(amount===null)return {code:"semvalor",label:"Sem valor",tone:"neutral",days};
 if(amount<=0)return null;
 if(days!==null&&days<0)return {code:"atraso",label:row.paidCents>0?"Parcial em atraso":"Em atraso",tone:"danger",days};
 if(days!==null&&days<=dueWindow)return {code:"proximas",label:days===0?"Vence hoje":"Vence em "+days+" dia"+(days===1?"":"s"),tone:"warning",days};
 return {code:"futuras",label:row.paidCents>0?"Parcial":"Não pago",tone:"neutral",days};
}
export function pendingItems(rows,leases,filter,now){
 const byId=new Map(leases.map(l=>[l.id,l]));
 return rows.flatMap(row=>{
  const lease=byId.get(row.leaseId),status=pendingStatus(row,now);
  if(!lease||!status||(filter.tenantId&&lease.tenantId!==filter.tenantId)||(filter.propertyId&&lease.propertyId!==filter.propertyId)||(filter.month&&row.competencia!==filter.month))return [];
  return [{row,lease,status}];
 }).sort((a,b)=>a.row.dueDate.localeCompare(b.row.dueDate)||a.row.label.localeCompare(b.row.label,"pt-BR"));
}
export function summarize(items){
 const out={todos:items.length,atraso:0,proximas:0,semvalor:0,openCents:0};
 for(const item of items){
  const {row,status}=item;if(Object.hasOwn(out,status.code))out[status.code]++;
  if(row.flow==="receber"&&balance(row)>0)out.openCents+=balance(row);
 }
 return out;
}
export function groupPending(items){
 const leases=new Map();
 for(const item of items){
  const {row,lease}=item;if(!leases.has(lease.id))leases.set(lease.id,{lease,months:new Map(),items:[]});
  const group=leases.get(lease.id);group.items.push(item);
  if(!group.months.has(row.competencia))group.months.set(row.competencia,[]);
  group.months.get(row.competencia).push(item);
 }
 return [...leases.values()].map(g=>({...g,months:[...g.months.entries()].sort(([a],[b])=>a.localeCompare(b))}));
}
export const canRemind=row=>row.flow==="receber"||row.flow==="direto";
const currency=cents=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(cents/100);
export function phoneChoices(tenant){
 const result=[];
 for(const [name,raw] of [["Principal",tenant?.phone],["Alternativo",tenant?.altPhone]]){
  const s=digits(raw);const number=(s.length===10||s.length===11)?"55"+s:/^55\d{10,11}$/.test(s)?s:"";
  if(number&&/^[1-9]\d+$/.test(number.slice(2))&&!result.some(x=>x.value===number))result.push({value:number,label:name+" · +"+number});
 }
 return result;
}
export function reminderText({tenantName,propertyName,month,items}){
 const applicable=items.filter(i=>canRemind(i.row)),receivable=applicable.filter(i=>i.row.flow==="receber"&&balance(i.row)>0);
 const principal=receivable.reduce((sum,i)=>sum+balance(i.row),0);
 const first=String(tenantName||"").trim().split(/\s+/)[0];
 if(!applicable.length)return "";
 const lines=applicable.map(({row,status})=>{
  const amount=balance(row),date=validDate(row.dueDate)?dateLabel(row.dueDate):"não informado";
  const detail=row.flow==="direto"?(amount===null?"confirmar valor e pagamento":"confirmar pagamento de "+currency(amount)):(amount===null?"confirmar valor":currency(amount)+" em aberto");
  return "• "+row.label+" — "+detail+" (venc. "+date+(status.code==="atraso"?", em atraso":"")+")";
 });
 return ["Olá"+(first?", "+first:"")+"! Tudo bem?","Estou conferindo os registros de "+propertyName+", referentes a "+monthLabel(month)+".","Estas despesas ainda precisam de conferência:",...lines,...(principal?["Saldo registrado a receber: "+currency(principal)+" (sem eventuais encargos)."]:[]),"Se já tiver pago algum item, por favor envie o comprovante para que eu possa atualizar o registro. Obrigado(a)!"].join("\n");
}
export function whatsappUrl(phone,message){
 if(!/^55\d{10,11}$/.test(phone)||!message.trim()||message.length>3000)throw new Error("Confira o telefone e a mensagem.");
 return "https://wa.me/"+phone+"?text="+encodeURIComponent(message);
}

import {validDate,today,clean,parseMoney} from "./model.js";
export const currentMonth=()=>today().slice(0,7);
export const validMonth=s=>typeof s==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(s)&&s.slice(0,4)>="1900";
export const monthLabel=s=>validMonth(s)?new Intl.DateTimeFormat("pt-BR",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(s+"-01T12:00:00Z")):s;
export const inMonth=(l,month)=>l.startDate.slice(0,7)<=month&&(!l.endDate||l.endDate.slice(0,7)>=month);
export const dueDate=(month,day)=>{const [y,m]=month.split("-").map(Number);return month+"-"+String(Math.min(day,new Date(Date.UTC(y,m,0)).getUTCDate())).padStart(2,"0")};
export const flowLabels={receber:"Receber do inquilino",direto:"Pagamento direto pelo inquilino",pagar:"Despesa do locador"};
export const total=x=>x.baseCents===null?null:x.baseCents+x.extraCents-x.discountCents;
export const balance=x=>total(x)===null?null:total(x)-x.paidCents;
export function status(x,now=today()){
 if(x.baseCents===null)return {label:"Sem valor",tone:"neutral"};
 if(balance(x)===0)return {label:"Pago",tone:"success"};
 if(x.dueDate<now)return {label:x.paidCents>0?"Parcial em atraso":"Em atraso",tone:"danger"};
 if(x.paidCents>0)return {label:"Parcial",tone:"warning"};
 return {label:"Não pago",tone:"neutral"};
}
export function totals(rows,estimateFee=()=>0){
 const out={expected:0,received:0,open:0,overdue:0,expenses:0,expensesPaid:0,direct:0,directPaid:0,unknown:0,feesReceived:0,feesOpen:0};
 for(const x of rows){
  if(x.baseCents===null){out.unknown++;continue}
  const t=total(x),b=balance(x);
  if(x.flow==="receber"){const paidFee=x.lateState?.paidFeeCents||0,openFee=estimateFee(x)||0;out.expected+=t+paidFee+openFee;out.received+=x.paidCents+paidFee;out.open+=b+openFee;out.feesReceived+=paidFee;out.feesOpen+=openFee;if(x.dueDate<today())out.overdue+=b+openFee}
  if(x.flow==="pagar"){out.expenses+=t;out.expensesPaid+=x.paidCents}
  if(x.flow==="direto"){out.direct+=t;out.directPaid+=x.paidCents}
 }
 return out;
}
export function snapshotFor(lease,versions,month){
 // Terms are selected at the first day covered by that lease in the month.
 const at=month+"-01">lease.startDate?month+"-01":lease.startDate;
 const sorted=[...versions].sort((a,b)=>a.version-b.version);
 return sorted.filter(c=>c.eventType==="cadastro"||(c.eventType!=="aditivo"&&c.eventDate<=at)).at(-1)||null;
}
export function recurring(lease,c,month){
 if(!c||!inMonth(lease,month)||!validMonth(month))return [];
 const common={leaseId:lease.id,competencia:month,source:"contrato",snapshotEventId:c.eventId,discountCents:0,extraCents:0,paidCents:0,dueDate:dueDate(month,c.dueDay),notes:"",lastPaymentId:null,lastEditId:null};
 const row=(key,label,flow,baseCents)=>({id:lease.id+"_"+month+"_"+key,...common,key,label,flow,baseCents,fixed:baseCents!==null});
 const items=[row("aluguel","Aluguel","receber",c.rentCents)];
 if(c.internet==="compartilhada")items.push(row("internet","Internet","receber",c.internetCents));
 if(c.internet==="individual")items.push(row("internet","Internet","direto",null));
 for(const [key,label] of [["water","Água"],["energy","Energia"],["iptu","IPTU"]])if(c[key]!=="nao_se_aplica")items.push(row(key,label,c[key]==="locador"?"pagar":"direto",null));
 c.otherExpenses.forEach((x,i)=>items.push(row("extra"+i,x.name,x.payer==="locador"?"pagar":"receber",x.kind==="recorrente"?x.cents:null)));
 return items;
}
export function manualValues(f,existing){
 const label=clean(f.get("label"),100),flow=String(f.get("flow")||""),date=String(f.get("dueDate")||"");
 if(!label||!Object.hasOwn(flowLabels,flow)||!validDate(date))throw new Error("Preencha a descrição, a responsabilidade e o vencimento.");
 const baseCents=f.get("unknown")==="on"?null:parseMoney(f.get("baseCents")||"0");
 if(existing?.baseCents===null&&(baseCents===null||baseCents<=0))throw new Error("Informe o valor da despesa antes de continuar.");
 const discountCents=baseCents===null?0:parseMoney(f.get("discountCents")||"0"),extraCents=baseCents===null?0:parseMoney(f.get("extraCents")||"0");
 if(baseCents!==null&&(baseCents+extraCents-discountCents>1000000000||discountCents>baseCents+extraCents||baseCents+extraCents-discountCents<(existing?.paidCents||0)))throw new Error("O total não pode ser menor que o valor já pago.");
 if(baseCents===null&&existing?.paidCents)throw new Error("Esta cobrança já possui pagamentos.");
 return {label,flow,dueDate:date,baseCents,discountCents,extraCents,notes:clean(f.get("notes"),1000)};
}

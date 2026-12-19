import {balance,total,status,flowLabels} from "./finance.js";
import {dateLabel} from "./model.js";

export function reportRows(rows,leases,filter={}){
 const byId=new Map(leases.map(l=>[l.id,l]));
 return rows.filter(row=>{
  const lease=byId.get(row.leaseId);
  if(filter.year&&!row.competencia.startsWith(filter.year+"-"))return false;
  if(filter.month&&row.competencia!==filter.month)return false;
  return (!filter.tenantId||lease?.tenantId===filter.tenantId)&&(!filter.propertyId||lease?.propertyId===filter.propertyId);
 }).sort((a,b)=>a.competencia.localeCompare(b.competencia)||a.leaseId.localeCompare(b.leaseId)||a.dueDate.localeCompare(b.dueDate)||a.label.localeCompare(b.label,"pt-BR"));
}
export function reportTotals(rows){
 const result={count:rows.length,unknown:0,received:0,open:0,ownerPaid:0,ownerOpen:0,directPaid:0,directOpen:0,feesPaid:0,net:0};
 for(const row of rows){
  if(row.baseCents===null){result.unknown++;continue}
  const paid=row.paidCents||0,remaining=Math.max(0,balance(row));
  if(row.flow==="receber"){const fees=row.lateState?.paidFeeCents||0;result.received+=paid+fees;result.open+=remaining;result.feesPaid+=fees}
  if(row.flow==="pagar"){result.ownerPaid+=paid;result.ownerOpen+=remaining}
  if(row.flow==="direto"){result.directPaid+=paid;result.directOpen+=remaining}
 }
 result.net=result.received-result.ownerPaid;return result;
}
export function reportGroups(rows,leases){
 const leaseMap=new Map(leases.map(l=>[l.id,l])),months=new Map();
 for(const row of rows){
  if(!months.has(row.competencia))months.set(row.competencia,new Map());
  const groups=months.get(row.competencia);
  if(!groups.has(row.leaseId))groups.set(row.leaseId,{lease:leaseMap.get(row.leaseId)||null,leaseId:row.leaseId,rows:[]});
  groups.get(row.leaseId).rows.push(row);
 }
 return [...months.entries()].map(([month,groups])=>({month,groups:[...groups.values()].map(g=>({...g,totals:reportTotals(g.rows)})),totals:reportTotals([...groups.values()].flatMap(g=>g.rows))})).sort((a,b)=>a.month.localeCompare(b.month));
}
// Avoid spreadsheet formula execution from user-entered names and descriptions.
function csvCell(value){
 if(value===null||value===undefined)return '""';
 if(typeof value==="number")return String(value).replace(".",",");
 let v=String(value);
 if(/^[\s\uFEFF\u200B]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u.test(v)||/^[\t\r\n]/.test(v))v="'"+v;
 return '"'+v.replace(/"/g,'""')+'"';
}
const money=cents=>cents===null?null:(cents||0)/100;
export function reportCsv(rows,leases,tenantName,propertyName,now){
 const lookup=new Map(leases.map(l=>[l.id,l]));
 const headers=["Mês de referência","Imóvel","Inquilino","Despesa","Responsabilidade","Vencimento","Valor base (R$)","Desconto (R$)","Acréscimo (R$)","Total principal (R$)","Principal pago (R$)","Encargos pagos (R$)","Total pago (R$)","Saldo principal (R$)","Situação"];
 return "\uFEFF"+[headers,...rows.map(row=>{
  const l=lookup.get(row.leaseId),known=row.baseCents!==null,fee=row.flow==="receber"?(row.lateState?.paidFeeCents||0):0;
  return [row.competencia,l?propertyName(l):"Imóvel não localizado",l?tenantName(l):"Inquilino não localizado",row.label,flowLabels[row.flow]||row.flow,dateLabel(row.dueDate),money(row.baseCents),known?money(row.discountCents):null,known?money(row.extraCents):null,money(total(row)),known?money(row.paidCents):null,known?money(fee):null,known?money(row.paidCents+fee):null,money(balance(row)),status(row,now).label];
 })].map(cells=>cells.map(csvCell).join(";")).join("\r\n")+"\r\n";
}

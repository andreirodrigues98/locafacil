import {clean,parseMoney,validDate,dateAddMonths,today,daysUntil} from "./model.js";
const pick=(f,k,opts)=>{const v=String(f.get(k)||"");if(!opts.includes(v))throw new Error("Selecione uma opção válida.");return v};
const optionalDate=(f,k)=>{const v=clean(f.get(k),10);if(v&&!validDate(v))throw new Error("Confira as datas informadas.");return v};
const day=(f,k,min,max)=>{const v=String(f.get(k)??"");if(!/^\d+$/.test(v)||!Number.isInteger(+v)||+v<min||+v>max)throw new Error("Confira os valores numéricos.");return +v};
const amount=(f,k)=>parseMoney(f.get(k)||"0");
const responsibilities=["locatario","locador","nao_se_aplica"];
export const responsibilityLabels={locatario:"Inquilino",locador:"Locador",nao_se_aplica:"Não se aplica"};
export const internetLabels={compartilhada:"Compartilhada",individual:"Individual (paga pelo inquilino)",nao_utiliza:"Não utiliza"};
export const eventLabels={cadastro:"Contrato cadastrado",edicao:"Dados atualizados",renovacao:"Renovação",reajuste:"Reajuste de aluguel",aditivo:"Aditivo"};
export const adjustmentLabels={nenhum:"Não definido",ipca:"IPCA",igpm:"IGP-M",percentual:"Percentual contratado",outro:"Outra condição"};
export const depositLabels={nao_se_aplica:"Não há caução",pendente:"Pendente",recebida:"Recebida",devolvida:"Devolvida"};
export function defaults(lease){
 return {leaseId:lease.id,signedDate:lease.startDate,termStart:lease.startDate,durationMonths:12,endDate:dateAddMonths(lease.startDate,12),initialRentCents:lease.rentCents,rentCents:lease.rentCents,dueDay:lease.dueDay,adjustmentKind:"nenhum",adjustmentTerms:"",nextAdjustmentDate:"",depositCents:0,depositStatus:"nao_se_aplica",depositNotes:"",water:"locatario",energy:"locatario",iptu:"nao_se_aplica",internet:"nao_utiliza",internetCents:0,otherExpenses:[],lateType:"padrao",lateDailyCents:0,latePercentBp:0,lateFineCents:0,lateToleranceDays:0,lateNotes:"",eventType:"cadastro",eventDate:today(),eventNote:""};
}
export function readForm(form,lease,previous,mode){
 const base=previous||defaults(lease),f=form;
 if(mode==="reajuste"){
  const rentCents=amount(f,"newRent"),effective=optionalDate(f,"effectiveDate");
  if(rentCents<=0||rentCents===base.rentCents)throw new Error("Informe um aluguel novo, diferente do atual.");
  if(!effective||effective>today()||effective<lease.startDate)throw new Error("Informe uma data de vigência válida, até hoje.");
  if(previous.eventType==="reajuste"&&effective<previous.eventDate)throw new Error("A vigência não pode ser anterior ao último reajuste.");
  return {...base,rentCents,nextAdjustmentDate:optionalDate(f,"nextAdjustmentDate"),eventType:mode,eventDate:effective,eventNote:clean(f.get("eventNote"),1000)};
 }
 if(mode==="aditivo"){
  const note=clean(f.get("eventNote"),1000),date=optionalDate(f,"eventDate");
  if(!note||!date||date>today())throw new Error("Informe a descrição e a data do aditivo.");
  return {...base,eventType:mode,eventDate:date,eventNote:note};
 }
 const signedDate=optionalDate(f,"signedDate"),termStart=optionalDate(f,"termStart"),years=day(f,"years",0,50),months=day(f,"months",0,11),durationMonths=years*12+months;
 if(!signedDate||signedDate>today()||!termStart||termStart<lease.startDate||durationMonths<1||durationMonths>600)throw new Error("Confira a assinatura, início e prazo do contrato.");
 if(mode==="renovacao"&&termStart<base.endDate)throw new Error("O início da renovação não pode ser anterior ao término registrado.");
 const endDate=dateAddMonths(termStart,durationMonths),nextAdjustmentDate=optionalDate(f,"nextAdjustmentDate");
 const adjustmentKind=pick(f,"adjustmentKind",Object.keys(adjustmentLabels));
 const depositStatus=pick(f,"depositStatus",Object.keys(depositLabels));
 const depositCents=depositStatus==="nao_se_aplica"?0:amount(f,"depositCents");
 if(depositStatus!=="nao_se_aplica"&&!depositCents)throw new Error("Informe o valor da caução.");
 const internet=pick(f,"internet",Object.keys(internetLabels)),internetCents=internet==="compartilhada"?amount(f,"internetCents"):0;
 if(internet==="compartilhada"&&!internetCents)throw new Error("Informe o valor da internet compartilhada.");
 const lateType=pick(f,"lateType",["padrao","sem","fixo","percentual","percentual_mensal"]);
 const lateDailyCents=lateType==="fixo"?amount(f,"lateDailyCents"):0,latePercentBp=["percentual","percentual_mensal"].includes(lateType)?amount(f,"latePercentBp"):0;
 if(latePercentBp>10000)throw new Error("Informe um percentual de até 100%.");
 const lateFineCents=["fixo","percentual","percentual_mensal"].includes(lateType)?amount(f,"lateFineCents"):0;
 const lateToleranceDays=["fixo","percentual","percentual_mensal"].includes(lateType)?day(f,"lateToleranceDays",0,365):0;
 const otherExpenses=[];
 for(let i=0;i<6;i++){
  const name=clean(f.get("extraName"+i),100);if(!name)continue;
  const kind=pick(f,"extraKind"+i,["manual","recorrente"]),payer=pick(f,"extraPayer"+i,["locatario","locador"]);
  const cents=kind==="recorrente"?amount(f,"extraCents"+i):0;
  if(kind==="recorrente"&&!cents)throw new Error("Informe o valor das despesas recorrentes.");
  otherExpenses.push({name,kind,payer,cents});
 }
 return {...base,signedDate,termStart,durationMonths,endDate,dueDay:day(f,"dueDay",1,31),adjustmentKind,adjustmentTerms:clean(f.get("adjustmentTerms"),1000),nextAdjustmentDate,depositCents,depositStatus,depositNotes:clean(f.get("depositNotes"),1000),water:pick(f,"water",responsibilities),energy:pick(f,"energy",responsibilities),iptu:pick(f,"iptu",responsibilities),internet,internetCents,otherExpenses,lateType,lateDailyCents,latePercentBp,lateFineCents,lateToleranceDays,lateNotes:clean(f.get("lateNotes"),1000),eventType:mode,eventDate:mode==="cadastro"?lease.startDate:mode==="renovacao"?termStart:today(),eventNote:clean(f.get("eventNote"),1000)};
}
export function contractState(c){
 if(c.termStart>today())return {label:"Início programado",tone:"neutral"};
 const diff=daysUntil(c.endDate);
 if(diff===null)return {label:"Prazo não informado",tone:"neutral"};
 return diff<0?{label:"Prazo encerrado",tone:"danger"}:diff===0?{label:"Vence hoje",tone:"warning"}:diff<=60?{label:"Vence em "+diff+" dias",tone:"warning"}:{label:"Vigente",tone:"success"};
}
export function alerts(records){
 const list=[];
 for(const c of records.contratos){
  const lease=records.locacoes.find(l=>l.id===c.leaseId&&l.status==="ativa");if(!lease)continue;
  const d=daysUntil(c.endDate),a=daysUntil(c.nextAdjustmentDate);
  if(d!==null&&d<=60)list.push({leaseId:lease.id,kind:"prazo",date:c.endDate,days:d,label:d<0?"Prazo contratual encerrado":d===0?"Contrato vence hoje":`Contrato vence em ${d} dias`,tenant:lease.tenantName,property:lease.propertyName});
  if(a!==null&&a<=60)list.push({leaseId:lease.id,kind:"reajuste",date:c.nextAdjustmentDate,days:a,label:a<0?"Reajuste previsto pendente":a===0?"Reajuste previsto hoje":`Reajuste previsto em ${a} dias`,tenant:lease.tenantName,property:lease.propertyName});
 }
 return list.sort((a,b)=>a.days-b.days);
}

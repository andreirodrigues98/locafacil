import {validDate,today,parseMoney} from "./model.js";
export const ZERO_POLICY=Object.freeze({type:"sem",dailyCents:0,percentBp:0,fineCents:0,toleranceDays:0});
const MAX=1000000000;
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export const validPolicy=p=>!!p&&["sem","fixo","percentual","percentual_mensal"].includes(p.type)&&int(p.dailyCents,0,MAX)&&int(p.percentBp,0,10000)&&int(p.fineCents,0,MAX)&&int(p.toleranceDays,0,365)&&(p.type==="fixo"||p.dailyCents===0)&&(["percentual","percentual_mensal"].includes(p.type)||p.percentBp===0)&&(p.type!=="sem"||(p.fineCents===0&&p.toleranceDays===0));
export function policyInput(f){
 const type=String(f.get("lateDefaultType")||"sem");
 const policy={type,dailyCents:type==="fixo"?parseMoney(f.get("lateDefaultDaily")||"0"):0,percentBp:["percentual","percentual_mensal"].includes(type)?parseMoney(f.get("lateDefaultPercent")||"0"):0,fineCents:type!=="sem"?parseMoney(f.get("lateDefaultFine")||"0"):0,toleranceDays:type!=="sem"?Number(f.get("lateDefaultTolerance")):0};
 if(!validPolicy(policy))throw new Error("Confira os valores e os dias de tolerância.");
 return policy;
}
export function policyFor(charge,contract,defaultPolicy){
 if(charge.lateState?.policy)return charge.lateState.policy;
 if(charge.key!=="aluguel"||charge.flow!=="receber")return {...ZERO_POLICY};
 if(!contract||contract.lateType==="padrao")return validPolicy(defaultPolicy)?{...defaultPolicy}:{...ZERO_POLICY};
 const p={type:contract.lateType,dailyCents:contract.lateDailyCents||0,percentBp:contract.latePercentBp||0,fineCents:contract.lateFineCents||0,toleranceDays:contract.lateToleranceDays||0};
 return validPolicy(p)?p:{...ZERO_POLICY};
}
export const principal=x=>x.baseCents===null?0:x.baseCents+x.extraCents-x.discountCents-x.paidCents;
const dayNum=s=>Date.parse(s+"T00:00:00Z")/86400000;
export function estimate(x,policy,date=today()){
 if(!validDate(date)||!validDate(x.dueDate)||!validPolicy(policy))throw new Error("Confira a data e os encargos.");
 const prev=x.lateState||null,remain=principal(x);
 const due=dayNum(x.dueDate),end=dayNum(date),start=Math.max(due+policy.toleranceDays,prev?dayNum(prev.throughDate):-Infinity);
 const delay=Math.max(0,end-due),days=remain>0&&policy.type!=="sem"?Math.max(0,end-start):0;
 const fine=remain>0&&policy.type!=="sem"&&end>due+policy.toleranceDays&&!prev?.fineAssessed?policy.fineCents:0;
 // Simple interest: assessed only on unpaid principal, never on prior interest.
 const daily=policy.type==="fixo"?policy.dailyCents:policy.type==="percentual"?Math.round(remain*policy.percentBp/10000):0;
 // Monthly simple interest, prorated over 30 days; round once to cents.
 const raw=(policy.type==="percentual_mensal"?Math.round(remain*(policy.percentBp/10000)*(days/30)):daily*days)+fine;
 return {delay,days,feeCents:Math.min(MAX,raw),fineCents:fine,overflow:raw>MAX};
}
export const modes={integral:"Com encargos",sem:"Sem encargos",negociado:"Encargos negociados"};
export function paymentPlan(x,policy,date,principalCents,mode,negotiated,paymentId){
 if(!validDate(date)||date>today())throw new Error("Informe uma data de pagamento válida, até hoje.");
 if(x.lateState&&date<x.lateState.throughDate)throw new Error("A data não pode ser anterior ao último pagamento deste lançamento. Confira a data do pagamento anterior.");
 const remain=principal(x);
 if(!int(principalCents,1,remain)||!Object.hasOwn(modes,mode))throw new Error("Confira o saldo principal e o valor informado.");
 const e=estimate(x,policy,date);
 if(e.overflow)throw new Error("Os encargos ultrapassam o limite. Revise a configuração.");
 const feeCents=mode==="integral"?e.feeCents:mode==="sem"?0:negotiated;
 if(!int(feeCents,0,e.feeCents)||principalCents+feeCents>MAX)throw new Error("O encargo negociado deve estar entre zero e o valor calculado.");
 const waived=e.feeCents-feeCents,old=x.lateState||null;
 const next={policy:{...policy},throughDate:date,lastActivePaymentId:paymentId,fineAssessed:!!old?.fineAssessed||e.fineCents>0,paidFeeCents:(old?.paidFeeCents||0)+feeCents,waivedFeeCents:(old?.waivedFeeCents||0)+waived};
 if(!int(next.paidFeeCents,0,MAX)||!int(next.waivedFeeCents,0,MAX))throw new Error("Os encargos acumulados ultrapassam o limite.");
 return {amountCents:principalCents+feeCents,principalCents,feeCents,calculatedFeeCents:e.feeCents,waivedFeeCents:waived,lateDays:e.delay,chargedDays:e.days,lateMode:mode,lateBefore:old,lateAfter:next,remainingCents:remain-principalCents};
}

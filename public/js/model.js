export function clean(value,max=200){return String(value??"").trim().slice(0,max)}
export const digits=v=>String(v??"").replace(/\D/g,"");
export function parseMoney(value){
 const raw=String(value??"").trim().replace(/^R\$\s*/,"").replace(/\s/g,"");
 if(!/^(?:\d+(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?)$/.test(raw))throw new Error("Informe um valor monetário válido.");
 const normalized=raw.includes(",")?raw.replace(/\./g,"").replace(",","."): /^\d{1,3}(?:\.\d{3})+$/.test(raw)?raw.replace(/\./g,""):raw;
 const cents=Math.round(Number(normalized)*100);
 if(!Number.isSafeInteger(cents)||cents<0||cents>1000000000)throw new Error("Informe um valor dentro do limite permitido.");
 return cents;
}
export function moneyInput(cents){return new Intl.NumberFormat("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(cents||0)/100)}
export function cpfValid(cpf){
 if(!cpf)return true;
 if(cpf.length!==11||/^(\d)\1+$/.test(cpf))return false;
 for(let i=9;i<=10;i++){
  let sum=0;for(let j=0;j<i;j++)sum+=Number(cpf[j])*(i+1-j);
  if((sum*10%11)%10!==Number(cpf[i]))return false;
 }
 return true;
}
export const cpfMask=v=>digits(v).slice(0,11).replace(/^(\d{3})(\d)/,"$1.$2").replace(/^(\d{3}\.\d{3})(\d)/,"$1.$2").replace(/(\.\d{3})(\d{1,2})$/,"$1-$2");
export function phoneMask(v){let s=digits(v).slice(0,11);if(s.length<=2)return s;return "("+s.slice(0,2)+") "+s.slice(2,s.length>10?7:6)+(s.length>6?(s.length>(s.length>10?7:6)?"-"+s.slice(s.length>10?7:6):""):"")}
export function cepMask(v){return digits(v).slice(0,8).replace(/^(\d{5})(\d)/,"$1-$2")}
export function validDate(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||Number(v.slice(0,4))<1900)return false;const d=new Date(v+"T12:00:00Z");return !Number.isNaN(+d)&&d.toISOString().slice(0,10)===v}
export function today(){const now=new Date();return [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-")}
export function propertyInput(f){
 const name=clean(f.get("name"),100),address=clean(f.get("address"),300),cep=digits(f.get("cep")),status=f.get("status");
 if(!name||!address)throw new Error("Preencha o nome e o endereço do imóvel.");
 if(cep&&cep.length!==8)throw new Error("Informe um CEP válido.");
 if(!["disponivel","manutencao"].includes(status))throw new Error("Selecione uma situação válida.");
 return {name,address,number:digits(f.get("number")).slice(0,10),district:clean(f.get("district"),100),complement:clean(f.get("complement"),100),city:clean(letters(f.get("city")),100),uf:clean(f.get("uf"),2).toUpperCase(),cep,rentCents:parseMoney(f.get("rentCents")||"0"),status,notes:clean(f.get("notes"),2000)};
}
export function tenantInput(f){
 const name=clean(letters(f.get("name")),100),cpf=digits(f.get("cpf")),phone=digits(f.get("phone")),altPhone=digits(f.get("altPhone"));
 if(!name)throw new Error("Informe o nome do inquilino.");
 if(!cpfValid(cpf))throw new Error("Informe um CPF válido.");
 if([phone,altPhone].some(v=>v&&![10,11].includes(v.length)))throw new Error("Informe um telefone com DDD válido.");
 return {name,cpf,phone,altPhone,notes:clean(f.get("notes"),2000)};
}
export function leaseInput(f){
 const startDate=clean(f.get("startDate"),10),rentCents=parseMoney(f.get("rentCents")),dueDay=Number(f.get("dueDay"));
 if(!validDate(startDate)||startDate>today())throw new Error("Informe uma data de entrada válida, até hoje.");
 if(rentCents<=0)throw new Error("Informe o valor mensal do aluguel.");
 if(!Number.isInteger(dueDay)||dueDay<1||dueDay>31)throw new Error("O vencimento deve estar entre os dias 1 e 31.");
 return {startDate,rentCents,dueDay,notes:clean(f.get("notes"),2000)};
}
export function propertyStatus(p){return p.activeLeaseId?"alugado":p.status}
export const dateLabel=v=>validDate(v)?v.split("-").reverse().join("/"):"—";
export const normalize=v=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
export function compareName(a,b){return a.name.localeCompare(b.name,"pt-BR")}
export const letters=v=>String(v??"").replace(/[^\p{L}\p{M} .'-]/gu,"");
export const numeric=v=>digits(v);
export function moneyMask(v){const raw=digits(v).slice(0,10);return moneyInput(Number(raw||0))}
export function percentMask(v){const raw=digits(v).slice(0,6);return (Number(raw||0)/100).toFixed(2).replace(".",",")}
export const addressLabel=p=>[p.address,p.number,p.district].filter(Boolean).join(", ");
export function dateAddMonths(date,months){
 if(!validDate(date)||!Number.isInteger(months)||months<1||months>600)throw new Error("Informe um prazo válido.");
 const [year,month,day]=date.split("-").map(Number);
 const total=year*12+month-1+months,y=Math.floor(total/12),mo=total%12+1;
 const maxDay=new Date(Date.UTC(y,mo,0)).getUTCDate();
 return [String(y).padStart(4,"0"),String(mo).padStart(2,"0"),String(Math.min(day,maxDay)).padStart(2,"0")].join("-");
}
export function daysUntil(date,base=today()){
 if(!validDate(date)||!validDate(base))return null;
 return Math.round((Date.parse(date+"T00:00:00Z")-Date.parse(base+"T00:00:00Z"))/86400000);
}

// Original files are saved individually. Payment records only link them.
// Legacy records with attachmentId (0.6.x) are read without migration.
export const MAX_RECEIPTS=4;
export function receiptIds(payment){
 return [...new Set([payment?.attachmentId,...(Array.isArray(payment?.extraReceiptIds)?payment.extraReceiptIds:[])].filter(id=>typeof id==="string"&&id))];
}
export function groupChargeFiles(charges,files,paymentMap){
 const catalog=new Map(files.map(f=>[f.id,f]));
 const direct=new Map();
 for(const f of files)if(f.kind==="conta"&&f.chargeId){if(!direct.has(f.chargeId))direct.set(f.chargeId,[]);direct.get(f.chargeId).push(f)}
 return charges.map(charge=>{
  const payments=(paymentMap.get(charge.id)||[]).filter(p=>p.kind==="pagamento");
  const receipts=payments.flatMap(payment=>receiptIds(payment).map(fileId=>({payment,fileId,file:catalog.get(fileId)||null})));
  const accounts=(direct.get(charge.id)||[]).filter(f=>!f.leaseId||f.leaseId===charge.leaseId);
  return {charge,accounts,receipts,payments};
 });
}
export function uniqueFileCount(groups,other=[]){
 return new Set([...other.map(f=>f.id),...groups.flatMap(g=>[...g.accounts.map(f=>f.id),...g.receipts.map(r=>r.fileId).filter(Boolean)])]).size;
}

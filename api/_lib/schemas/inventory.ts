import { collection, defineSchema, tenant, reqStr, reqNum, Mixed } from './helpers.js';
export const inventory = {
  inventoryStates: collection('Tenant inventory state (server only)',defineSchema({...tenant,revision:reqNum,rows:{type:[Mixed],required:true}})),
  inventoryEvents: collection('Append-only inventory activity',defineSchema({...tenant,actor:reqStr,action:reqStr,target:reqStr,at:reqStr,note:String,before:Mixed,after:Mixed},[[{companyId:1,at:-1}]])),
  inventoryReceipts: collection('Inventory command idempotency receipts',defineSchema({...tenant,actor:reqStr,fingerprint:reqStr,revision:reqNum,at:reqStr})),
};

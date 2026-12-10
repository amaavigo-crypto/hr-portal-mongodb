import {apiJson} from './apiClient';
import type {Row,Command} from '../../shared/inventoryEngine';
export type InventoryData={rows:Row[];revision:number;access:{manage:boolean;view:boolean;approve:boolean;recover:boolean};people:{uid:string;name:string;active:boolean}[];history:{id:string;actor:string;action:string;target:string;at:string;note:string}[]};
export const inventoryService={list:()=>apiJson<InventoryData>('/api/tenant/inventory-list',{}),command:(command:Command,requestId: string = crypto.randomUUID())=>apiJson('/api/tenant/inventory-command',{command,requestId}),employee:(uid:string)=>apiJson<{assets:Pick<Row,'id'|'name'|'code'|'status'|'condition'|'acknowledgedAt'>[]}>('/api/tenant/inventory-employee',{uid})};

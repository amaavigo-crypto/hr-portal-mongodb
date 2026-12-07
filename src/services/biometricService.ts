import {apiJson} from './apiClient';
export const bio={overview:()=>apiJson<any>('/api/leave/biometric-overview'),directory:()=>apiJson<any>('/api/leave/biometric-directory'),map:(body:unknown)=>apiJson<any>('/api/leave/biometric-map',body),report:(from:string,to:string)=>apiJson<any>('/api/leave/biometric-report?'+new URLSearchParams({from,to}))};

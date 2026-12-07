export const agentIntervals=[5,15,30,60] as const;
export function agentSettings(body:any){
 const label=typeof body?.label==='string'?body.label.trim():'';
 const ip=typeof body?.ip==='string'?body.ip.trim():'';
 const parts=ip.split('.').map(Number);
 const port=Number(body?.port),interval=Number(body?.interval),days=Number(body?.days);
 if(!label||label.length>60||!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip)||parts.some(n=>n>255)||!(parts[0]===10||parts[0]===192&&parts[1]===168||parts[0]===172&&parts[1]>=16&&parts[1]<=31)||!Number.isInteger(port)||port<1||port>65535||!agentIntervals.some(n=>n===interval)||!Number.isInteger(days)||days<1||days>90)throw new Error('Enter a name, private IPv4 address, valid port, interval and history (1–90 days).');
 return {label,ip,port,interval,days};
}
export function validPairCode(v:unknown):v is string{return typeof v==='string'&&/^pair_[a-f0-9]{48}$/.test(v);}
export function validAgentHash(v:unknown):v is string{return typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);}

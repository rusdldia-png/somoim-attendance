export type Row=Record<string,string>;
export type RetentionRule={member_id:string;status:string;inactive_since:string;erase_after:string;date_basis?:string};
export const kstDate=(at=new Date())=>new Date(at.getTime()+9*3600000).toISOString().slice(0,10);
export function addMonths(date:string,months=3){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Invalid retention date');const[y,m,d]=date.split('-').map(Number),end=new Date(Date.UTC(y,m-1+months+1,0)).getUTCDate();return new Date(Date.UTC(y,m-1+months,Math.min(d,end))).toISOString().slice(0,10)}
export function expiredIds(rules:RetentionRule[],at=new Date()){return new Set(rules.filter(r=>r.status==='inactive'&&r.erase_after&&r.erase_after<=kstDate(at)&&(r.date_basis==='user_confirmed_legacy_expired'&&!r.inactive_since||r.inactive_since&&r.erase_after===addMonths(r.inactive_since))).map(r=>r.member_id))}
export function isDisposedRow(row:Row,ids:Set<string>){return[row.member_id,row.local_member_id,row.staff_key,row.operator_id,row.requester_key,row.target].some(value=>value&&ids.has(value.replace(/^(staff|member):/,'')))}
// Remove the actual online records. No placeholder member or individual history remains.
export function redactRows(_type:string,rows:Row[],ids:Set<string>){return rows.filter(row=>!isDisposedRow(row,ids))}
export function withParticipantTotals(sheets:Record<string,Row[]>){
 if(!sheets.events)return sheets;
 const members=new Set((sheets.members||[]).map(row=>row.member_id)),counts=new Map<string,Set<string>>();
 for(const row of sheets.attendance||[])if(row.attendance_status==='attended'&&row.is_deleted!=='1'&&members.has(row.local_member_id)){let ids=counts.get(row.event_id);if(!ids)counts.set(row.event_id,ids=new Set());ids.add(row.local_member_id)}
 return{...sheets,events:sheets.events.map(row=>row.confirmed_count!==undefined&&row.confirmed_count!==''&&Number.isFinite(Number(row.confirmed_count))?row:{...row,confirmed_count:String(counts.get(row.event_id)?.size||0)})};
}
export function redactBody<T extends {sheets?:Record<string,Row[]>}>(body:T,ids:Set<string>):T{if(!body?.sheets||!ids.size)return body;const sheets=withParticipantTotals(body.sheets);return{...body,sheets:Object.fromEntries(Object.entries(sheets).map(([type,rows])=>[type,type==='events'?rows:redactRows(type,rows,ids)]))}}
// Preserve event totals and every remaining member's attendance operands.
export function statisticsSignature(sheets:Record<string,Row[]>,ids=new Set<string>()){sheets=withParticipantTotals(sheets);if(ids.size)sheets=redactBody({sheets},ids).sheets;return JSON.stringify({members:(sheets.members||[]).map(r=>[r.member_id,r.status,r.join_date]),events:(sheets.events||[]).map(r=>[r.event_id,r.event_date,r.event_time,r.is_deleted,r.applicant_count,r.confirmed_count,r.unresolved_count,r.visible_profile_count]),attendance:(sheets.attendance||[]).map(r=>[r.event_id,r.local_member_id,r.attendance_status,r.manual_override,r.post_final_manual_override,r.is_deleted]),exceptions:(sheets.exceptions||[]).map(r=>[r.exception_id,r.local_member_id,r.start_date,r.end_date,r.is_active,r.released_on,r.is_deleted])})}

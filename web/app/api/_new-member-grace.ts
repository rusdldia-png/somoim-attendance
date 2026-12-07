import {readSnapshotRecord} from './_snapshot-store';
type Row=Record<string,string>;
type Body={sheets?:Record<string,Row[]>};
const cache=new Map<string,{until:number;promise:Promise<Body|null>}>();
// Reuse local monthly snapshots; never fetch Google Sheets for this check.
async function history(month:string){
  const hit=cache.get(month);if(hit&&hit.until>Date.now())return hit.promise;
  const promise=readSnapshotRecord(`staff-month-v1:${month}`).then(row=>row?JSON.parse(row.body_json) as Body:null).catch(()=>null);
  if(cache.size>=36)cache.delete(cache.keys().next().value!);
  cache.set(month,{until:Date.now()+30_000,promise});return promise;
}
export async function first14Status(member:Row,body:Body,month:string){
  const join=member.join_date||'',today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  if(member.status!=='active'||!/^\d{4}-\d{2}-\d{2}$/.test(join)||join.slice(0,7)!==month)return 'unknown';
  const date=new Date(join+'T00:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==join)return 'unknown';
  date.setUTCDate(date.getUTCDate()+13);const end=date.toISOString().slice(0,10);
  const [y,m]=month.split('-').map(Number),cutoff=[today,new Date(Date.UTC(y,m,0)).toISOString().slice(0,10)].sort()[0];
  if(join>cutoff)return 'unknown';if(end>=cutoff)return 'grace';
  const events=(body.sheets?.events||[]).filter(e=>e.is_deleted!=='1');
  const firstMonth=events.map(e=>e.event_date?.slice(0,7)).filter(Boolean).sort()[0];
  if(!firstMonth||join.slice(0,7)<firstMonth)return 'unknown';
  const months=[...new Set([join.slice(0,7),end.slice(0,7)])];
  const bodies=await Promise.all(months.map(history));
  if(bodies.some(b=>!Array.isArray(b?.sheets?.attendance)))return 'unknown';
  const ids=new Set(events.filter(e=>e.event_date>=join&&e.event_date<=end).map(e=>e.event_id));
  return bodies.some(b=>b!.sheets!.attendance.some(a=>a.is_deleted!=='1'&&a.local_member_id===member.member_id&&a.attendance_status==='attended'&&ids.has(a.event_id)))?'attended':'zero';
}
export async function withFirst14Status<T extends Body>(body:T,month:string):Promise<T>{
  const members=await Promise.all((body.sheets?.members||[]).map(async m=>({...m,first14_status:await first14Status(m,body,month)})));
  return {...body,sheets:{...body.sheets,members}};
}

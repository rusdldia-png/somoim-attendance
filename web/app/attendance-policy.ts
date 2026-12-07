// Exempt every calendar month touched by the 14-day onboarding period.
export function joiningMonthExempt(join:string,month:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(join))return false;const d=new Date(join+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==join)return false;d.setUTCDate(d.getUTCDate()+13);return join.slice(0,7)<=month&&d.toISOString().slice(0,7)>=month}
export function newMemberBadge(join:string,month:string,today:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(join))return false;
 const date=new Date(join+'T00:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==join)return false;
 date.setUTCDate(date.getUTCDate()+13);
 const [y,m]=month.split('-').map(Number),asOf=[today,new Date(Date.UTC(y,m,0)).toISOString().slice(0,10)].sort()[0];
 return asOf.startsWith(month)&&join<=asOf&&asOf<=date.toISOString().slice(0,10);
}
type ExceptionRow={local_member_id:string;reason_code:string;is_active:string;is_deleted?:string;released_on?:string;start_date:string;end_date?:string};
export function applicableExceptions(rows:readonly ExceptionRow[],id:string,month:string){
 const [y,m]=month.split('-').map(Number),start=month+'-01',end=new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);
 return rows.filter(e=>e.local_member_id===id&&e.is_active==='1'&&e.is_deleted!=='1'&&!e.released_on&&e.start_date<=end&&(!e.end_date||e.end_date>=start));
}
export function attendanceTags(rows:readonly ExceptionRow[],id:string,join:string,month:string,today:string){
 const labels:string[]=applicableExceptions(rows,id,month).map(e=>e.reason_code==='injury'?'부상':e.reason_code==='business_trip'?'출장':'예외');
 if(newMemberBadge(join,month,today))labels.push('신규');
 return [...new Set(labels)];
}

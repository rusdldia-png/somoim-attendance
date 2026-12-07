'use strict';
const {graceEnd,seoulDate,monthBounds}=require('./attendance_policy.cjs');
function first14Status(db,member,month,today=seoulDate()){
  const join=member.join_date||'';
  if(member.activity_status!=='active'||!/^\d{4}-\d{2}-\d{2}$/.test(join)||join.slice(0,7)!==month)return'unknown';
  const parsed=new Date(join+'T00:00:00Z');if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==join)return'unknown';
  const end=graceEnd(join),cutoff=[today,monthBounds(month).end].sort()[0];
  if(join>cutoff)return'unknown';if(end>=cutoff)return'grace';
  const first=db.prepare('SELECT MIN(event_date) d FROM events WHERE COALESCE(is_deleted,0)=0').get()?.d;
  if(!first||join.slice(0,7)<first.slice(0,7))return'unknown';
  const count=db.prepare(`SELECT COUNT(DISTINCT a.event_id) n FROM effective_attendance_records a JOIN events e ON e.event_id=a.event_id WHERE a.local_member_id=? AND a.attendance_status='attended' AND e.event_date BETWEEN ? AND ? AND COALESCE(e.is_deleted,0)=0`).get(member.local_member_id,join,end).n;
  return Number(count)>0?'attended':'zero';
}
module.exports={first14Status};

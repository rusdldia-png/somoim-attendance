type Row=Record<string,string>;
export type OverallStatistics={totalEvents:number;totalParticipants:number;activeCount:number;months:{month:string;count:number}[];places:{label:string;count:number}[];memberRanks:{memberId:string;count:number}[]};

// Same operands as the full-period screen, counted once rather than once per member/event.
export function overallStatistics(sheets:Record<string,Row[]>):OverallStatistics{
 const members=sheets.members||[],events=(sheets.events||[]).filter(e=>e.is_deleted!=='1'),memberMap=new Map(members.map(m=>[m.member_id,m])),eventMap=new Map(events.map(e=>[e.event_id,e]));
 const counts=new Map<string,number>(),participants=new Map<string,Set<string>>(),months=new Map<string,number>(),places=new Map<string,number>();
 for(const row of sheets.attendance||[]){
  if(row.is_deleted==='1'||row.attendance_status!=='attended')continue;
  const event=eventMap.get(row.event_id),member=memberMap.get(row.local_member_id);if(!event||!member)continue;
  let ids=participants.get(row.event_id);if(!ids)participants.set(row.event_id,ids=new Set());ids.add(row.local_member_id);
  if(!member.join_date||event.event_date>=member.join_date)counts.set(member.member_id,(counts.get(member.member_id)||0)+1);
 }
 let totalParticipants=0;
 for(const event of events){
  const count=Number(event.confirmed_count),month=event.event_date.slice(0,7),place=event.canonical_place||event.raw_place||'장소 미정';
  totalParticipants+=event.confirmed_count!==undefined&&event.confirmed_count!==''&&Number.isFinite(count)?count:participants.get(event.event_id)?.size||0;
  months.set(month,(months.get(month)||0)+1);places.set(place,(places.get(place)||0)+1);
 }
 const active=members.filter(m=>m.status==='active');
 return{totalEvents:events.length,totalParticipants,activeCount:active.length,months:[...months].sort(([a],[b])=>a.localeCompare(b)).slice(-12).map(([month,count])=>({month,count})),places:[...places].map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label)).slice(0,5),memberRanks:active.map(m=>({memberId:m.member_id,count:counts.get(m.member_id)||0})).sort((a,b)=>b.count-a.count).slice(0,5)};
}

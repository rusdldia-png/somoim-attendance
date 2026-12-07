export type DeltaRow=Record<string,string>;
export type DeltaSnapshot={version:string;synced_at:string;checked_at:string;source:string;sheets:Record<string,DeltaRow[]>};

const keys:Record<string,string[]>={members:['member_id'],profiles:['profile_id'],events:['event_id'],attendance:['event_id','local_member_id'],exceptions:['exception_id']};
const monthPattern=/^20\d{2}-(0[1-9]|1[0-2])$/;

export function deltaRowKey(type:string,row:DeltaRow){return(keys[type]||[]).map(key=>row[key]||'').join('|')}

export function mergeDeltaRows(type:string,current:DeltaRow[],changes:DeltaRow[]){
  const map=new Map(current.map(row=>[deltaRowKey(type,row),row]));
  for(const row of changes){const key=deltaRowKey(type,row);if(row.is_deleted==='1')map.delete(key);else map.set(key,row)}
  return[...map.values()];
}

export function mergeStaffSnapshot(current:DeltaSnapshot,changes:Record<string,DeltaRow[]>,version:string,stamp:string):DeltaSnapshot{
  const sheets={...current.sheets};
  for(const type of Object.keys(changes))if(changes[type]?.length)sheets[type]=mergeDeltaRows(type,sheets[type]||[],changes[type]);
  return{...current,version,synced_at:stamp,checked_at:new Date().toISOString(),source:'main_incremental_sync',sheets};
}

export function buildMonthSnapshot(body:DeltaSnapshot,month:string,version:string,stamp:string):DeltaSnapshot{
  const eventIds=new Set((body.sheets.events||[]).filter(row=>row.is_deleted!=='1'&&row.event_date?.startsWith(month)).map(row=>row.event_id));
  return{...body,version,synced_at:stamp,checked_at:new Date().toISOString(),source:'server_snapshot_monthly',sheets:{...body.sheets,attendance:(body.sheets.attendance||[]).filter(row=>row.is_deleted!=='1'&&eventIds.has(row.event_id))}};
}

export function mergeMonthSnapshot(current:DeltaSnapshot,month:string,changes:Record<string,DeltaRow[]>,version:string,stamp:string){
  return buildMonthSnapshot(mergeStaffSnapshot(current,changes,version,stamp),month,version,stamp);
}

export function affectedDeltaMonths(before:DeltaSnapshot,after:DeltaSnapshot,changes:Record<string,DeltaRow[]>){
  const months=new Set<string>(),eventIds=new Set<string>();
  for(const row of changes.events||[]){eventIds.add(row.event_id);for(const candidate of [row.event_date?.slice(0,7)])if(candidate&&monthPattern.test(candidate))months.add(candidate)}
  for(const row of changes.attendance||[])eventIds.add(row.event_id);
  for(const snapshot of [before,after])for(const row of snapshot.sheets.events||[])if(eventIds.has(row.event_id)){const month=row.event_date?.slice(0,7);if(month&&monthPattern.test(month))months.add(month)}
  return months;
}

import {ensureCentralSnapshotDb} from './_snapshot-store';
import type {CentralBody} from './_central-data';
import{sanitizeSnapshot,disposedMemberIds,queueRetentionSweep}from'./_remote-privacy';
import{redactBody}from'../privacy-retention-domain';

// These are read projections only. The original snapshots and audit fields stay intact.
const staffFields={
 members:['member_id','real_name','app_id','aliases','status','birthday','join_date','memo','phone_number'],
 events:['event_id','event_date','event_time','title','raw_place','canonical_place','source','participant_capture_status','is_deleted','applicant_count','confirmed_count','unresolved_count','visible_profile_count','web_unexposed_count','participant_count_updated_at'],
 attendance:['event_id','local_member_id','attendance_status','source','is_deleted'],
 exceptions:['exception_id','local_member_id','reason_code','reason_text','start_date','end_date','is_active','is_deleted','released_on','release_reason'],
 profiles:['member_id','drive_file_id','representative','active','updated_at'],
};
const participantFields={members:['member_id','real_name','app_id','is_deleted'],events:['event_id','is_deleted'],attendance:['event_id','local_member_id','attendance_status','is_deleted'],profiles:staffFields.profiles};

function projection(fields:Record<string,string[]>,eventOnly=false,statistics=false){
 const sheets=Object.entries(fields).map(([sheet,columns])=>{
  const object=columns.map(column=>`'${column}',COALESCE(json_extract(value,'$.${column}'),'')`).join(',');
  const filter=statistics&&sheet==='attendance'?" WHERE json_extract(value,'$.attendance_status')='attended' AND COALESCE(json_extract(value,'$.is_deleted'),'')!='1'":eventOnly&&(sheet==='events'||sheet==='attendance')?" WHERE json_extract(value,'$.event_id')=?":'';
  return `'${sheet}',json((SELECT json_group_array(json_object(${object})) FROM json_each(body_json,'$.sheets.${sheet}')${filter}))`;
 }).join(',');
 return `json_object('version',json_extract(body_json,'$.version'),'synced_at',json_extract(body_json,'$.synced_at'),'checked_at',json_extract(body_json,'$.checked_at'),'source',json_extract(body_json,'$.source'),'sheets',json_object(${sheets}))`;
}
const staffProjection=projection(staffFields),participantProjection=projection(participantFields,true),profileProjection=projection({profiles:staffFields.profiles});
const statisticsProjection=projection({members:staffFields.members,events:['event_id','event_date','canonical_place','raw_place','confirmed_count','is_deleted'],attendance:['event_id','local_member_id','attendance_status','is_deleted'],profiles:staffFields.profiles},false,true);
// Keep the existing 30-second source-data reuse after narrowing the SQL result.
// Access policy is still read separately for every public response.
const participantCache=new Map<string,{until:number;body:CentralBody}>();

export async function readPublicViewerEvent(eventId:string):Promise<{event_date:string}|null>{
 const db=await ensureCentralSnapshotDb();if(!db)return null;
 return db.prepare("SELECT json_extract(e.value,'$.event_date') AS event_date FROM central_data_snapshots s,json_each(s.body_json,'$.sheets.events') e WHERE s.cache_key='public-central-v1' AND json_extract(e.value,'$.event_id')=? AND COALESCE(json_extract(e.value,'$.is_deleted'),'')!='1' LIMIT 1").bind(eventId).first<{event_date:string}>();
}

export async function readStaffViewerSnapshot(cacheKey:string,statistics=false):Promise<CentralBody|null>{
 const db=await ensureCentralSnapshotDb();if(!db)return null;
 const [row,disposed]=await Promise.all([db.prepare(`SELECT ${statistics?statisticsProjection:staffProjection} AS body_json,(SELECT ${profileProjection} FROM central_data_snapshots WHERE cache_key='staff-profiles-v1') AS profiles_json FROM central_data_snapshots WHERE cache_key=?`).bind(cacheKey).first<{body_json:string;profiles_json:string|null}>(),disposedMemberIds()]);
 queueRetentionSweep();return row?redactBody(mergeCurrentProfiles(JSON.parse(row.body_json),row.profiles_json?JSON.parse(row.profiles_json):null),disposed):null;
}
function mergeCurrentProfiles(body:CentralBody,linked:CentralBody|null):CentralBody{if(!linked)return body;return{...body,version:`${body.version.split(":profiles:")[0]}:profiles:${linked.version}`,sheets:{...body.sheets,profiles:projectStaffBody(linked).sheets.profiles}}}
export async function withCurrentProfiles(body:CentralBody):Promise<CentralBody>{
 const db=await ensureCentralSnapshotDb();if(!db)return sanitizeSnapshot(body);
 const [stored,disposed]=await Promise.all([db.prepare(`SELECT ${profileProjection} AS body_json FROM central_data_snapshots WHERE cache_key='staff-profiles-v1'`).first<{body_json:string}>(),disposedMemberIds()]);
 queueRetentionSweep();return redactBody(mergeCurrentProfiles(body,stored?JSON.parse(stored.body_json):null),disposed);
}
export async function readParticipantViewerSnapshot(month:string,eventId:string):Promise<CentralBody|null>{
 const key=`${month}:${eventId}`,hit=participantCache.get(key);if(hit&&hit.until>Date.now())return sanitizeSnapshot(hit.body);
 const db=await ensureCentralSnapshotDb();if(!db)return null;
 const row=await db.prepare(`SELECT ${participantProjection} AS body_json FROM central_data_snapshots WHERE cache_key=?`).bind(eventId,eventId,`staff-month-v1:${month}`).first<{body_json:string}>();
 if(!row)return null;
 const body=await sanitizeSnapshot(JSON.parse(row.body_json) as CentralBody);queueRetentionSweep();
 participantCache.delete(key);participantCache.set(key,{until:Date.now()+30_000,body});
 while(participantCache.size>32)participantCache.delete(participantCache.keys().next().value!);
 return body;
}
export async function readLatestProfileSnapshot():Promise<CentralBody|null>{
 const db=await ensureCentralSnapshotDb();if(!db)return null;
 const row=await db.prepare(`SELECT ${profileProjection} AS body_json FROM central_data_snapshots WHERE cache_key='staff-profiles-v1' OR cache_key LIKE 'staff-month-v1:%' ORDER BY CASE WHEN cache_key='staff-profiles-v1' THEN 0 ELSE 1 END,updated_at DESC LIMIT 1`).first<{body_json:string}>();
 return row?sanitizeSnapshot(JSON.parse(row.body_json)):null;
}

export function projectStaffBody(body:CentralBody):CentralBody{
 return {version:body.version,synced_at:body.synced_at,checked_at:body.checked_at,source:body.source,sheets:Object.fromEntries(Object.entries(staffFields).map(([sheet,columns])=>[sheet,(body.sheets[sheet]||[]).map(row=>Object.fromEntries(columns.map(column=>[column,row[column]??''])))]))};
}

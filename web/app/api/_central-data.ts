import {readCentralSheets,readSyncInfo} from './_central-sheet';
import{sanitizeSnapshot,queueRetentionSweep}from'./_remote-privacy';
import{ensureCentralSnapshotDb,readSnapshotRecord,upsertSnapshotRecord}from'./_snapshot-store';
import{withParticipantTotals}from'../privacy-retention-domain';

const names=['members','events','attendance','exceptions','profiles'];
type SheetRows=Record<string,Record<string,string>[]>;
type SyncRow={entity_type?:string;data_version?:string;last_updated_at?:string;row_count?:string};
export type CentralBody={version:string;synced_at:string;checked_at:string;source:string;sheets:SheetRows};
type PublicBody={version:string;synced_at:string;checked_at:string;source:string;sheets:{events:Record<string,string>[]}};
let cached:{expires:number;body:CentralBody;versions:Record<string,string>}|null=null;
let staffRefreshPromise:Promise<{body:CentralBody;changed:string[]}>|null=null;
let publicCached:{expires:number;body:PublicBody;eventVersion:string}|null=null;
let publicRefreshPromise:Promise<typeof publicCached>|null=null;
async function readSnapshot(){
  try{
    const row=await readSnapshotRecord('staff-central-v1');
    if(!row)return null;
    const body=JSON.parse(row.body_json) as CentralBody,versions=JSON.parse(row.versions_json) as Record<string,string>;
    if(!body?.sheets||names.some(name=>!Array.isArray(body.sheets[name])))return null;
    return{body,versions};
  }catch(error){console.error('central snapshot read failed',error);return null}
}
async function readPublicSnapshot(){
  try{
    const db=await ensureCentralSnapshotDb();if(!db)return null;
    queueRetentionSweep();
    const row=await db.prepare("SELECT body_json,versions_json FROM central_data_snapshots WHERE cache_key='public-central-v1'").first<{body_json:string;versions_json:string}>();
    if(!row)return null;
    const parsed=JSON.parse(row.body_json) as PublicBody,eventVersion=String((JSON.parse(row.versions_json) as Record<string,string>).events||parsed.version);
    if(!Array.isArray(parsed?.sheets?.events))return null;
    // This schedule has no member records. Enforce the same public whitelist
    // directly, without reading the unrelated member-retention rules first.
    // Preserve the existing zero-total normalization for older schedule snapshots.
    const body={...parsed,sheets:{events:publicEvents(withParticipantTotals({events:parsed.sheets.events}).events)}};
    return{body,eventVersion};
  }catch(error){console.error('public central snapshot read failed',error);return null}
}
async function savePublicSnapshot(body:PublicBody,eventVersion:string){
  try{
    await upsertSnapshotRecord('public-central-v1',body,{events:eventVersion},body.synced_at);
  }catch(error){console.error('public central snapshot save failed',error)}
}
async function saveSnapshot(body:CentralBody,versions:Record<string,string>){
  try{
    const stamp=new Date().toISOString();
    await upsertSnapshotRecord('staff-central-v1',body,versions,body.synced_at);
    const eventVersion=String(versions.events||body.version),publicBody:PublicBody={version:eventVersion,synced_at:body.synced_at,checked_at:stamp,source:'server_snapshot_public',sheets:{events:publicEvents(body.sheets.events||[])}};
    await savePublicSnapshot(publicBody,eventVersion);
  }catch(error){console.error('central snapshot save failed',error)}
}

function serveSnapshot(snapshot:{body:CentralBody;versions:Record<string,string>}){
  const stamp=new Date().toISOString(),body={...snapshot.body,checked_at:stamp,source:'server_snapshot'};
  cached={expires:Date.now()+15_000,body,versions:snapshot.versions};
  return{body,changed:[] as string[],stale:true};
}

async function readStaffCentralDataRaw(refresh=false){
  const now=Date.now();
  // Normal page loads must never wait for Google. Serve the latest server
  // snapshot immediately; an explicit refresh is the only blocking refresh.
  if(!refresh&&cached)return{body:{...cached.body,checked_at:new Date(now).toISOString()},changed:[] as string[],stale:cached.expires<=now};
  if(!refresh){const snapshot=await readSnapshot();if(snapshot)return serveSnapshot(snapshot)}
  if(refresh&&!cached){const snapshot=await readSnapshot();if(snapshot)cached={expires:0,body:snapshot.body,versions:snapshot.versions}}
  if(staffRefreshPromise)return staffRefreshPromise;
  staffRefreshPromise=(async()=>{
    try{
      let info:Record<string,SyncRow>={};
      try{info=await readSyncInfo() as Record<string,SyncRow>}catch{/* 구형 중앙 시트 호환 */}
      const versions=Object.fromEntries(names.map(name=>[name,String(info[name]?.data_version||'')]));
      const changed=!cached?names:names.filter(name=>versions[name]!==cached?.versions[name]);
      let sheets:SheetRows=cached?{...cached.body.sheets}:Object.create(null);
      if(changed.length){const fresh=await readCentralSheets(changed);sheets={...sheets,...fresh}}
      if(!cached&&names.some(name=>!sheets[name]))sheets=await readCentralSheets(names);
      const stamp=new Date().toISOString(),version=names.map(name=>versions[name]).filter(Boolean).sort().at(-1)||cached?.body.version||String(now);
      const body={version,synced_at:changed.length?stamp:(cached?.body.synced_at||stamp),checked_at:stamp,source:'google_sheets_drive',sheets};
      cached={expires:Date.now()+15_000,body,versions};
      await saveSnapshot(body,versions);
      return{body,changed,stale:false};
    }catch(error){
      if(cached)return{body:{...cached.body,checked_at:new Date().toISOString(),source:'memory_snapshot_fallback'},changed:[] as string[],stale:true};
      const snapshot=await readSnapshot();if(snapshot)return serveSnapshot(snapshot);
      throw error;
    }
  })().finally(()=>{staffRefreshPromise=null});
  return staffRefreshPromise;
}

function publicEvents(rows:Record<string,string>[]){return rows.filter(row=>row.is_deleted!=='1').map(row=>({
  event_id:row.event_id||'',event_date:row.event_date||'',event_time:row.event_time||'',canonical_place:row.canonical_place||row.raw_place||'',
  participant_capture_status:row.participant_capture_status||'temporary',applicant_count:row.applicant_count||'',confirmed_count:row.confirmed_count||'',
  unresolved_count:row.unresolved_count||'',visible_profile_count:row.visible_profile_count||''
}))}

export async function readPublicCentralData(refresh=false){
  if(!refresh&&publicCached&&publicCached.expires>Date.now())return publicCached.body;
  // Public requests use the already-sanitized projection of the server
  // snapshot. This keeps reloads fast and avoids tying a response to Google.
  if(!refresh){const publicSnapshot=await readPublicSnapshot();if(publicSnapshot){const body={...publicSnapshot.body,checked_at:new Date().toISOString()};publicCached={expires:Date.now()+30_000,body,eventVersion:publicSnapshot.eventVersion};return body}const snapshot=await readSnapshot();if(snapshot){const stamp=new Date().toISOString(),eventVersion=String(snapshot.versions.events||snapshot.body.version),body:PublicBody={version:eventVersion,synced_at:snapshot.body.synced_at,checked_at:stamp,source:'server_snapshot_public',sheets:{events:publicEvents(snapshot.body.sheets.events||[])}};publicCached={expires:Date.now()+30_000,body,eventVersion};await savePublicSnapshot(body,eventVersion);return body}}
  if(!publicRefreshPromise)publicRefreshPromise=(async()=>{
    let eventVersion='';
    try{const info=await readSyncInfo() as Record<string,SyncRow>;eventVersion=String(info.events?.data_version||'')}catch{/* 구형 중앙 시트 호환 */}
    let events=publicCached?.body.sheets.events;
    if(!events||!eventVersion||eventVersion!==publicCached?.eventVersion){
      const sheets=await readCentralSheets(['events']);
      // Event titles and raw source text can contain names, so the public response
      // is projected to the minimum schedule fields on the server.
      events=publicEvents(sheets.events||[]);
    }
    const stamp=new Date().toISOString(),syncedAt=eventVersion===publicCached?.eventVersion?(publicCached?.body.synced_at||stamp):stamp;
    const body={version:eventVersion||stamp,synced_at:syncedAt,checked_at:stamp,source:'public_schedule',sheets:{events:events||[]}};
    publicCached={expires:Date.now()+30_000,body,eventVersion};
    await savePublicSnapshot(body,eventVersion||body.version);
    return publicCached;
  })().finally(()=>{publicRefreshPromise=null});
  return (await publicRefreshPromise)!.body;
}

export async function readStaffCentralData(refresh=false){const result=await readStaffCentralDataRaw(refresh);return{...result,body:await sanitizeSnapshot(result.body)}}

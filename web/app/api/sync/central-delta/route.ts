import{ensureCentralSnapshotDb,readSnapshotRecord,upsertSnapshotRecord}from'../../_snapshot-store';
import{sanitizeSnapshot,disposedMemberIds}from'../../_remote-privacy';
import{redactRows}from'../../../privacy-retention-domain';
import {verifyMainSyncToken} from '../../_staff-session';
import{affectedDeltaMonths,buildMonthSnapshot,mergeDeltaRows,mergeMonthSnapshot,mergeStaffSnapshot,type DeltaRow,type DeltaSnapshot}from'../../../central-delta-domain';

type Row=DeltaRow;
type DeltaBody={version?:string;synced_at?:string;changes?:Record<string,unknown[]>;materialize_months?:boolean|string[]};
type Snapshot=DeltaSnapshot;
const columns:Record<string,string[]>={
  profiles:['profile_id','member_id','drive_file_id','representative','active','created_at','updated_at'],
  members:['member_id','real_name','app_id','aliases','status','birthday','join_date','memo','created_at','updated_at'],
  events:['event_id','event_date','event_time','title','raw_place','canonical_place','source','source_key','web_event_id','match_status','notes','manual_override','participant_capture_status','final_capture_batch_id','participant_finalized_at','applicant_count','confirmed_count','unresolved_count','visible_profile_count','web_unexposed_count','participant_count_updated_at','created_at','updated_at','is_deleted'],
  attendance:['event_id','local_member_id','attendance_status','source','raw_value','manual_override','post_final_manual_override','final_capture_batch_id','updated_at','is_deleted'],
  exceptions:['exception_id','local_member_id','reason_code','reason_text','start_date','end_date','is_active','released_on','release_reason','created_at','updated_at','is_deleted']
};
const keys:Record<string,string[]>={members:['member_id'],profiles:['profile_id'],events:['event_id'],attendance:['event_id','local_member_id'],exceptions:['exception_id']};

function cleanRows(type:string,input:unknown[]){
  if(!columns[type])throw new Error('지원하지 않는 변경 종류입니다.');
  return input.map(value=>{if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('변경 행 형식이 올바르지 않습니다.');const source=value as Record<string,unknown>,row:Row={};for(const column of columns[type])row[column]=String(source[column]??'').slice(0,5000);if(keys[type].some(key=>!row[key]))throw new Error('변경 행의 고유 ID가 없습니다.');return row});
}
function merge(type:string,current:Row[],changes:Row[]){return mergeDeltaRows(type,current,changes)}
function publicEvent(row:Row):Row{return{event_id:row.event_id||'',event_date:row.event_date||'',event_time:row.event_time||'',canonical_place:row.canonical_place||row.raw_place||'',participant_capture_status:row.participant_capture_status||'temporary',applicant_count:row.applicant_count||'',confirmed_count:row.confirmed_count||'',unresolved_count:row.unresolved_count||'',visible_profile_count:row.visible_profile_count||'',is_deleted:row.is_deleted||'0'}}
function monthSnapshot(body:Snapshot,month:string,version:string,stamp:string):Snapshot{return buildMonthSnapshot(body,month,version,stamp)}

export async function POST(request:Request){
  if(!await verifyMainSyncToken(request.headers.get('x-main-sync-token')||''))return Response.json({error:'기본 프로그램 인증에 실패했습니다.'},{status:403,headers:{'cache-control':'no-store'}});
  let stage='request';
  try{
    stage='validate-request';
    const length=Number(request.headers.get('content-length')||0);if(length>2_000_000)return Response.json({error:'변경분이 너무 큽니다.'},{status:413});
    const body=await request.json() as DeltaBody,version=String(body.version||'').slice(0,100),stamp=String(body.synced_at||new Date().toISOString()).slice(0,100);
    if(!version||(!body.materialize_months&&(!body.changes||typeof body.changes!=='object')))return Response.json({error:'변경분 형식이 올바르지 않습니다.'},{status:400});
    const changes:Record<string,Row[]>={members:[],profiles:[],events:[],attendance:[],exceptions:[]};let count=0;
    for(const type of Object.keys(changes)){const input=body.changes?.[type]||[];if(!Array.isArray(input))return Response.json({error:'변경분 형식이 올바르지 않습니다.'},{status:400});changes[type]=cleanRows(type,input);count+=changes[type].length}
    if((count<1&&!body.materialize_months)||count>750)return Response.json({error:'변경 행 수를 확인해주세요.'},{status:400});
    const disposed=await disposedMemberIds();for(const type of Object.keys(changes))changes[type]=redactRows(type,changes[type],disposed);
    stage='open-database';const db=await ensureCentralSnapshotDb();if(!db)throw new Error('캐시 데이터베이스가 없습니다.');
    let materialized=0;
    type StoredSnapshot={cache_key:string;body_json:string;versions_json:string;updated_at:string};
    type StoredSnapshotMeta={cache_key:string;versions_json:string;updated_at:string};
    // D1 returns every selected JSON value in one result. Loading the full snapshot
    // and every monthly snapshot together can exceed that aggregate result limit
    // before the delta is applied. Read the full body once, list month metadata only,
    // and load each monthly body separately when it actually needs an update.
    stage='read-full-metadata';const fullStored=await db.prepare("SELECT cache_key,body_json,versions_json,updated_at FROM central_data_snapshots WHERE cache_key='staff-central-v1'").first<StoredSnapshot>();
    stage='list-months';const monthlyResult=await db.prepare("SELECT cache_key,versions_json,updated_at FROM central_data_snapshots WHERE cache_key LIKE 'staff-month-v1:%'").all<StoredSnapshotMeta>(),monthlyRows=monthlyResult.results||[],knownMonths=new Set(monthlyRows.map(row=>row.cache_key.slice('staff-month-v1:'.length))),latestMonthly=[...monthlyRows].sort((a,b)=>(b.updated_at||'').localeCompare(a.updated_at||''))[0];
    let latestMonthlyBody:Snapshot|null=null;
    if(latestMonthly){stage='read-latest-month';const stored=await db.prepare('SELECT body_json FROM central_data_snapshots WHERE cache_key=?').bind(latestMonthly.cache_key).first<{body_json:string}>();if(stored)latestMonthlyBody=JSON.parse(stored.body_json) as Snapshot}
    const beforeFull=fullStored?await sanitizeSnapshot(JSON.parse(fullStored.body_json) as Snapshot):latestMonthlyBody?await sanitizeSnapshot(latestMonthlyBody):null;
    if(!beforeFull)throw new Error('기준 스냅샷이 없습니다.');
    stage='merge-base';
    const full=mergeStaffSnapshot(beforeFull,changes,version,stamp),affectedMonths=affectedDeltaMonths(beforeFull,full,changes);
    // Profile links must survive a deferred large full-snapshot write and a
    // later monthly rebuild from that older full snapshot.
    if(changes.profiles.length){
      stage='write-profiles';
      const stored=await readSnapshotRecord('staff-profiles-v1');
      const previous=stored?JSON.parse(stored.body_json) as Snapshot:beforeFull;
      const linked=mergeDeltaRows('profiles',previous.sheets.profiles||[],changes.profiles);
      await upsertSnapshotRecord('staff-profiles-v1',{version,synced_at:stamp,checked_at:stamp,source:'main_profile_sync',sheets:{profiles:linked}},{profiles:version},stamp);
    }
    const existingMemberIds=new Set((beforeFull.sheets.members||[]).map(row=>row.member_id)),hasExistingMemberChange=changes.members.some(row=>existingMemberIds.has(row.member_id)||row.is_deleted==='1');
    const memberChangesForMonth=(month:string)=>changes.members.filter(row=>{if(existingMemberIds.has(row.member_id)||row.is_deleted==='1')return true;const joined=String(row.join_date||'').slice(0,7);return!/^20\d{2}-(0[1-9]|1[0-2])$/.test(joined)||joined<=month});
    const available=[...new Set((full.sheets.events||[]).map(row=>String(row.event_date||'').slice(0,7)).filter(month=>/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)))].sort().slice(-12),requested=body.materialize_months?(Array.isArray(body.materialize_months)?[...new Set(body.materialize_months.map(String).filter(month=>available.includes(month)))].slice(0,3):available.slice(-3)):[];
    for(const month of requested)affectedMonths.add(month);
    const requestedMonths=new Set(requested);
    let fullUpdate:D1PreparedStatement|null=null,savedSnapshots=0;
    if(changes.events.length){
      stage='read-public';
      const stored=await db.prepare("SELECT cache_key,body_json,versions_json,updated_at FROM central_data_snapshots WHERE cache_key='public-central-v1'").first<StoredSnapshot>();
      if(stored){
        const parsed=JSON.parse(stored.body_json) as Snapshot;
        if(parsed?.sheets){
          parsed.sheets.events=merge('events',parsed.sheets.events||[],changes.events.map(publicEvent));
          parsed.version=version;parsed.synced_at=stamp;parsed.checked_at=new Date().toISOString();parsed.source='main_incremental_sync';
          const versions=JSON.parse(stored.versions_json||'{}') as Record<string,string>;versions.events=version;
          stage='write-public';await db.prepare('UPDATE central_data_snapshots SET body_json=?,versions_json=?,synced_at=?,updated_at=? WHERE cache_key=?').bind(JSON.stringify(parsed),JSON.stringify(versions),stamp,new Date().toISOString(),stored.cache_key).run();savedSnapshots++;
        }
      }
    }
    const orderedMonthly=[...monthlyRows].sort((a,b)=>b.cache_key.localeCompare(a.cache_key));
    // Keep each JSON body in its own D1 result while overlapping at most three
    // independent months. Await every started write before reporting a failure.
    for(let offset=0;offset<orderedMonthly.length;offset+=3){
      const chunk=orderedMonthly.slice(offset,offset+3),outcomes=await Promise.allSettled(chunk.map(async storedMeta=>{
      const month=storedMeta.cache_key.slice('staff-month-v1:'.length),monthMembers=memberChangesForMonth(month),isAffected=requestedMonths.has(month)||affectedMonths.has(month),hasGlobalChanges=hasExistingMemberChange||Boolean(monthMembers.length)||Boolean(changes.exceptions.length)||Boolean(changes.profiles.length);
      if(!isAffected&&!hasGlobalChanges)return;
      const monthChanges={members:monthMembers,profiles:changes.profiles,events:isAffected?changes.events:[],attendance:isAffected?changes.attendance:[],exceptions:changes.exceptions};
      stage=`read-month:${month}`;const storedBody=await db.prepare('SELECT body_json FROM central_data_snapshots WHERE cache_key=?').bind(storedMeta.cache_key).first<{body_json:string}>();
      if(!storedBody)return;
      const parsed=await sanitizeSnapshot(JSON.parse(storedBody.body_json) as Snapshot);
      if(!parsed?.sheets)return;
      if(requestedMonths.has(month)){Object.assign(parsed,fullStored?monthSnapshot(full,month,version,stamp):mergeMonthSnapshot(parsed,month,monthChanges,version,stamp));materialized++}
      else Object.assign(parsed,mergeMonthSnapshot(parsed,month,monthChanges,version,stamp));
      parsed.version=version;parsed.synced_at=stamp;parsed.checked_at=new Date().toISOString();parsed.source='main_incremental_sync';
      const versions=JSON.parse(storedMeta.versions_json||'{}') as Record<string,string>;for(const type of Object.keys(changes))if(changes[type].length)versions[type]=version;
      stage=`write-month:${month}`;await db.prepare('UPDATE central_data_snapshots SET body_json=?,versions_json=?,synced_at=?,updated_at=? WHERE cache_key=?').bind(JSON.stringify(parsed),JSON.stringify(versions),stamp,new Date().toISOString(),storedMeta.cache_key).run();savedSnapshots++;
      }));
      const failed=outcomes.findIndex(outcome=>outcome.status==='rejected');
      if(failed>=0){stage=`update-month:${chunk[failed].cache_key.slice('staff-month-v1:'.length)}`;throw(outcomes[failed] as PromiseRejectedResult).reason;}
    }
    const nextVersions=JSON.parse(fullStored?.versions_json||latestMonthly?.versions_json||'{}') as Record<string,string>;for(const type of Object.keys(changes))if(changes[type].length)nextVersions[type]=version;
    const missingMonths=[...affectedMonths].filter(month=>!knownMonths.has(month)&&available.includes(month));
    for(const month of missingMonths){const base=latestMonthlyBody||beforeFull,monthly=mergeMonthSnapshot(base,month,changes,version,stamp);stage=`write-new-month:${month}`;await db.prepare(`INSERT INTO central_data_snapshots(cache_key,body_json,versions_json,synced_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET body_json=excluded.body_json,versions_json=excluded.versions_json,synced_at=excluded.synced_at,updated_at=excluded.updated_at`).bind(`staff-month-v1:${month}`,JSON.stringify(monthly),JSON.stringify(nextVersions),stamp,new Date().toISOString()).run();materialized++;savedSnapshots++}
    if(fullStored){const fullForStorage={...full,version,synced_at:stamp,checked_at:new Date().toISOString(),source:'main_incremental_sync'};fullUpdate=db.prepare('UPDATE central_data_snapshots SET body_json=?,versions_json=?,synced_at=?,updated_at=? WHERE cache_key=?').bind(JSON.stringify(fullForStorage),JSON.stringify(nextVersions),stamp,new Date().toISOString(),fullStored.cache_key)}
    let fullSnapshotUpdated=true;
    if(fullUpdate)try{stage='write-full';await fullUpdate.run();savedSnapshots++}catch(error){fullSnapshotUpdated=false;console.warn('full central snapshot delta deferred; monthly snapshots were updated',error)}
    return Response.json({ok:true,changed:count,snapshots:savedSnapshots,materialized_months:materialized,full_snapshot_updated:fullSnapshotUpdated},{headers:{'cache-control':'no-store'}});
  }catch(error){console.error('central delta sync failed',{stage,error});return Response.json({error:'웹뷰 변경분 반영에 실패했습니다.',stage},{status:500,headers:{'cache-control':'no-store'}})}
}

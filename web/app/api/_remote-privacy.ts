import{env,waitUntil}from'cloudflare:workers';
import{expiredIds,redactBody,type RetentionRule,type Row}from'../privacy-retention-domain';
import{initialRetiredIds}from'../retired-member-ledger';

type StoredRule=RetentionRule&{erased_at?:string;updated_at?:string};
const runtime=()=>env as unknown as{DB:D1Database;PROFILE_IMAGES:R2Bucket};
let sweep:Promise<unknown>|null=null,nextSweep=0;
export async function initializeRetention(){const db=runtime().DB;await db.batch([
 db.prepare(`CREATE TABLE IF NOT EXISTS member_retention_rules(member_id TEXT PRIMARY KEY,status TEXT NOT NULL,inactive_since TEXT NOT NULL DEFAULT '',erase_after TEXT NOT NULL DEFAULT '',date_basis TEXT NOT NULL DEFAULT '',erased_at TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL)`),
 db.prepare('CREATE TABLE IF NOT EXISTS privacy_disposed_assets(file_id TEXT PRIMARY KEY,member_id TEXT NOT NULL,disposed_at TEXT NOT NULL)')]);return db}
export async function retentionRules():Promise<StoredRule[]>{try{return(await runtime().DB.prepare('SELECT * FROM member_retention_rules').all<StoredRule>()).results||[]}catch{return[]}}
export async function disposedMemberIds(){const rules=await retentionRules(),ids=expiredIds(rules);for(const id of initialRetiredIds)if(!rules.some(r=>r.member_id===id&&r.status==='active'))ids.add(id);return ids}
export async function sanitizeSnapshot<T extends {sheets?:Record<string,Row[]>}>(body:T):Promise<T>{return redactBody(body,await disposedMemberIds())}
export function sanitizeSnapshotRecord<T extends {body_json:string}>(record:T):Promise<T>;
export function sanitizeSnapshotRecord<T extends {body_json:string}>(record:T|null):Promise<T|null>;
export async function sanitizeSnapshotRecord<T extends {body_json:string}>(record:T|null):Promise<T|null>{if(!record)return record;const body=JSON.parse(record.body_json);return body?.sheets?{...record,body_json:JSON.stringify(await sanitizeSnapshot(body))}:record}
export async function assetDisposed(fileId:string){const db=runtime().DB;try{if(await db.prepare('SELECT 1 FROM privacy_disposed_assets WHERE file_id=?').bind(fileId).first())return true}catch{}
 const ids=await disposedMemberIds();if(!ids.size)return false;const rows=await db.prepare("SELECT DISTINCT json_extract(p.value,'$.member_id') member_id FROM central_data_snapshots s,json_each(s.body_json,'$.sheets.profiles') p WHERE json_extract(p.value,'$.drive_file_id')=?").bind(fileId).all<{member_id:string}>();return(rows.results||[]).some(r=>ids.has(r.member_id))&&!(rows.results||[]).some(r=>!ids.has(r.member_id));
}
export function queueRetentionSweep(){if(sweep||Date.now()<nextSweep)return;nextSweep=Date.now()+60*60*1000;waitUntil((async()=>{const rules=await retentionRules(),ids=expiredIds(rules);if(!rules.some(row=>ids.has(row.member_id)&&!row.erased_at))return{ok:true,skipped:true};return runRetentionSweep()})().catch(error=>{console.error('retention sweep failed',error);return{ok:false}}))}
export function runRetentionSweep(extraAssets:{file_id:string;member_id:string}[]=[]):Promise<{ok:boolean;erased:number;snapshots:number;assets:number;sheet_cells:number;remaining_records?:number}>{if(sweep)return sweep.then(()=>runRetentionSweep(extraAssets)) as ReturnType<typeof runRetentionSweep>;const job=sweepOnce(extraAssets);sweep=job;return job.finally(()=>{if(sweep===job)sweep=null})}
async function sweepOnce(extraAssets:{file_id:string;member_id:string}[]){
 const rules=await retentionRules();if(!rules.length)return{ok:true,erased:0,snapshots:0,assets:0,sheet_cells:0};const db=await initializeRetention(),all=await disposedMemberIds(),ids=new Set(rules.filter(r=>all.has(r.member_id)).map(r=>r.member_id)),pending=rules.filter(r=>all.has(r.member_id)&&!r.erased_at);if(!ids.size)return{ok:true,erased:0,snapshots:0,assets:0,sheet_cells:0};
 const metadata=(await db.prepare('SELECT cache_key FROM central_data_snapshots').all<{cache_key:string}>()).results||[],assets=new Map<string,Set<string>>();
 // Query profile references only. Large attendance snapshots stay inside D1.
 for(const p of(await db.prepare("SELECT DISTINCT json_extract(p.value,'$.member_id') member_id,json_extract(p.value,'$.drive_file_id') file_id FROM central_data_snapshots s,json_each(s.body_json,'$.sheets.profiles') p WHERE COALESCE(json_extract(p.value,'$.drive_file_id'),'')!=''").all<{member_id:string;file_id:string}>()).results||[]){const owners=assets.get(p.file_id)||new Set<string>();owners.add(p.member_id);assets.set(p.file_id,owners)}
 // Sheets are deleted by the PC manager using the same service account. Keep
 // this request within the gateway timeout and avoid loading Sheets into Workers.
 const stamp=new Date().toISOString(),idsJson=JSON.stringify([...all]);let snapshots=0;
 for(const item of metadata){
  // Materialize an anonymous event total before removing individual attendance.
  const total=await db.prepare(`UPDATE central_data_snapshots SET body_json=json_set(body_json,'$.sheets.events',json((SELECT json_group_array(json(CASE WHEN NULLIF(json_extract(e.value,'$.confirmed_count'),'') IS NULL THEN json_set(e.value,'$.confirmed_count',CAST((SELECT COUNT(DISTINCT json_extract(a.value,'$.local_member_id')) FROM json_each(body_json,'$.sheets.attendance') a WHERE json_extract(a.value,'$.event_id')=json_extract(e.value,'$.event_id') AND json_extract(a.value,'$.attendance_status')='attended' AND COALESCE(json_extract(a.value,'$.is_deleted'),'')!='1' AND EXISTS(SELECT 1 FROM json_each(body_json,'$.sheets.members') m WHERE json_extract(m.value,'$.member_id')=json_extract(a.value,'$.local_member_id'))) AS TEXT)) ELSE e.value END)) FROM json_each(body_json,'$.sheets.events') e))),updated_at=? WHERE cache_key=? AND EXISTS(SELECT 1 FROM json_each(body_json,'$.sheets.events') e WHERE NULLIF(json_extract(e.value,'$.confirmed_count'),'') IS NULL)`).bind(stamp,item.cache_key).run();
  let changed=Boolean(total.meta.changes);
  const statements=['members','attendance','exceptions','profiles','change_requests','operator_audit_logs','gym_vote_staff_picks'].map(type=>{
   const keys=type==='attendance'||type==='exceptions'?['local_member_id']:type==='members'||type==='profiles'?['member_id']:['member_id','staff_key','operator_id','requester_key','target'],match=keys.map(key=>`COALESCE(json_extract(j.value,'$.${key}'),'') IN (SELECT id FROM expired UNION ALL SELECT 'staff:'||id FROM expired UNION ALL SELECT 'member:'||id FROM expired)`).join(' OR '),path=`$.sheets.${type}`;
   return db.prepare(`WITH expired(id) AS(SELECT value FROM json_each(?)) UPDATE central_data_snapshots SET body_json=json_set(body_json,'${path}',json((SELECT json_group_array(json(j.value)) FROM json_each(body_json,'${path}') j WHERE NOT (${match})))),updated_at=? WHERE cache_key=? AND EXISTS(SELECT 1 FROM json_each(body_json,'${path}') j WHERE ${match})`).bind(idsJson,stamp,item.cache_key);
  });if((await db.batch(statements)).some(saved=>saved.meta.changes))changed=true;
  if(changed)snapshots++;
 }
 for(const p of extraAssets)if(ids.has(p.member_id)){const owners=assets.get(p.file_id)||new Set<string>();owners.add(p.member_id);assets.set(p.file_id,owners)}
 // Also retry an R2 delete interrupted after its disposal marker was written.
 for(const row of (await db.prepare('SELECT file_id,member_id FROM privacy_disposed_assets').all<{file_id:string;member_id:string}>()).results||[])if(all.has(row.member_id)&&!assets.has(row.file_id))assets.set(row.file_id,new Set([row.member_id]));
 let removed=0;for(const [fileId,owners]of assets)if([...owners].some(id=>ids.has(id))&&[...owners].every(id=>all.has(id))){await db.prepare('INSERT INTO privacy_disposed_assets(file_id,member_id,disposed_at) VALUES(?,?,?) ON CONFLICT(file_id) DO NOTHING').bind(fileId,[...owners][0],stamp).run();await runtime().PROFILE_IMAGES.delete(fileId);removed++}
 const tables=new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all<{name:string}>()).results.map(r=>r.name));
 for(const table of ['staff_accounts','member_privacy_grants','member_privacy','member_privacy_attempts'])if(tables.has(table)){const columns=(await db.prepare(`PRAGMA table_info(${table})`).all<{name:string}>()).results.map(r=>r.name);if(columns.includes('member_id'))await db.prepare(`DELETE FROM ${table} WHERE member_id IN(SELECT value FROM json_each(?))`).bind(idsJson).run()}
 if(tables.has('change_requests'))await db.prepare("WITH expired(id) AS(SELECT value FROM json_each(?)) DELETE FROM change_requests WHERE member_id IN(SELECT id FROM expired) OR requester_key IN(SELECT id FROM expired UNION ALL SELECT 'staff:'||id FROM expired)").bind(idsJson).run();
 if(tables.has('operator_audit_logs'))await db.prepare('WITH expired(id) AS(SELECT value FROM json_each(?)) DELETE FROM operator_audit_logs WHERE EXISTS(SELECT 1 FROM expired WHERE operator_id=id OR target=id OR instr(target,id)>0 OR instr(request_content,id)>0)').bind(idsJson).run();
 if(tables.has('gym_vote_staff_picks_v4'))await db.prepare('DELETE FROM gym_vote_staff_picks_v4 WHERE staff_key IN(SELECT value FROM json_each(?))').bind(idsJson).run();
 const checks=['members','attendance','exceptions','profiles'].map(type=>`SELECT COUNT(*) n FROM central_data_snapshots s,json_each(s.body_json,'$.sheets.${type}') j WHERE COALESCE(json_extract(j.value,'$.${type==='attendance'||type==='exceptions'?'local_member_id':'member_id'}'),'') IN(SELECT id FROM expired)`).join(' UNION ALL '),remaining=Number((await db.prepare(`WITH expired(id) AS(SELECT value FROM json_each(?)) SELECT SUM(n) n FROM (${checks})`).bind(idsJson).first<{n:number}>())?.n||0);if(remaining)throw Error('탈퇴회원 온라인 기록 삭제가 완료되지 않았습니다.');
 await db.prepare('UPDATE member_retention_rules SET erased_at=?,updated_at=? WHERE member_id IN(SELECT value FROM json_each(?))').bind(stamp,stamp,idsJson).run();
 return{ok:true,erased:snapshots||pending.length?ids.size:0,snapshots,assets:removed,sheet_cells:0,remaining_records:remaining};
}

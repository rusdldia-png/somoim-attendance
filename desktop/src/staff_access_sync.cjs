'use strict';
const privacy=require('./remote_member_privacy.cjs');
const fs=require('node:fs'),crypto=require('node:crypto');
const {loadConfig}=require('./google_members_sync.cjs');
const now=()=>new Date().toISOString();
const fingerprint=m=>crypto.createHash('sha256').update(JSON.stringify([m.staff_pin_salt,m.staff_pin_hash,Number(m.staff_pin_iterations||100000)])).digest('hex');
function ensureSchema(db,projectRoot){
 const exists=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='staff_access_sync_queue'").get()),columns=new Set(exists?db.prepare('PRAGMA table_info(staff_access_sync_queue)').all().map(r=>r.name):[]),missing=[['revision','INTEGER NOT NULL DEFAULT 0'],['pin_reset_base_version','TEXT'],['pin_reset_fingerprint','TEXT']].filter(([column])=>!columns.has(column));
 if(projectRoot&&(!exists||missing.length))require('./backup_service.cjs').createFullBackup(db,projectRoot,'before_staff_password_sync_revision','automatic');
 db.exec(`CREATE TABLE IF NOT EXISTS staff_access_sync_queue(member_id TEXT PRIMARY KEY,sync_status TEXT NOT NULL DEFAULT 'pending',last_error TEXT,queued_at TEXT NOT NULL,synced_at TEXT,updated_at TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,pin_reset_base_version TEXT,pin_reset_fingerprint TEXT);CREATE INDEX IF NOT EXISTS idx_staff_access_sync_status ON staff_access_sync_queue(sync_status,updated_at);`);
 if(exists)for(const [column,type] of missing)db.exec(`ALTER TABLE staff_access_sync_queue ADD COLUMN ${column} ${type}`);
}
function mainToken(projectRoot){const cfg=loadConfig(projectRoot,process.env);if(!cfg.configured)throw new Error(cfg.error);const c=JSON.parse(fs.readFileSync(cfg.credential_path,'utf8'));return crypto.createHash('sha256').update(String(c.private_key||'').replace(/\\n/g,'\n')).digest('hex')}
function createManager({db,projectRoot,viewerBaseUrl='https://viewer-not-configured.invalid',pollIntervalMs=30000}){
 ensureSchema(db,projectRoot);let running=false,timer=null,interval=null;
 const endpoint=viewerBaseUrl.replace(/\/$/,'')+'/api/staff-accounts';
 async function preparePasswordReset(memberId){
  if(!loadConfig(projectRoot,process.env).configured)return {baseVersion:null};
  try{const r=await fetch(endpoint+'?member_id='+encodeURIComponent(memberId),{headers:{'x-main-sync-token':mainToken(projectRoot)},signal:AbortSignal.timeout(20000)}),body=await r.json();if(!r.ok||typeof body.account_version!=='string')throw Error('Version unavailable');return {baseVersion:body.account_version}}
  catch{throw new Error('웹 비밀번호의 최신 변경 상태를 확인하지 못했습니다. 연결과 웹 업데이트를 확인한 후 다시 저장해주세요. 비밀번호는 저장하지 않았습니다.')}
 }
 function enqueue(memberId,reset){
  const stamp=now(),member=db.prepare('SELECT * FROM members WHERE local_member_id=? AND merged_into IS NULL').get(memberId),fp=member?.staff_pin_hash?fingerprint(member):'',explicit=typeof reset?.baseVersion==='string';
  db.prepare(`INSERT INTO staff_access_sync_queue(member_id,sync_status,last_error,queued_at,synced_at,updated_at,revision,pin_reset_base_version,pin_reset_fingerprint) VALUES(?,'pending',NULL,?,NULL,?,1,?,?) ON CONFLICT(member_id) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at,revision=staff_access_sync_queue.revision+1,pin_reset_base_version=CASE WHEN ? THEN excluded.pin_reset_base_version WHEN staff_access_sync_queue.pin_reset_fingerprint=? THEN staff_access_sync_queue.pin_reset_base_version ELSE NULL END,pin_reset_fingerprint=CASE WHEN ? THEN excluded.pin_reset_fingerprint WHEN staff_access_sync_queue.pin_reset_fingerprint=? THEN staff_access_sync_queue.pin_reset_fingerprint ELSE NULL END`)
   .run(memberId,stamp,stamp,explicit?reset.baseVersion:null,explicit?fp:null,explicit?1:0,fp,explicit?1:0,fp);kick();
 }
 async function processPending(){
  if(running)return;running=true;let inFlight=null;
  try{for(const row of db.prepare("SELECT member_id,revision,pin_reset_base_version,pin_reset_fingerprint FROM staff_access_sync_queue WHERE sync_status='pending' ORDER BY updated_at").all()){
   inFlight=row;if(privacy.expired(db,row.member_id)){db.prepare("UPDATE staff_access_sync_queue SET sync_status='synced',last_error=NULL,updated_at=? WHERE member_id=? AND revision=?").run(now(),row.member_id,row.revision);continue;}const m=db.prepare('SELECT * FROM members WHERE local_member_id=? AND merged_into IS NULL').get(row.member_id);if(!m||!m.staff_pin_hash)continue;
   const reset=row.pin_reset_base_version!==null&&row.pin_reset_fingerprint===fingerprint(m),payload={member_id:m.local_member_id,staff_name:m.staff_name||m.real_name||m.canonical_name||m.name,pin_salt:m.staff_pin_salt,pin_hash:m.staff_pin_hash,pin_iterations:Number(m.staff_pin_iterations||100000),active:Boolean(m.is_staff)&&m.activity_status==='active',...(reset?{pin_reset_base_version:row.pin_reset_base_version}:{})};
   const r=await fetch(endpoint,{method:'PUT',headers:{'content-type':'application/json','x-main-sync-token':mainToken(projectRoot)},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)}),body=await r.json().catch(()=>({}));
   if(!r.ok||body.ok!==true)throw new Error(body.error||`운영진 계정 동기화 실패 (${r.status})`);
   if(reset&&body.credential_status!=='updated')throw new Error('웹의 비밀번호 변경 지원을 확인하지 못했습니다. 웹 업데이트 후 다시 저장해주세요.');
   const stamp=now();db.prepare("UPDATE staff_access_sync_queue SET sync_status='synced',last_error=NULL,synced_at=?,updated_at=?,pin_reset_base_version=NULL,pin_reset_fingerprint=NULL WHERE member_id=? AND revision=?").run(stamp,stamp,row.member_id,row.revision);
  }}catch(error){if(inFlight)db.prepare("UPDATE staff_access_sync_queue SET last_error=?,updated_at=? WHERE member_id=? AND revision=? AND sync_status='pending'").run(String(error?.message||error).slice(0,500),now(),inFlight.member_id,inFlight.revision)}finally{running=false}
 }
 function kick(delay=100){if(require('./operation_control.cjs').suspended(projectRoot))return;if(timer||running)return;timer=setTimeout(()=>{timer=null;processPending().catch(()=>{})},delay);timer.unref?.()}
 function start(){if(interval)return;kick(1500);interval=setInterval(()=>kick(0),pollIntervalMs);interval.unref?.()}
 function stop(){if(timer)clearTimeout(timer);if(interval)clearInterval(interval);timer=null;interval=null}
 return{enqueue,preparePasswordReset,processPending,start,stop,status:()=>{const row=db.prepare("SELECT COUNT(*) pending,SUM(CASE WHEN last_error IS NOT NULL AND last_error<>'' THEN 1 ELSE 0 END) failed FROM staff_access_sync_queue WHERE sync_status='pending'").get()||{};return{pending:Number(row.pending||0),failed:Number(row.failed||0)}}};
}
module.exports={ensureSchema,createManager};

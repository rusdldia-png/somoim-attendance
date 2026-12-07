'use strict';

const crypto=require('node:crypto');
const fs=require('node:fs');
const {serviceAccountToken,loadConfig}=require('./google_members_sync.cjs');
const {eventParticipantCounts}=require('./participant_count_service.cjs');
const privacy=require('./remote_member_privacy.cjs');

const now=()=>new Date().toISOString();
const SYNC_INFO_COLUMNS=['entity_type','data_version','last_updated_at','row_count'];
const DEFINITIONS={
  events:{columns:['event_id','event_date','event_time','title','raw_place','canonical_place','source','source_key','web_event_id','match_status','notes','manual_override','participant_capture_status','final_capture_batch_id','participant_finalized_at','applicant_count','confirmed_count','unresolved_count','visible_profile_count','web_unexposed_count','participant_count_updated_at','created_at','updated_at','is_deleted'],keys:['event_id']},
  attendance:{columns:['event_id','local_member_id','attendance_status','source','raw_value','manual_override','post_final_manual_override','final_capture_batch_id','updated_at','is_deleted'],keys:['event_id','local_member_id']},
  exceptions:{columns:['exception_id','local_member_id','reason_code','reason_text','start_date','end_date','is_active','released_on','release_reason','created_at','updated_at','is_deleted'],keys:['exception_id']}
};

function ensureSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS central_sync_queue(
      entity_type TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      queued_at TEXT NOT NULL,
      last_attempt_at TEXT,
      synced_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(entity_type,entity_key)
    );
    CREATE TABLE IF NOT EXISTS central_sync_state(
      singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
      last_attempt_at TEXT,last_success_at TEXT,last_full_sync_at TEXT,last_error TEXT,
      last_events_count INTEGER NOT NULL DEFAULT 0,
      last_attendance_count INTEGER NOT NULL DEFAULT 0,
      last_exceptions_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    INSERT INTO central_sync_state(singleton_id,updated_at) VALUES(1,datetime('now')) ON CONFLICT(singleton_id) DO NOTHING;
    CREATE INDEX IF NOT EXISTS idx_central_sync_queue_status ON central_sync_queue(sync_status,entity_type,updated_at);
    CREATE TRIGGER IF NOT EXISTS trg_central_events_insert AFTER INSERT ON events BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',NEW.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_events_update AFTER UPDATE ON events BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',NEW.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_events_delete AFTER DELETE ON events BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',OLD.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_attendance_insert AFTER INSERT ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('attendance',NEW.event_id||'|'||NEW.local_member_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_attendance_update AFTER UPDATE ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('attendance',NEW.event_id||'|'||NEW.local_member_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_attendance_delete AFTER DELETE ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('attendance',OLD.event_id||'|'||OLD.local_member_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_attendance_event_insert AFTER INSERT ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',NEW.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_attendance_event_update AFTER UPDATE ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',NEW.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_attendance_event_delete AFTER DELETE ON attendance_records BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('events',OLD.event_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_exceptions_insert AFTER INSERT ON member_attendance_exceptions BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('exceptions',NEW.exception_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_exceptions_update AFTER UPDATE ON member_attendance_exceptions BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('exceptions',NEW.exception_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_central_exceptions_delete AFTER DELETE ON member_attendance_exceptions BEGIN
      INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES('exceptions',OLD.exception_id,'pending',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at;
    END;`);
  const columns=new Set(db.prepare('PRAGMA table_info(central_sync_state)').all().map(row=>row.name));
  if(!columns.has('last_duration_ms'))db.exec('ALTER TABLE central_sync_state ADD COLUMN last_duration_ms INTEGER NOT NULL DEFAULT 0');
  if(!columns.has('last_batch_count'))db.exec('ALTER TABLE central_sync_state ADD COLUMN last_batch_count INTEGER NOT NULL DEFAULT 0');
}

function eventPayload(db,key){const r=db.prepare('SELECT * FROM events WHERE event_id=?').get(key);if(!r)return {event_id:key,is_deleted:1,updated_at:now()};const counts=eventParticipantCounts(db,r);return {event_id:r.event_id,event_date:r.event_date,event_time:r.event_time||'',title:r.title||'',raw_place:r.raw_place||'',canonical_place:r.canonical_place||'',source:r.source||'',source_key:r.source_key||'',web_event_id:r.web_event_id||'',match_status:r.match_status||'',notes:r.notes||'',manual_override:Number(r.manual_override||0),participant_capture_status:r.participant_capture_status||'',final_capture_batch_id:r.final_capture_batch_id||'',participant_finalized_at:r.participant_finalized_at||'',applicant_count:counts.applicant??'',confirmed_count:counts.confirmed,unresolved_count:counts.unidentified,visible_profile_count:counts.visible??'',web_unexposed_count:counts.web_unexposed,participant_count_updated_at:counts.last_collected_at||r.modified_at||r.created_at||now(),created_at:r.created_at||'',updated_at:r.modified_at||r.created_at||now(),is_deleted:Number(r.is_deleted||0)};}
function attendancePayload(db,key){const split=key.indexOf('|'),eventId=split<0?key:key.slice(0,split),memberId=split<0?'':key.slice(split+1),r=db.prepare('SELECT * FROM effective_attendance_records WHERE event_id=? AND local_member_id=?').get(eventId,memberId);if(!r)return {event_id:eventId,local_member_id:memberId,is_deleted:1,updated_at:now()};return {event_id:r.event_id,local_member_id:r.local_member_id,attendance_status:r.attendance_status,source:r.source||'',raw_value:r.raw_value||'',manual_override:Number(r.manual_override||0),post_final_manual_override:Number(r.post_final_manual_override||0),final_capture_batch_id:r.final_capture_batch_id||'',updated_at:r.modified_at||r.imported_at||now(),is_deleted:0};}
function exceptionPayload(db,key){const r=db.prepare('SELECT * FROM member_attendance_exceptions WHERE exception_id=?').get(key);if(!r)return {exception_id:key,is_deleted:1,updated_at:now()};return {exception_id:r.exception_id,local_member_id:r.local_member_id,reason_code:r.reason_code,reason_text:r.reason_text||'',start_date:r.start_date,end_date:r.end_date||'',is_active:Number(r.is_active||0),released_on:r.released_on||'',release_reason:r.release_reason||'',created_at:r.created_at||'',updated_at:r.updated_at||r.created_at||now(),is_deleted:0};}
function payloadFor(db,type,key){let row;if(type==='events')row=eventPayload(db,key);else if(type==='attendance')row=attendancePayload(db,key);else if(type==='exceptions')row=exceptionPayload(db,key);else throw new Error(`지원하지 않는 동기화 종류: ${type}`);return privacy.redactRow(db,type,row);}

function enqueue(db,type,key){const stamp=now();db.prepare(`INSERT INTO central_sync_queue(entity_type,entity_key,sync_status,queued_at,updated_at) VALUES(?,?,'pending',?,?) ON CONFLICT(entity_type,entity_key) DO UPDATE SET sync_status='pending',last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at`).run(type,key,stamp,stamp);}
function queueAll(db){const counts={events:0,attendance:0,exceptions:0};db.exec('BEGIN IMMEDIATE');try{for(const r of db.prepare('SELECT event_id FROM events ORDER BY event_id').all()){enqueue(db,'events',r.event_id);counts.events++;}for(const r of db.prepare('SELECT event_id,local_member_id FROM effective_attendance_records ORDER BY event_id,local_member_id').all()){enqueue(db,'attendance',`${r.event_id}|${r.local_member_id}`);counts.attendance++;}for(const r of db.prepare('SELECT exception_id FROM member_attendance_exceptions ORDER BY exception_id').all()){enqueue(db,'exceptions',r.exception_id);counts.exceptions++;}db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}return counts;}

function friendlyError(error){return String(error?.message||error||'알 수 없는 동기화 오류').slice(0,1000);}
function viewerMainToken(config){const credential=JSON.parse(fs.readFileSync(config.credential_path,'utf8'));return crypto.createHash('sha256').update(String(credential.private_key||'').replace(/\\n/g,'\n')).digest('hex');}
function createViewerDeltaPublisher(config,{env=process.env,fetchImpl=fetch}={}){
  const base=String(env.DDORAIMING_VIEWER_BASE_URL||'https://viewer-not-configured.invalid').replace(/\/$/,'');
  const token=viewerMainToken(config);
  return async function publish(rowsByType,metadata){
    const priority={events:0,attendance:1,exceptions:2},entries=Object.entries(rowsByType).filter(([,rows])=>rows.length).sort(([a],[b])=>(priority[a]??99)-(priority[b]??99));
    for(const [type,rows] of entries){
      for(let offset=0;offset<rows.length;offset+=750){
        const changes={[type]:rows.slice(offset,offset+750)};
        const response=await fetchImpl(`${base}/api/sync/central-delta`,{method:'POST',headers:{'content-type':'application/json','x-main-sync-token':token},body:JSON.stringify({version:String(metadata?.data_version||Date.now()),synced_at:String(metadata?.last_updated_at||now()),changes}),signal:AbortSignal.timeout(20000)}),body=await response.json().catch(()=>({}));
        if(!response.ok)throw new Error(body.error||`웹뷰 변경분 반영 실패 (${response.status})`);
      }
    }
  };
}
function createTabTransport(config,{fetchImpl=fetch}={}){
  const api=`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheet_id)}`;
  const indexes=new Map(),ensured=new Set(),nextRows=new Map();let sheetNames=null;
  const request=async(url,options={})=>{const token=await serviceAccountToken(config.credential_path,fetchImpl);const response=await fetchImpl(url,{...options,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',...(options.headers||{})},signal:AbortSignal.timeout(60000)}),data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(`Google Sheets 요청 실패 (${response.status}): ${data.error?.message||'응답 확인 불가'}`);return data;};
  async function names(){if(sheetNames)return sheetNames;const meta=await request(`${api}?fields=sheets.properties`);sheetNames=new Set((meta.sheets||[]).map(x=>x.properties?.title));return sheetNames}
  async function ensure(type){if(ensured.has(type))return;const def=DEFINITIONS[type],known=await names();if(!known.has(type)){await request(`${api}:batchUpdate`,{method:'POST',body:JSON.stringify({requests:[{addSheet:{properties:{title:type}}}]})});known.add(type)}const end=String.fromCharCode(64+def.columns.length),headerRange=encodeURIComponent(`${type}!A1:${end}1`),header=await request(`${api}/values/${headerRange}`),current=(header.values||[])[0]||[];if(def.columns.some((x,i)=>current[i]!==x))await request(`${api}/values/${headerRange}?valueInputOption=RAW`,{method:'PUT',body:JSON.stringify({values:[def.columns]})});ensured.add(type)}
  async function index(type,force=false){if(indexes.has(type)&&!force)return indexes.get(type);const def=DEFINITIONS[type],end=String.fromCharCode(64+def.columns.length),existing=await request(`${api}/values/${encodeURIComponent(`${type}!A2:${end}`)}`),rows=existing.values||[],map=new Map(),keyOf=row=>def.keys.map(key=>String(row[def.columns.indexOf(key)]||'')).join('|');rows.forEach((row,offset)=>{const key=keyOf(row);if(key&&!map.has(key))map.set(key,offset+2)});indexes.set(type,map);nextRows.set(type,Math.max(2,rows.length+2));return map}
  async function touch(types){const known=await names();if(!known.has('sync_info')){await request(`${api}:batchUpdate`,{method:'POST',body:JSON.stringify({requests:[{addSheet:{properties:{title:'sync_info'}}}]})});known.add('sync_info')}const stamp=now(),version=String(Date.now()),rows={members:2,events:3,attendance:4,exceptions:5,profiles:6},data=[{range:'sync_info!A1:D1',values:[SYNC_INFO_COLUMNS]}];for(const type of types)data.push({range:`sync_info!A${rows[type]}:D${rows[type]}`,values:[[type,version,stamp,String(indexes.get(type)?.size||0)]]});await request(`${api}/values:batchUpdate`,{method:'POST',body:JSON.stringify({valueInputOption:'RAW',data})});return{data_version:version,last_updated_at:stamp}}
  return {async upsert(type,payloads){const def=DEFINITIONS[type];if(!def)throw new Error(`알 수 없는 탭: ${type}`);await ensure(type);const end=String.fromCharCode(64+def.columns.length),rowByKey=await index(type),updates=[],appends=[],appendKeys=[];for(const payload of payloads){const values=def.columns.map(c=>payload.privacy_deleted==='1'?'':payload[c]??''),key=def.keys.map(k=>String(payload[k]??'')).join('|'),row=rowByKey.get(key);if(row)updates.push({range:`${type}!A${row}:${end}${row}`,majorDimension:'ROWS',values:[values]});else if(payload.privacy_deleted!=='1'){appends.push(values);appendKeys.push(key)}}for(let i=0;i<updates.length;i+=400)await request(`${api}/values:batchUpdate`,{method:'POST',body:JSON.stringify({valueInputOption:'RAW',data:updates.slice(i,i+400)})});for(let i=0;i<appends.length;i+=2000)await request(`${api}/values/${encodeURIComponent(`${type}!A:${end}`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,{method:'POST',body:JSON.stringify({majorDimension:'ROWS',values:appends.slice(i,i+2000)})});let next=nextRows.get(type)||2;for(const key of appendKeys)rowByKey.set(key,next++);nextRows.set(type,next);return {updated:updates.length,appended:appends.length,total:payloads.length};},touchSyncInfo:touch,refreshIndex:type=>index(type,true)};
}

function createOperationalSyncManager({db,projectRoot,transport=null,deltaPublisher=null,env=process.env,pollIntervalMs=3000}){ensureSchema(db);let running=false,timer=null,interval=null,cachedTransport=null,cachedPublisher=null;const config=()=>loadConfig(projectRoot,env);function publicStatus(){const state=db.prepare('SELECT * FROM central_sync_state WHERE singleton_id=1').get()||{},pendingRows=db.prepare("SELECT entity_type,COUNT(*) n,MAX(queued_at) last_local_change_at FROM central_sync_queue WHERE sync_status='pending' GROUP BY entity_type").all(),pending_by_type={events:0,attendance:0,exceptions:0};let lastLocal=null;for(const r of pendingRows){pending_by_type[r.entity_type]=Number(r.n);if(!lastLocal||r.last_local_change_at>lastLocal)lastLocal=r.last_local_change_at}return {...state,configured:config().configured,running,last_local_change_at:lastLocal||state.last_success_at||null,last_duration_ms:Number(state.last_duration_ms||0),last_batch_count:Number(state.last_batch_count||0),pending_by_type,pending:Object.values(pending_by_type).reduce((a,b)=>a+b,0)};}
  async function processPending({full=false}={}){if(running)return {ok:false,running:true,...publicStatus()};running=true;const results={},stamp=now(),started=Date.now(),changedTypes=[],processed=[],payloadsByType={events:[],attendance:[],exceptions:[]};try{db.prepare('UPDATE central_sync_state SET last_attempt_at=?,updated_at=? WHERE singleton_id=1').run(stamp,stamp);const cfg=config();if(!transport&&!cfg.configured)throw new Error(cfg.error);const active=transport||(cachedTransport||(cachedTransport=createTabTransport(cfg)));for(const type of Object.keys(DEFINITIONS)){const rows=db.prepare("SELECT * FROM central_sync_queue WHERE sync_status='pending' AND entity_type=? ORDER BY updated_at,entity_key").all(type);if(!rows.length){results[type]={total:0,updated:0,appended:0};continue;}const payloads=rows.map(r=>payloadFor(db,type,r.entity_key));payloadsByType[type]=payloads;results[type]=await active.upsert(type,payloads);changedTypes.push(type);processed.push(...rows);const done=now(),mark=db.prepare("UPDATE central_sync_queue SET sync_status='synced',attempt_count=attempt_count+1,last_error=NULL,last_attempt_at=?,synced_at=?,updated_at=? WHERE entity_type=? AND entity_key=? AND sync_status='pending'");db.exec('BEGIN IMMEDIATE');try{for(const row of rows)mark.run(done,done,done,type,row.entity_key);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}}if(changedTypes.length&&active.touchSyncInfo)results.metadata=await active.touchSyncInfo(changedTypes);if(changedTypes.length&&!transport){const publish=deltaPublisher||(cachedPublisher||(cachedPublisher=createViewerDeltaPublisher(cfg,{env})));await publish(payloadsByType,results.metadata);results.viewer_delta=true;}
      const done=now(),duration=Date.now()-started,batchCount=changedTypes.reduce((sum,type)=>sum+Number(results[type]?.total||0),0);db.prepare(`UPDATE central_sync_state SET last_success_at=?,last_error=NULL,last_events_count=?,last_attendance_count=?,last_exceptions_count=?,last_duration_ms=?,last_batch_count=?,last_full_sync_at=CASE WHEN ? THEN ? ELSE last_full_sync_at END,updated_at=? WHERE singleton_id=1`).run(done,results.events.total,results.attendance.total,results.exceptions.total,duration,batchCount,full?1:0,done,done);return {ok:true,results,duration_ms:duration,synced:batchCount,pending:publicStatus().pending};
    }catch(error){const message=friendlyError(error),failed=now();if(processed.length){const retry=db.prepare("UPDATE central_sync_queue SET sync_status='pending',last_error=?,last_attempt_at=?,synced_at=NULL,updated_at=? WHERE entity_type=? AND entity_key=?");for(const row of processed)retry.run(message,failed,failed,row.entity_type,row.entity_key)}db.prepare("UPDATE central_sync_queue SET attempt_count=attempt_count+1,last_error=?,last_attempt_at=?,updated_at=? WHERE sync_status='pending'").run(message,failed,failed);db.prepare('UPDATE central_sync_state SET last_error=?,updated_at=? WHERE singleton_id=1').run(message,failed);return {ok:false,error:message,...publicStatus()};}finally{running=false;}}
  function kick(delay=1500){if(require('./operation_control.cjs').suspended(projectRoot))return;if(timer||running)return;const wait=Math.max(1000,Number(delay)||1500);timer=setTimeout(()=>{timer=null;processPending().catch(()=>{});},wait);timer.unref?.();}
  function start(){if(interval)return;kick(1500);interval=setInterval(()=>kick(0),pollIntervalMs);interval.unref?.();}
  function stop(){if(timer)clearTimeout(timer);if(interval)clearInterval(interval);timer=null;interval=null;}
  async function fullSync(){const queued=queueAll(db),result=await processPending({full:true});return {...result,queued};}
  return {publicStatus,processPending,fullSync,kick,start,stop,queueAll:()=>queueAll(db)};}

module.exports={DEFINITIONS,ensureSchema,eventPayload,attendancePayload,exceptionPayload,payloadFor,queueAll,createTabTransport,createViewerDeltaPublisher,createOperationalSyncManager};

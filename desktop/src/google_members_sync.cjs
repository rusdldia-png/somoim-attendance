'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const privacy=require('./remote_member_privacy.cjs');

const SHEET_NAME = 'members';
const MEMBER_COLUMNS = ['member_id','real_name','app_id','aliases','status','birthday','join_date','memo','created_at','updated_at'];
const SYNC_INFO_COLUMNS=['entity_type','data_version','last_updated_at','row_count'];
const tokenCache=new Map();
const now = () => new Date().toISOString();

function ensureSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS member_sync_queue(
      member_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      reason TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      queued_at TEXT NOT NULL,
      last_attempt_at TEXT,
      synced_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS member_sync_state(
      singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
      last_attempt_at TEXT,
      last_success_at TEXT,
      last_full_sync_at TEXT,
      last_error TEXT,
      last_synced_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    INSERT INTO member_sync_state(singleton_id,last_synced_count,updated_at)
      VALUES(1,0,datetime('now')) ON CONFLICT(singleton_id) DO NOTHING;
    CREATE INDEX IF NOT EXISTS idx_member_sync_queue_status ON member_sync_queue(sync_status,updated_at);`);
  const columns=new Set(db.prepare('PRAGMA table_info(member_sync_state)').all().map(row=>row.name));
  if(!columns.has('last_duration_ms'))db.exec('ALTER TABLE member_sync_state ADD COLUMN last_duration_ms INTEGER NOT NULL DEFAULT 0');
}

function birthday(row) {
  const month=Number(row.birthday_month||0),day=Number(row.birthday_day||0),year=Number(row.birthday_year||0);
  if(!month||!day)return '';
  const md=`${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  return year?`${String(year).padStart(4,'0')}-${md}`:md;
}

function memberPayload(db, memberId) {
  const row=db.prepare('SELECT * FROM members WHERE local_member_id=? AND merged_into IS NULL').get(memberId);
  if(!row)return null;
  const aliases=db.prepare('SELECT alias FROM member_aliases WHERE local_member_id=? ORDER BY alias_id').all(memberId).map(x=>String(x.alias||'').trim()).filter(Boolean);
  const status=['active','inactive','unknown'].includes(row.activity_status)?row.activity_status:'unknown';
  return privacy.redactRow(db,'members',{
    member_id: row.local_member_id,
    real_name: row.real_name||'',
    app_id: row.display_name||'',
    aliases: JSON.stringify([...new Set(aliases)]),
    status,
    birthday: birthday(row),
    join_date: row.join_date||'',
    memo: row.notes||'',
    created_at: row.created_at||'',
    updated_at: row.updated_at||row.created_at||now()
  });
}

function queueMember(db, memberId, reason='member_changed') {
  privacy.invalidate(db);
  const payload=memberPayload(db,memberId);
  if(!payload)return false;
  const stamp=now();
  db.prepare(`INSERT INTO member_sync_queue(member_id,payload_json,sync_status,reason,attempt_count,last_error,queued_at,last_attempt_at,synced_at,updated_at)
    VALUES(?,?,'pending',?,0,NULL,?,NULL,NULL,?)
    ON CONFLICT(member_id) DO UPDATE SET payload_json=excluded.payload_json,sync_status='pending',reason=excluded.reason,last_error=NULL,queued_at=excluded.queued_at,synced_at=NULL,updated_at=excluded.updated_at`).run(memberId,JSON.stringify(payload),reason,stamp,stamp);
  return true;
}

function queueAllMembers(db, reason='full_sync') {
  const ids=db.prepare('SELECT local_member_id FROM members WHERE merged_into IS NULL ORDER BY local_member_id').all();
  db.exec('BEGIN IMMEDIATE');
  try{for(const row of ids)queueMember(db,row.local_member_id,reason);db.exec('COMMIT');}
  catch(error){db.exec('ROLLBACK');throw error;}
  return ids.length;
}

function loadConfig(projectRoot, env=process.env) {
  let fileConfig={};
  const configPath=path.join(projectRoot,'config','google_members_sync.json');
  if(fs.existsSync(configPath)){
    try{fileConfig=JSON.parse(fs.readFileSync(configPath,'utf8'));}
    catch(error){return {configured:false,config_path:configPath,error:`동기화 설정 파일을 읽을 수 없습니다: ${error.message}`};}
  }
  const sheetId=String(env.DDORAIMING_GOOGLE_SHEET_ID||fileConfig.sheet_id||'').trim();
  const rawCredential=String(env.DDORAIMING_GOOGLE_SERVICE_ACCOUNT_FILE||env.GOOGLE_APPLICATION_CREDENTIALS||fileConfig.service_account_file||'').trim();
  const credentialPath=rawCredential?(path.isAbsolute(rawCredential)?rawCredential:path.resolve(projectRoot,rawCredential)):'';
  if(!sheetId||!credentialPath)return {configured:false,config_path:configPath,sheet_id:sheetId||null,credential_path:credentialPath||null,error:'Google Sheet ID 또는 서비스 계정 파일 경로가 설정되지 않았습니다.'};
  if(!fs.existsSync(credentialPath))return {configured:false,config_path:configPath,sheet_id:sheetId,credential_path:credentialPath,error:'설정된 Google 서비스 계정 파일을 찾을 수 없습니다.'};
  return {configured:true,config_path:configPath,sheet_id:sheetId,credential_path:credentialPath};
}

const base64url=value=>Buffer.from(value).toString('base64url');
async function serviceAccountToken(credentialPath, fetchImpl=fetch, scopes=['https://www.googleapis.com/auth/spreadsheets']) {
  const scopeKey=Array.isArray(scopes)?scopes.join(' '):String(scopes),cacheKey=`${credentialPath}|${scopeKey}`,cached=tokenCache.get(cacheKey);
  if(cached&&cached.expires_at>Date.now()+60_000)return cached.access_token;
  const credential=JSON.parse(fs.readFileSync(credentialPath,'utf8'));
  if(!credential.client_email||!credential.private_key)throw new Error('서비스 계정 JSON에 client_email/private_key가 없습니다.');
  const issued=Math.floor(Date.now()/1000),scope=scopeKey,header=base64url(JSON.stringify({alg:'RS256',typ:'JWT'})),claim=base64url(JSON.stringify({iss:credential.client_email,scope,aud:'https://oauth2.googleapis.com/token',iat:issued,exp:issued+3600}));
  const unsigned=`${header}.${claim}`,signature=crypto.sign('RSA-SHA256',Buffer.from(unsigned),credential.private_key).toString('base64url');
  const response=await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:`${unsigned}.${signature}`}),signal:AbortSignal.timeout(15000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.access_token)throw new Error(`Google 인증 실패 (${response.status}): ${data.error_description||data.error||'응답을 확인할 수 없습니다.'}`);
  tokenCache.set(cacheKey,{access_token:data.access_token,expires_at:Date.now()+50*60_000});
  return data.access_token;
}

function createGoogleSheetsTransport(config,{fetchImpl=fetch}={}) {
  const api=`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheet_id)}`;
  let ensured=false,rowById=null,nextAppendRow=2,sheetNames=null;
  async function request(url,options={}){
    const token=await serviceAccountToken(config.credential_path,fetchImpl);
    const response=await fetchImpl(url,{...options,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',...(options.headers||{})},signal:AbortSignal.timeout(20000)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(`Google Sheets 요청 실패 (${response.status}): ${data.error?.message||'응답을 확인할 수 없습니다.'}`);
    return data;
  }
  async function names(){if(sheetNames)return sheetNames;const meta=await request(`${api}?fields=sheets.properties`);sheetNames=new Set((meta.sheets||[]).map(x=>x.properties?.title));return sheetNames;}
  async function ensureMembersSheet(){
    if(ensured)return;
    const known=await names();
    if(!known.has(SHEET_NAME)){await request(`${api}:batchUpdate`,{method:'POST',body:JSON.stringify({requests:[{addSheet:{properties:{title:SHEET_NAME}}}]})});known.add(SHEET_NAME);}
    const headerRange=encodeURIComponent(`${SHEET_NAME}!A1:J1`),header=await request(`${api}/values/${headerRange}`);
    const current=(header.values||[])[0]||[];
    if(MEMBER_COLUMNS.some((column,index)=>current[index]!==column))await request(`${api}/values/${headerRange}?valueInputOption=RAW`,{method:'PUT',body:JSON.stringify({range:`${SHEET_NAME}!A1:J1`,majorDimension:'ROWS',values:[MEMBER_COLUMNS]})});
    ensured=true;
  }
  async function ensureIndex(force=false){if(rowById&&!force)return;const ids=await request(`${api}/values/${encodeURIComponent(`${SHEET_NAME}!A2:A`)}`),index=new Map();(ids.values||[]).forEach((row,offset)=>{const id=String(row[0]||'').trim();if(id&&!index.has(id))index.set(id,offset+2)});rowById=index;nextAppendRow=Math.max(2,(ids.values||[]).length+2)}
  async function touchSyncInfo(entity,rowCount){
    const known=await names();if(!known.has('sync_info')){await request(`${api}:batchUpdate`,{method:'POST',body:JSON.stringify({requests:[{addSheet:{properties:{title:'sync_info'}}}]})});known.add('sync_info');}
    const stamp=now(),version=String(Date.now()),rows={members:2,events:3,attendance:4,exceptions:5,profiles:6},row=rows[entity];
    await request(`${api}/values:batchUpdate`,{method:'POST',body:JSON.stringify({valueInputOption:'RAW',data:[{range:'sync_info!A1:D1',values:[SYNC_INFO_COLUMNS]},{range:`sync_info!A${row}:D${row}`,values:[[entity,version,stamp,String(rowCount??'')]]}]})});return{data_version:version,last_updated_at:stamp};
  }
  return {async upsertMembers(payloads){
    await ensureMembersSheet();
    await ensureIndex();
    const updates=[],appends=[];
    for(const payload of payloads){const values=MEMBER_COLUMNS.map(column=>payload.privacy_deleted==='1'?'':payload[column]??''),row=rowById.get(payload.member_id);if(row)updates.push({range:`${SHEET_NAME}!A${row}:J${row}`,majorDimension:'ROWS',values:[values]});else if(payload.privacy_deleted!=='1')appends.push(values);}
    if(updates.length)await request(`${api}/values:batchUpdate`,{method:'POST',body:JSON.stringify({valueInputOption:'RAW',data:updates})});
    if(appends.length){await request(`${api}/values/${encodeURIComponent(`${SHEET_NAME}!A:J`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,{method:'POST',body:JSON.stringify({majorDimension:'ROWS',values:appends})});for(const values of appends)rowById.set(String(values[0]),nextAppendRow++);}
    const metadata=payloads.length?await touchSyncInfo('members',rowById.size):null;
    return {updated:updates.length,appended:appends.length,total:payloads.length,metadata};
  },refreshIndex:()=>ensureIndex(true)};
}

function friendlyError(error){return String(error?.message||error||'알 수 없는 동기화 오류').replace(/-----BEGIN[^]*?-----END[^-]+-----/g,'[보안정보 숨김]').slice(0,1000);}

function viewerMainToken(config){const credential=JSON.parse(fs.readFileSync(config.credential_path,'utf8'));return crypto.createHash('sha256').update(String(credential.private_key||'').replace(/\\n/g,'\n')).digest('hex');}
function createViewerMemberDeltaPublisher(config,{env=process.env,fetchImpl=fetch}={}){
  const base=String(env.DDORAIMING_VIEWER_BASE_URL||'https://viewer-not-configured.invalid').replace(/\/$/,''),token=viewerMainToken(config);
  return async function publish(payloads,metadata){
    for(let offset=0;offset<payloads.length;offset+=250){
      const rows=payloads.slice(offset,offset+250),response=await fetchImpl(`${base}/api/sync/central-delta`,{method:'POST',headers:{'content-type':'application/json','x-main-sync-token':token},body:JSON.stringify({version:String(metadata?.data_version||Date.now()),synced_at:String(metadata?.last_updated_at||now()),changes:{members:rows}}),signal:AbortSignal.timeout(20000)}),body=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(body.error||`웹뷰 회원 변경분 반영 실패 (${response.status})`);
    }
  };
}

function createMemberSyncManager({db,projectRoot,transport=null,deltaPublisher=null,env=process.env,pollIntervalMs=30000}) {
  privacy.configure(db,projectRoot);
  ensureSchema(db);
  let running=false,timer=null,interval=null,cachedTransport=null,cachedPublisher=null;
  function configuration(){return loadConfig(projectRoot,env);}
  function publicStatus(){
    const state=db.prepare('SELECT * FROM member_sync_state WHERE singleton_id=1').get()||{},queue=db.prepare("SELECT COUNT(*) n,MAX(queued_at) last_local_change_at FROM member_sync_queue WHERE sync_status='pending'").get()||{},pending=Number(queue.n||0),config=configuration();
    return {configured:config.configured,connected:Boolean(state.last_success_at)&&!state.last_error,running,pending,last_local_change_at:queue.last_local_change_at||state.last_success_at||null,last_attempt_at:state.last_attempt_at||null,last_success_at:state.last_success_at||null,last_full_sync_at:state.last_full_sync_at||null,last_error:state.last_error||config.error||null,last_synced_count:Number(state.last_synced_count||0),last_duration_ms:Number(state.last_duration_ms||0),sheet_id:config.sheet_id||null};
  }
  async function processPending({full=false}={}){
    if(running)return {ok:false,running:true,pending:publicStatus().pending};
    running=true;const stamp=now(),started=Date.now();
    try{
      db.prepare('UPDATE member_sync_state SET last_attempt_at=?,updated_at=? WHERE singleton_id=1').run(stamp,stamp);
      const rows=db.prepare("SELECT * FROM member_sync_queue WHERE sync_status='pending' ORDER BY updated_at,member_id").all();
      if(!rows.length)return {ok:true,synced:0,pending:0};
      const config=configuration();
      if(!transport&&!config.configured)throw new Error(config.error);
      const activeTransport=transport||(cachedTransport||(cachedTransport=createGoogleSheetsTransport(config))),payloads=rows.map(row=>privacy.redactRow(db,'members',JSON.parse(row.payload_json)));if(full&&activeTransport.refreshIndex)await activeTransport.refreshIndex();
      const result=await activeTransport.upsertMembers(payloads);
      if(payloads.length&&(!transport||deltaPublisher)){
        const publish=deltaPublisher||(cachedPublisher||(cachedPublisher=createViewerMemberDeltaPublisher(config,{env})));
        await publish(payloads,result.metadata);
        result.viewer_delta=true;
      }
      const done=now();
      const duration_ms=Date.now()-started;db.exec('BEGIN IMMEDIATE');
      try{const mark=db.prepare("UPDATE member_sync_queue SET sync_status='synced',attempt_count=attempt_count+1,last_error=NULL,last_attempt_at=?,synced_at=?,updated_at=? WHERE member_id=? AND sync_status='pending'");for(const row of rows)mark.run(done,done,done,row.member_id);db.prepare('UPDATE member_sync_state SET last_success_at=?,last_error=NULL,last_synced_count=?,last_duration_ms=?,last_full_sync_at=CASE WHEN ? THEN ? ELSE last_full_sync_at END,updated_at=? WHERE singleton_id=1').run(done,rows.length,duration_ms,full?1:0,done,done);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
      return {ok:true,synced:rows.length,duration_ms,pending:publicStatus().pending,...result};
    }catch(error){const message=friendlyError(error),failed=now();db.prepare("UPDATE member_sync_queue SET attempt_count=attempt_count+1,last_error=?,last_attempt_at=?,updated_at=? WHERE sync_status='pending'").run(message,failed,failed);db.prepare('UPDATE member_sync_state SET last_error=?,updated_at=? WHERE singleton_id=1').run(message,failed);return {ok:false,error:message,pending:publicStatus().pending};}
    finally{running=false;}
  }
  function kick(delayMs=1500){if(require('./operation_control.cjs').suspended(projectRoot))return;if(timer||running)return;const wait=Math.max(1000,Number(delayMs)||1500);timer=setTimeout(()=>{timer=null;processPending().catch(()=>{});},wait);timer.unref?.();}
  function start(){if(interval)return;kick(1500);interval=setInterval(()=>kick(0),pollIntervalMs);interval.unref?.();}
  function stop(){if(timer)clearTimeout(timer);if(interval)clearInterval(interval);timer=null;interval=null;}
  function enqueue(memberId,reason='member_changed'){
    try{const queued=queueMember(db,memberId,reason);if(queued)kick();return queued;}
    catch(error){const message=friendlyError(error),stamp=now();try{db.prepare('UPDATE member_sync_state SET last_error=?,updated_at=? WHERE singleton_id=1').run(message,stamp);}catch{}return false;}
  }
  async function fullSync(){const queued=queueAllMembers(db,'full_sync');const result=await processPending({full:true});return {...result,queued};}
  return {ensureSchema:()=>ensureSchema(db),enqueue,queueAll:()=>queueAllMembers(db),processPending,fullSync,kick,start,stop,publicStatus,memberPayload:id=>memberPayload(db,id)};
}

module.exports={SHEET_NAME,MEMBER_COLUMNS,ensureSchema,memberPayload,queueMember,queueAllMembers,loadConfig,serviceAccountToken,createGoogleSheetsTransport,createViewerMemberDeltaPublisher,createMemberSyncManager};

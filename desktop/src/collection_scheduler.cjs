'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');

const now=()=>new Date().toISOString();
const allowedIntervals=new Set([30,45,60]);

function runChild(nodePath,script,args,cwd,onOutput){
  return new Promise((resolve,reject)=>{
    const child=spawn(nodePath,[script,...args],{cwd,env:process.env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';
    child.stdout.on('data',chunk=>{const value=String(chunk);stdout+=value;onOutput?.(value);});
    child.stderr.on('data',chunk=>{const value=String(chunk);stderr+=value;onOutput?.(value);});
    child.on('error',reject);
    child.on('close',code=>code===0?resolve({code,stdout,stderr}):reject(Object.assign(new Error(stderr.trim()||stdout.trim()||`작업 종료 코드 ${code}`),{code,stdout,stderr})));
  });
}

function lastJson(text){
  const trimmed=String(text||'').trim();
  for(let start=trimmed.lastIndexOf('\n{');start>=-1;start=trimmed.lastIndexOf('\n{',start-1)){
    const candidate=trimmed.slice(start<0?0:start+1);
    try{return JSON.parse(candidate);}catch{}
    if(start<0)break;
  }
  return null;
}

function createCollectionScheduler({projectRoot,nodePath=process.execPath,db,collectorScript,matcherScript,syncScript,resolverScript=null,runMatcher=true,initialDelayMs=3000}){
  const runDir=path.join(projectRoot,'output','run'),logDir=path.join(projectRoot,'output','logs');
  fs.mkdirSync(runDir,{recursive:true});fs.mkdirSync(logDir,{recursive:true});
  const lockPath=path.join(runDir,'web_collection.lock');
  const developmentSource=path.join(projectRoot,'app','src'),sourceRoot=fs.existsSync(developmentSource)?developmentSource:path.join(projectRoot,'src');
  collectorScript=collectorScript||path.join(sourceRoot,'collector.cjs');
  matcherScript=matcherScript||path.join(sourceRoot,'profile_image_matcher.cjs');
  syncScript=syncScript||path.join(sourceRoot,'web_collection_sync.cjs');
  resolverScript=resolverScript||path.join(sourceRoot,'past_attendance_resolver.cjs');
  let timer=null,runningPromise=null,stopped=false;

  function setting(key,fallback){return db.prepare('SELECT setting_value FROM app_settings WHERE setting_key=?').get(key)?.setting_value??fallback;}
  function config(){const interval=Number(setting('auto_collection_interval_minutes','30'));return{enabled:!require('./operation_control.cjs').suspended(projectRoot)&&setting('auto_collection_enabled','1')==='1',interval_minutes:allowedIntervals.has(interval)?interval:30};}
  function state(){return db.prepare('SELECT * FROM background_collection_state WHERE singleton_id=1').get()||{};}
  function publicStatus(){const s=state(),c=config();return{...c,running:Boolean(runningPromise||s.running),last_started_at:s.last_started_at||null,last_completed_at:s.last_completed_at||null,last_failed_at:s.last_failed_at||null,last_error:s.last_error||null,change_version:Number(s.change_version||0),last_change_at:s.last_change_at||null};}
  function appendLog(message){const stamp=now(),file=path.join(logDir,`web_collection_${stamp.slice(0,10)}.log`);fs.appendFileSync(file,`[${stamp}] ${String(message).replace(/\s+$/,'')}\n`,'utf8');}
  function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}}
  function setState(fields){const entries=Object.entries(fields);if(!entries.length)return;transaction(()=>db.prepare(`UPDATE background_collection_state SET ${entries.map(([key])=>`${key}=?`).join(',')} WHERE singleton_id=1`).run(...entries.map(([,value])=>value)));}
  function processAlive(pid){if(!Number.isInteger(pid)||pid<=0)return false;try{process.kill(pid,0);return true;}catch{return false;}}
  function acquireLock(){
    const token=crypto.randomUUID(),payload={pid:process.pid,token,created_at:now()};
    try{const fd=fs.openSync(lockPath,'wx');fs.writeFileSync(fd,JSON.stringify(payload),'utf8');fs.closeSync(fd);return payload;}catch(error){
      if(error.code!=='EEXIST')throw error;
      let old=null;try{old=JSON.parse(fs.readFileSync(lockPath,'utf8'));}catch{}
      const age=old?.created_at?Date.now()-Date.parse(old.created_at):Infinity;
      if(!processAlive(Number(old?.pid))&&age>60_000){try{fs.unlinkSync(lockPath);}catch{}return acquireLock();}
      return null;
    }
  }
  function releaseLock(lock){try{const current=JSON.parse(fs.readFileSync(lockPath,'utf8'));if(current.token===lock.token)fs.unlinkSync(lockPath);}catch{}}
  function schedule(delayMs){clearTimeout(timer);timer=null;if(stopped||!config().enabled)return;timer=setTimeout(()=>run('timer'),Math.max(0,delayMs));timer.unref?.();}
  function scheduleNext(){schedule(config().interval_minutes*60_000);}
  async function execute(reason){
    const lock=acquireLock();
    if(!lock){appendLog(`중복 수집 건너뜀 (${reason})`);return{ok:true,skipped:'locked'};}
    const started=now();setState({running:1,last_started_at:started,last_error:null});appendLog(`수집 시작 (${reason})`);
    try{
      const args=['--project-root',projectRoot];
      const collected=await runChild(nodePath,collectorScript,[...args,'--scheduler-lock-token',lock.token],projectRoot,text=>appendLog(text));
      const synced=await runChild(nodePath,syncScript,args,projectRoot,text=>appendLog(text));
      const syncResult=lastJson(synced.stdout)||{ok:true,changed:false};
      let matchResult=null;
      if(runMatcher&&syncResult.changed&&fs.existsSync(matcherScript)){
        const matched=await runChild(nodePath,matcherScript,[...args,'--apply'],projectRoot,text=>appendLog(text));
        matchResult=lastJson(matched.stdout)||{ok:true};
      }
      let resolverResult=null;
      if(resolverScript&&fs.existsSync(resolverScript)){
        const resolved=await runChild(nodePath,resolverScript,[...args,'--apply'],projectRoot,text=>appendLog(text));
        resolverResult=lastJson(resolved.stdout)||{ok:true};
      }
      const result={ok:true,reason,collector_exit:collected.code,sync:syncResult,matcher:matchResult,past_attendance:resolverResult};
      setState({running:0,last_completed_at:now(),last_error:null,last_result_json:JSON.stringify(result)});appendLog(`수집 완료: 변경=${Boolean(syncResult.changed)}, 모임=${syncResult.events_seen??'-'}, 프로필=${syncResult.current_profiles??'-'}`);return result;
    }catch(error){
      const result={ok:false,reason,error:error.message};setState({running:0,last_failed_at:now(),last_error:String(error.message||error),last_result_json:JSON.stringify(result)});appendLog(`수집 실패(앱은 계속 실행): ${error.stack||error.message}`);return result;
    }finally{releaseLock(lock);}
  }
  function run(reason='manual'){
    if(require('./operation_control.cjs').suspended(projectRoot))return Promise.resolve({ok:false,skipped:'operation_suspended'});
    if(runningPromise)return Promise.resolve({ok:true,skipped:'already_running'});
    runningPromise=execute(reason).finally(()=>{runningPromise=null;scheduleNext();});return runningPromise;
  }
  function updateSettings({enabled,interval_minutes}){
    if(enabled&&require('./operation_control.cjs').suspended(projectRoot))throw new Error('운영 중지 상태입니다. 자동수집을 켤 수 없습니다.');
    const interval=Number(interval_minutes);if(!allowedIntervals.has(interval))throw new Error('수집 주기는 30분, 45분, 60분 중에서 선택해 주세요.');
    const stamp=now();transaction(()=>{db.prepare(`INSERT INTO app_settings(setting_key,setting_value,updated_at) VALUES('auto_collection_enabled',?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`).run(enabled?'1':'0',stamp);db.prepare(`INSERT INTO app_settings(setting_key,setting_value,updated_at) VALUES('auto_collection_interval_minutes',?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`).run(String(interval),stamp);});
    clearTimeout(timer);timer=null;if(enabled)scheduleNext();return config();
  }
  function start(){stopped=false;setState({running:0});schedule(initialDelayMs);}
  function stop(){stopped=true;clearTimeout(timer);timer=null;}
  function waitForIdle(){return runningPromise||Promise.resolve();}
  return{start,stop,run,waitForIdle,config,publicStatus,updateSettings,lockPath};
}

module.exports={createCollectionScheduler,runChild,lastJson};

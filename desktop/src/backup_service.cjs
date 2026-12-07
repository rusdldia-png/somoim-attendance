'use strict';

const fs=require('node:fs');
const path=require('node:path');
const{now}=require('./attendance_policy.cjs');

function copyDirectory(source,destination){if(!fs.existsSync(source))return;fs.mkdirSync(destination,{recursive:true});for(const entry of fs.readdirSync(source,{withFileTypes:true})){const sourcePath=path.join(source,entry.name),destinationPath=path.join(destination,entry.name);if(entry.isDirectory())copyDirectory(sourcePath,destinationPath);else fs.copyFileSync(sourcePath,destinationPath)}}

function shouldCreateBackup(reason,kind='automatic'){
  if(kind==='manual'||kind==='major')return true;
  return /(?:^|_)(?:schema|migration|import|merge|restore|delete|replace|rebuild|reset|bulk|batch)(?:_|$)/.test(String(reason))||['before_staff_password_sync_revision','before_unsafe_web_absent_revert','before_final_capture_confirmation','before_manual_event_finalize'].includes(reason);
}

function createFullBackup(db,projectRoot,reason,kind='automatic'){
  if(!shouldCreateBackup(reason,kind))return null;
  const stamp=now().replace(/[:.]/g,'-'),root=path.join(projectRoot,'backup'),destination=path.join(root,`${stamp}_${reason}`);
  fs.mkdirSync(path.join(destination,'data'),{recursive:true});
  db.exec('PRAGMA wal_checkpoint(FULL)');
  db.exec(`VACUUM INTO '${path.join(destination,'data','attendance_stage3.sqlite').replace(/\\/g,'/').replace(/'/g,"''")}'`);
  copyDirectory(path.join(projectRoot,'data','profiles'),path.join(destination,'data','profiles'));
  const manifest={created_at:now(),reason,kind,includes:['회원 DB','프로필 이미지','출석·모임','회원정보·aliases','출석 미달 판정·예외','수동수정','확인대기']};
  fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2),'utf8');
  return destination;
}

function listBackups(projectRoot){const root=path.join(projectRoot,'backup');if(!fs.existsSync(root))return[];return fs.readdirSync(root,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&fs.existsSync(path.join(root,entry.name,'data','attendance_stage3.sqlite'))).map(entry=>{const directory=path.join(root,entry.name),manifestPath=path.join(directory,'manifest.json');let manifest={created_at:entry.name,reason:'이전 전체 백업',kind:'automatic'};try{manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'))}catch{}return{name:entry.name,dir:directory,...manifest}}).sort((a,b)=>b.name.localeCompare(a.name))}

// Settings needs only the newest backup; avoid opening every historical manifest.
function latestBackup(projectRoot){
  const root=path.join(projectRoot,'backup');
  if(!fs.existsSync(root))return null;
  const names=fs.readdirSync(root,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort((a,b)=>b.localeCompare(a));
  for(const name of names){
    const directory=path.join(root,name);
    if(!fs.existsSync(path.join(directory,'data','attendance_stage3.sqlite')))continue;
    let manifest={created_at:name,reason:'이전 전체 백업',kind:'automatic'};
    try{manifest=JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'),'utf8'))}catch{}
    return{name,dir:directory,...manifest};
  }
  return null;
}

module.exports={copyDirectory,createFullBackup,listBackups,latestBackup,shouldCreateBackup};

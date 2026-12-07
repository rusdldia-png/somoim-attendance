import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const baseline='871383b1393b1fca90f9834afe16f785de7e4176',root=resolve('.'),stamp='2026-10-20T05:00:00Z';
const memberRows=Array.from({length:83},(_,i)=>({member_id:i===0?'M0013':'QA'+i,real_name:'검증회원 '+i,app_id:'별명 '+i,aliases:'[]',status:i<69?'active':'inactive',birthday:'1990-01-01',join_date:'2025-01-01',memo:'보존'}));
memberRows.push({member_id:'OLD_EXPIRED',real_name:'삭제대상',app_id:'old-private-name',status:'inactive',join_date:'2020-01-01'});
const events=['2026-08','2026-09','2026-10'].flatMap(month=>Array.from({length:28},(_,i)=>({event_id:month+'_'+i,event_date:month+'-'+String(i+1).padStart(2,'0'),event_time:'19:00',canonical_place:'검증 암장',confirmed_count:'21',is_deleted:'0'})));
const attendance=events.flatMap((event,j)=>memberRows.map((member,i)=>({event_id:event.event_id,local_member_id:member.member_id,attendance_status:(i+j)%4===0?'attended':'absent',source:'manual_override',is_deleted:'0'})));
const profiles=memberRows.map(m=>({member_id:m.member_id,profile_id:m.member_id+'_P',drive_file_id:'current-file-'+m.member_id,representative:'1',active:'1',updated_at:stamp}));
const sheets={members:memberRows,events,attendance,exceptions:[{exception_id:'EX_KEEP',local_member_id:'QA1',reason_code:'injury',start_date:'2026-01-01',end_date:'2026-12-31',is_active:'1'}],profiles:profiles.map(p=>({...p,drive_file_id:'stale-'+p.member_id}))};
const body={version:'fixture-v1',synced_at:stamp,checked_at:stamp,source:'fixture',sheets};

async function run(before){
 const sources=new Map();if(before)for(const file of ['app/api/_viewer-projection.ts','app/api/_central-data.ts'])sources.set(resolve(file),execFileSync('git',['-c','safe.directory='+root,'show',baseline+':'+file],{encoding:'utf8'}));
 const t=await voteTestRuntime({now:Date.parse(stamp),sources});try{
  const store=t.load(resolve('app/api/_snapshot-store.ts')),privacy=t.load(resolve('app/api/_remote-privacy.ts'));await privacy.initializeRetention();
  t.sqlite.prepare('INSERT INTO member_retention_rules(member_id,status,inactive_since,erase_after,date_basis,erased_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('M0013','active','','','active_or_unknown','',stamp);
  await store.upsertSnapshotRecord('staff-central-v1',body,{},stamp);
  for(const month of ['2026-08','2026-09','2026-10']){const ids=new Set(events.filter(e=>e.event_date.startsWith(month)).map(e=>e.event_id));await store.upsertSnapshotRecord('staff-month-v1:'+month,{...body,sheets:{...sheets,attendance:attendance.filter(a=>ids.has(a.event_id))}},{},stamp)}
  await store.upsertSnapshotRecord('staff-profiles-v1',{...body,version:'profiles-v3',sheets:{profiles}},{},stamp);
  const publicEvents=events.map(({event_id,event_date,event_time,canonical_place,confirmed_count},i)=>({event_id,event_date,event_time,canonical_place,confirmed_count:i%7===0?'':confirmed_count,participant_capture_status:'temporary',applicant_count:'',unresolved_count:'',visible_profile_count:''}));
  await store.upsertSnapshotRecord('public-central-v1',{...body,sheets:{events:publicEvents}}, {},stamp);
  // Legacy schedule snapshots can contain blank totals before a retention read.
  t.sqlite.prepare("UPDATE central_data_snapshots SET body_json=? WHERE cache_key='public-central-v1'").run(JSON.stringify({...body,sheets:{events:publicEvents}}));
  t.sqlite.prepare('INSERT INTO member_retention_rules(member_id,status,inactive_since,erase_after,date_basis,erased_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('OLD_EXPIRED','inactive','2026-07-20','2026-10-20','confirmed_status_history',stamp,stamp);
  await t.drain();t.controls.queryDelayMs=35;
  const route=t.load(resolve('app/api/staff/central-data/route.ts')),pub=t.load(resolve('app/api/member/public-data/route.ts')),results=[];
  for(const month of ['2026-10','2026-09','2026-08','']){const start=t.controls.queries.length,at=performance.now(),response=await route.GET(new Request(t.origin+'/api/staff/central-data'+(month?'?month='+month:''),{headers:t.headers.staff}));assert.equal(response.status,200);const payload=await response.json();await t.drain();assert(!JSON.stringify(payload).includes('old-private-name'));assert(payload.sheets.members.some(m=>m.member_id==='M0013'));assert(payload.sheets.profiles.every(p=>p.drive_file_id.startsWith('current-file-')));
   results.push({scope:month||'full',ms:Math.round(performance.now()-at),selects:t.controls.queries.slice(start).filter(q=>/^SELECT|^WITH/.test(q)).length,payload,dataKey:response.headers.get('x-data-key')});
   const same=await route.GET(new Request(t.origin+'/api/staff/central-data'+(month?'?month='+month:''),{headers:{...t.headers.staff,'x-known-data-key':response.headers.get('x-data-key')}}));assert.equal(same.status,304);
  }
  const start=t.controls.queries.length,at=performance.now(),publicResponse=await pub.GET(new Request(t.origin+'/api/member/public-data'));assert.equal(publicResponse.status,200);const publicPayload=await publicResponse.json();await t.drain();results.push({scope:'public',ms:Math.round(performance.now()-at),selects:t.controls.queries.slice(start).filter(q=>/^SELECT|^WITH/.test(q)).length,payload:publicPayload});
  assert.equal((await route.GET(new Request(t.origin+'/api/staff/central-data?month=2026-10'))).status,401);
  t.sqlite.prepare("UPDATE staff_accounts SET active=0 WHERE member_id='TEST_STAFF'").run();assert.equal((await route.GET(new Request(t.origin+'/api/staff/central-data?month=2026-10',{headers:t.headers.staff}))).status,401,'Account revocation stays effective');
  assert.equal(t.diagnostics.length,0,t.diagnostics.join(';'));return results;
 }finally{t.close()}
}
const before=await run(true);mkdirSync('../output/viewer-speed-20261020',{recursive:true});
if(process.argv.includes('--baseline-only')){const result=before.map(({payload,dataKey,...m})=>m);writeFileSync('../output/viewer-speed-20261020/server-before.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));}
else{const after=await run(false);for(let i=0;i<before.length;i++){assert.deepEqual(after[i].payload,before[i].payload,'Response values remain identical: '+before[i].scope);assert.equal(after[i].dataKey,before[i].dataKey);assert(after[i].selects<before[i].selects,'Fewer database reads: '+before[i].scope)}const result=after.map((row,i)=>({scope:row.scope,before_ms:before[i].ms,after_ms:row.ms,before_selects:before[i].selects,after_selects:row.selects}));writeFileSync('../output/viewer-speed-20261020/server-comparison.json',JSON.stringify(result,null,2));console.log(JSON.stringify({ok:true,simulated_db_latency_ms:35,responses_identical:true,privacy_and_revocation_preserved:true,results:result}));}

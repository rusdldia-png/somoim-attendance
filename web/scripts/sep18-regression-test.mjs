import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {voteTestRuntime} from './vote-test-runtime.mjs';
import {joiningMonthExempt,newMemberBadge,attendanceTags} from '../app/attendance-policy.ts';
assert.equal(joiningMonthExempt('2026-08-28','2026-09'),false);
assert.equal(joiningMonthExempt('2026-09-01','2026-09'),true);
assert.equal(joiningMonthExempt('2026-12-31','2027-01'),false);
assert.equal(newMemberBadge('2026-09-01','2026-09','2026-09-14'),true);
assert.equal(newMemberBadge('2026-09-01','2026-09','2026-09-15'),false);
assert.equal(newMemberBadge('2026-08-28','2026-09','2026-09-10'),true);
assert.equal(newMemberBadge('2026-08-28','2026-09','2026-09-11'),false);
assert.equal(newMemberBadge('2028-02-20','2028-03','2028-03-04'),true);
assert.equal(newMemberBadge('2028-02-20','2028-03','2028-03-05'),false);
assert.equal(newMemberBadge('2026-05-02','2026-09','2026-09-18'),false);
const ex=code=>({local_member_id:'M',reason_code:code,is_active:'1',start_date:'2026-09-01',end_date:'2026-09-30'});
assert.deepEqual(attendanceTags([ex('injury'),ex('business_trip'),ex('personal')],'M','2026-09-08','2026-09','2026-09-18'),['부상','출장','예외','신규']);
assert.deepEqual(attendanceTags([{...ex('injury'),released_on:'2026-09-02'},ex('business_trip')],'M','2026-05-02','2026-10','2026-10-18'),[]);
const t=await voteTestRuntime({now:Date.parse('2026-09-18T03:00:00Z')});
try{
 const store=t.load(resolve('app/api/_snapshot-store.ts')),exporter=t.load(resolve('app/api/staff/export-attendance/route.ts')),central=t.load(resolve('app/api/staff/central-data/route.ts'));
 const members=Array.from({length:70},(_,i)=>({member_id:'M'+i,status:'active',real_name:'테스트 '+i,app_id:'id'+i,join_date:i===0?'2026-09-03':`2026-${String(i%8+1).padStart(2,'0')}-02`,birthday:'SECRET_BIRTHDAY',memo:'SECRET_MEMO'}));
 const events=[{event_id:'EV1',event_date:'2026-09-02',event_time:'19:00',canonical_place:'강남'},{event_id:'EV2',event_date:'2026-09-05',event_time:'15:00',canonical_place:'잠실'},{event_id:'EV3',event_date:'2026-08-29',event_time:'15:00',canonical_place:'종로'}];
 const sheet={members,events,attendance:[{event_id:'EV1',local_member_id:'M1',attendance_status:'attended',manual_override:'1'}],exceptions:[],profiles:[]};
 for(const month of ['2026-08','2026-09'])await store.upsertSnapshotRecord('staff-month-v1:'+month,{version:'v1',synced_at:'2026-09-18',sheets:sheet},{},'2026-09-18');
 const req=(path,role)=>new Request(t.origin+path,{headers:t.headers[role]});
 for(const role of ['anonymous','member']){
  assert.equal((await exporter.GET(req('/api/staff/export-attendance?month=2026-09',role))).status,401);
  assert.equal((await central.GET(req('/api/staff/central-data?month=2026-09',role))).status,401);
 }
 mkdirSync('output/sep18-export',{recursive:true});
 for(const month of ['2026-08','2026-09']){
  const start=performance.now(),response=await exporter.GET(req('/api/staff/export-attendance?month='+month,'staff'));
  assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/spreadsheetml/);assert.match(response.headers.get('cache-control'),/no-store/);
  const bytes=new Uint8Array(await response.arrayBuffer()),text=new TextDecoder().decode(bytes);
  assert.deepEqual([...bytes.slice(0,4)],[80,75,3,4]);assert.doesNotMatch(text,/SECRET_BIRTHDAY|SECRET_MEMO|member_id|event_id|pin_hash/);
  assert.match(text,/xSplit="5" ySplit="1"/);
  if(month==='2026-09'){assert.match(text,/<c r="F2"[^>]*><is><t xml:space="preserve"><\/t>/);assert.match(text,/O<\/t>/)}
  writeFileSync(`output/sep18-export/크루_출석표_${month}.xlsx`,bytes);
  console.log(JSON.stringify({month,bytes:bytes.length,fixtureExportMs:Math.round(performance.now()-start)}));
 }
 assert.equal((await exporter.GET(req('/api/staff/export-attendance?month=oops','staff'))).status,400);
 assert.equal((await exporter.GET(req('/api/staff/export-attendance?month=2027-01','staff'))).status,503);
 t.controls.queries.length=0;
 const response=await central.GET(req('/api/staff/central-data?month=2026-09','staff'));assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.sheets.members.length,70);assert.equal(result.sheets.attendance[0].attendance_status,'attended');assert.equal(result.sheets.attendance[0].manual_override,undefined,'unused audit fields are not sent to the viewer');
 const reads=t.controls.queries.filter(sql=>sql.includes('FROM central_data_snapshots')).length;
 assert.equal(reads,1,'no historical month reads on cold staff load');
 assert.equal(JSON.parse((await store.readSnapshotRecord('staff-month-v1:2026-09')).body_json).sheets.attendance[0].manual_override,'1','manual override stays in the authoritative snapshot');
 const cached=await central.GET(new Request(t.origin+'/api/staff/central-data?month=2026-09',{headers:{...t.headers.staff,'x-known-data-key':response.headers.get('x-data-key')}}));assert.equal(cached.status,304);
 const grace=t.load(resolve('app/api/_new-member-grace.ts'));t.controls.queries.length=0;
 assert.equal(await grace.first14Status(members[1],{sheets:sheet},'2026-09'),'unknown');assert.equal(t.controls.queries.length,0);
 const publicSource=readFileSync('app/api/_member-public.ts','utf8'),page=readFileSync('app/page.tsx','utf8');
 assert.doesNotMatch(publicSource,/first14Status|가입 후 첫 14일간/);assert.doesNotMatch(page,/first14_status|가입 첫 14일 출석 0회/);
 console.log(JSON.stringify({ok:true,scope:'joining-month exemption, 14-day badges, 4 exception tags, export auth/minimization/month, cold staff snapshot reads',snapshotReads:reads,externalNetwork:'forbidden'}));
}finally{t.close()}

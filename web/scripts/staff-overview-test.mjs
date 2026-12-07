import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const at='2026-10-26T05:00:00Z',t=await voteTestRuntime({now:Date.parse(at)});
try{
 await t.load(resolve('app/api/_remote-privacy.ts')).initializeRetention();
 const domain=t.load(resolve('app/overall-statistics.ts')),history=t.load(resolve('app/staff-history.ts'));
 assert.equal(history.staffHistoryCutoff(new Date('2026-10-25T15:00:00Z')),'2025-10-25T15:00:00.000Z');
 assert.equal(history.staffHistoryCutoff(new Date('2024-02-29T00:00:00Z')),'2023-02-27T15:00:00.000Z');
 const members=Array.from({length:75},(_,i)=>({member_id:'QA'+i,real_name:'검증 회원 '+i,app_id:'별명'+i,status:i<70?'active':'inactive',join_date:i===0?'2026-10-15':'2025-01-01'}));
 const events=Array.from({length:268},(_,i)=>({event_id:'E'+i,event_date:'2026-'+String(i%10+1).padStart(2,'0')+'-'+String(i%28+1).padStart(2,'0'),canonical_place:'암장 '+i%8,confirmed_count:i%3?'21':'',is_deleted:i===0?'1':'0'}));
 const attendance=events.flatMap((event,j)=>members.map((m,i)=>({event_id:event.event_id,local_member_id:m.member_id,attendance_status:(i+j)%4?'absent':'attended',source:'manual_override',is_deleted:i===4?'1':'0'})));
 attendance.push({...attendance[0],event_id:'missing',attendance_status:'attended'});
 attendance.push({event_id:'E1',local_member_id:'missing',attendance_status:'attended'});
 const profiles=members.map(m=>({member_id:m.member_id,drive_file_id:'file-'+m.member_id,representative:'1',active:'1',updated_at:at}));
 const body={version:'full-1',synced_at:at,checked_at:at,source:'fixture',sheets:{members,events,attendance,profiles,exceptions:[]}};
 const store=t.load(resolve('app/api/_snapshot-store.ts'));await store.upsertSnapshotRecord('staff-central-v1',body,{},at);await store.upsertSnapshotRecord('staff-profiles-v1',{...body,version:'profiles-1',sheets:{profiles}},{},at);await t.drain();
 const route=t.load(resolve('app/api/staff/central-data/route.ts'));
 const get=async(query='',role='staff',extra={})=>route.GET(new Request(t.origin+'/api/staff/central-data'+query,{headers:{...t.headers[role],...extra}}));
 const fullResponse=await get(),full=await fullResponse.json();assert.equal(fullResponse.status,200);
 const snapshotBefore=t.sqlite.prepare('SELECT * FROM central_data_snapshots ORDER BY cache_key').all();
 const manualBefore=JSON.stringify(body.sheets.attendance);
 const start=performance.now(),response=await get('?summary=statistics'),summary=await response.json(),elapsed=performance.now()-start;
 assert.equal(response.status,200);assert.equal(summary.sheets.attendance.length,0);assert.equal(summary.sheets.events.length,0);assert.equal(summary.sheets.members.length,5);
 // Independent reference: the original Stats screen's filters/counts and ordering.
 const es=full.sheets.events.filter(e=>e.is_deleted!=='1'),ats=full.sheets.attendance.filter(a=>a.is_deleted!=='1'),ms=full.sheets.members,em=new Map(es.map(e=>[e.event_id,e])),mm=new Map(ms.map(m=>[m.member_id,m]));
 const valid=ats.filter(a=>{const e=em.get(a.event_id),m=mm.get(a.local_member_id);return a.attendance_status==='attended'&&e&&m&&(!m.join_date||e.event_date>=m.join_date)});
 const total=es.reduce((sum,e)=>sum+(e.confirmed_count!==undefined&&e.confirmed_count!==''&&Number.isFinite(Number(e.confirmed_count))?Number(e.confirmed_count):new Set(ats.filter(a=>a.event_id===e.event_id&&a.attendance_status==='attended'&&mm.has(a.local_member_id)).map(a=>a.local_member_id)).size),0);
 assert.equal(summary.statistics.totalEvents,es.length);assert.equal(summary.statistics.totalParticipants,total);assert.equal(summary.statistics.activeCount,70);
 assert.deepEqual(summary.statistics.memberRanks,ms.filter(m=>m.status==='active').map(m=>({memberId:m.member_id,count:valid.filter(a=>a.local_member_id===m.member_id).length})).sort((a,b)=>b.count-a.count).slice(0,5));
 assert.deepEqual(summary.statistics,JSON.parse(JSON.stringify(domain.overallStatistics(full.sheets))));
 assert.equal((await get('?summary=statistics','staff',{'x-known-data-key':response.headers.get('x-data-key')})).status,304);
 assert.equal((await get('?summary=statistics','member')).status,401);
 assert.deepEqual(t.sqlite.prepare('SELECT * FROM central_data_snapshots ORDER BY cache_key').all(),snapshotBefore);assert.equal(JSON.stringify(body.sheets.attendance),manualBefore);
 const fullBytes=Buffer.byteLength(JSON.stringify(full)),summaryBytes=Buffer.byteLength(JSON.stringify(summary));assert(summaryBytes<fullBytes/20);
 // Current profile changes must also invalidate summary cache keys.
 await store.upsertSnapshotRecord('staff-profiles-v1',{...body,version:'profiles-2',sheets:{profiles}},{},at);
 const profileResponse=await get('?summary=statistics','staff',{'x-known-data-key':response.headers.get('x-data-key')});assert.equal(profileResponse.status,200);
 // A policy update can change visible members without changing the source version.
 t.sqlite.prepare('INSERT INTO member_retention_rules(member_id,status,inactive_since,erase_after,date_basis,erased_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('QA1','inactive','2026-07-26','2026-10-26','confirmed_status_history',at,at);
 const privateResponse=await get('?summary=statistics','staff',{'x-known-data-key':profileResponse.headers.get('x-data-key')});assert.equal(privateResponse.status,200);const privateSummary=await privateResponse.json();assert(!privateSummary.sheets.members.some(m=>m.member_id==='QA1'));assert.equal(privateSummary.statistics.totalParticipants,total);
 const requests=t.load(resolve('app/api/requests/route.ts')),operations=t.load(resolve('app/api/operations/route.ts'));
 const staffGet=async(query='scope=staff')=>requests.GET(new Request(t.origin+'/api/requests?'+query,{headers:t.headers.staff}));await staffGet();
 const insert=t.sqlite.prepare(`INSERT INTO change_requests(id,requester_key,requester_name,request_type,member_id,event_id,current_value,requested_value,reason,status,created_at,updated_at) VALUES(?,'staff:TEST_STAFF','테스트 운영진','attendance','QA1','E1','absent','attended','보존 검증',?,?,?)`);
 const cutoff=history.staffHistoryCutoff();
 for(const [id,status,created] of [['old-completed','completed','2025-10-25T14:59:59.999Z'],['boundary','completed',cutoff],['old-pending','pending','2024-01-01T00:00:00Z'],['old-conflict','conflict','2024-01-01T00:00:00Z'],['new-rejected','rejected',at]])insert.run(id,status,created,created);
 const requestBefore=t.sqlite.prepare('SELECT * FROM change_requests ORDER BY id').all();
 const all=(await(await staffGet()).json()).rows;assert(!all.some(r=>r.id==='old-completed'));assert.equal(all.length,4);
 const pending=(await(await staffGet('scope=staff&pending=1')).json()).rows;assert.deepEqual(pending.map(r=>r.id).sort(),['old-conflict','old-pending']);
 // The non-staff-scope API retains the complete original history for the existing requester.
 const own=(await(await staffGet('requester_key=staff%3ATEST_STAFF')).json()).rows;assert.equal(own.length,5);
 await operations.GET(new Request(t.origin+'/api/operations',{headers:t.headers.staff}));
 const audit=t.load(resolve('app/api/_audit.ts'));
 for(const id of ['old-completed','old-pending'])await audit.recordAudit(t.db,{id:'TEST_STAFF',name:'테스트 운영진'},{action:'출석 수정 요청',target:id,before:'absent',after:'attended',status:id==='old-pending'?'pending':'completed',at:'2024-01-01T00:00:00Z'});
 await audit.recordAudit(t.db,{id:'TEST_STAFF',name:'테스트 운영진'},{action:'투표 마감',target:'keep-vote',status:'completed',at:'2024-01-01T00:00:00Z'});
 const auditBefore=t.sqlite.prepare('SELECT * FROM operator_audit_logs ORDER BY log_id').all();
 const records=(await(await operations.GET(new Request(t.origin+'/api/operations',{headers:t.headers.staff}))).json()).rows;
 assert(!records.some(r=>r.target==='old-completed'));assert(records.some(r=>r.target==='old-pending'));assert(records.some(r=>r.target==='keep-vote'));
 assert.deepEqual(t.sqlite.prepare('SELECT * FROM change_requests ORDER BY id').all(),requestBefore);assert.deepEqual(t.sqlite.prepare('SELECT * FROM operator_audit_logs ORDER BY log_id').all(),auditBefore);
 assert.deepEqual(JSON.parse(JSON.stringify(domain.overallStatistics({members:[],events:[],attendance:[]}))),{totalEvents:0,totalParticipants:0,activeCount:0,months:[],places:[],memberRanks:[]});
 t.sqlite.prepare("UPDATE staff_accounts SET active=0 WHERE member_id='TEST_STAFF'").run();assert.equal((await get('?summary=statistics')).status,401);
 await t.drain();assert.equal(t.diagnostics.length,0,t.diagnostics.join(';'));
 const result={ok:true,fullBytes,summaryBytes,reductionPercent:Math.round((1-summaryBytes/fullBytes)*10000)/100,summaryFixtureMs:Math.round(elapsed),statisticsIdentical:true,pendingAndCutoffBoundary:true,originalRequestsAndAuditPreserved:true,snapshotsAndManualOverridesPreserved:true};
 mkdirSync('../output/staff-overview-20261026',{recursive:true});writeFileSync('../output/staff-overview-20261026/targeted-test.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{t.close()}

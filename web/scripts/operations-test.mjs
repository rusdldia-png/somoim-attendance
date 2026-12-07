import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {voteTestRuntime} from './vote-test-runtime.mjs';

export async function seedOperations(t){
 const route=t.load(resolve('app/api/operations/route.ts')),requests=t.load(resolve('app/api/requests/route.ts'));
 const month=new Date().toISOString().slice(0,7),created=month+'-10T01:00:00.000Z',approved=month+'-10T01:01:00.000Z';
 await requests.GET(new Request(t.origin+'/api/requests?scope=staff',{headers:t.headers.staff}));
 const insertRequest=t.sqlite.prepare(`INSERT INTO change_requests(id,request_group_id,requester_key,requester_name,request_type,member_id,event_id,current_value,requested_value,reason,start_date,end_date,status,created_at,updated_at) VALUES(?,?,'staff:TEST_STAFF','테스트 운영진',?,?,?,?,?,?,?,?,?,?,?)`);
 for(let i=0;i<8;i++)insertRequest.run('REQ_fixture_'+i,'REQGROUP_fixture_long_012345678901234567890123456789','attendance',i%2?'TEST_OTHER':'TEST_STAFF','FIXTURE_EVENT_'+i,i<3?'absent':'attended',i<3?'attended':'absent','출석표 일괄 정정','','','completed',created,approved);
 insertRequest.run('REQ_release',null,'exception_release','TEST_STAFF',null,'','','회복되어 예외 해제','','','completed',created,approved);
 insertRequest.run('REQ_exception',null,'exception','TEST_OTHER',null,'','','부상',month+'-01',month+'-30','pending',created,created);
 const audit=t.load(resolve('app/api/_audit.ts'));
 const actor={id:'TEST_STAFF',name:'테스트 운영진'};
 for(const [action,target,before,after,content,at] of [
  ['출석 변경 요청','REQGROUP_fixture_long_012345678901234567890123456789','batch','8건','출석표 일괄 정정',created],
  ['요청 일괄 승인','REQGROUP_fixture_long_012345678901234567890123456789','pending','completed','8건 · attendance',approved],
  ['요청 승인','REQ_fixture_0','pending','completed','attendance',approved],
  ['부상/예외 해제 신청','TEST_STAFF','','','회복되어 예외 해제',created],
  ['요청 승인','REQ_release','pending','completed','exception_release',approved],
  ['부상/예외 요청','TEST_OTHER','','','부상',created],
  ['프로필 업로드/변경','unknown_long_target_'.repeat(12),'이전 사진','새 사진','사유가 있어도 변경 전후를 표시',created],
  ['운영진 로그인 성공','staff-auth:fixture','','','',created],
  ['과거 기록','REQ_missing','','','원본 요청을 찾을 수 없는 기존 기록',month+'-09T01:00:00.000Z']
 ])await audit.recordAudit(t.db,action.includes('승인')?audit.mainProgramActor:actor,{action,target,before,after,content,status:'completed',at});
 return {route,month,created,approved};
}

async function main(){
 const t=await voteTestRuntime();
 try{
  const {route,month,approved}=await seedOperations(t);
  const get=async(role='staff',value=month)=>route.GET(new Request(t.origin+'/api/operations?month='+value,{headers:t.headers[role]}));
  assert.equal((await get('anonymous')).status,401);assert.equal((await get('member')).status,401);
  const response=await get();assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const data=await response.json(),rows=data.rows;assert.equal(rows.length,9);
  const batch=rows.find(row=>row.action_type==='출석 변경 요청');assert.equal(batch.requests.length,8);
  assert.equal(rows.find(row=>row.action_type==='요청 일괄 승인').requests.length,8);
  assert.equal(rows.find(row=>row.target==='REQ_fixture_0').requests[0].requested_value,'attended');
  assert.equal(rows.find(row=>row.action_type==='부상/예외 해제 신청').requests[0].request_type,'exception_release');
  assert.equal(rows.find(row=>row.target==='REQ_missing').requests.length,0);
  const display=t.load(resolve('app/operation-display.ts'));
  assert.equal(display.operationChange(batch),'불참 → 출석 3건 · 출석 → 불참 5건');
  assert.equal(display.operationChange(rows.find(row=>row.target==='REQ_fixture_0')),'불참 → 출석');
  assert.equal(display.operationChange(rows.find(row=>row.target==='REQ_release')),'적용 중 예외 해제');
  assert.match(display.operationChange(rows.find(row=>row.action_type==='부상/예외 요청')),/부상 · .* ~ /);
  assert.equal(display.operationChange(rows.find(row=>row.action_type==='프로필 업로드/변경')),'이전 사진 → 새 사진');
  assert.equal(display.operationRequestChange({request_type:'member_update',requested_value:'{bad'}),'변경 내용을 확인할 수 없습니다.');
  assert.equal(display.operationRequestChange({request_type:'member_update',requested_value:'{"phone_number":"01012345678","aliases":"새 별명"}'}),'전화번호: ***-5678 · 별칭: 새 별명');
  // A partial approval must not claim that the rest of the group was approved.
  t.sqlite.prepare('UPDATE change_requests SET updated_at=? WHERE id=?').run(month+'-10T01:02:00.000Z','REQ_fixture_7');
  const partial=(await (await get()).json()).rows.find(row=>row.action_type==='요청 일괄 승인');assert.equal(partial.requests.length,0);
  t.sqlite.prepare('UPDATE change_requests SET updated_at=? WHERE id=?').run(approved,'REQ_fixture_7');
  // Single-member logs only match the original timestamp, actor and request type.
  t.sqlite.prepare("UPDATE operator_audit_logs SET operator_id='someone-else' WHERE action_type='부상/예외 해제 신청'").run();
  assert.equal((await (await get()).json()).rows.find(row=>row.action_type==='부상/예외 해제 신청').requests.length,0);
  const before=t.sqlite.prepare('SELECT * FROM operator_audit_logs ORDER BY log_id').all();
  const requestBefore=t.sqlite.prepare('SELECT * FROM change_requests ORDER BY id').all();
  for(const action of ['checked','read','delete']){
   const saved=await route.PUT(new Request(t.origin+'/api/operations',{method:'PUT',headers:{origin:t.origin,...t.headers.staff},body:JSON.stringify({log_id:batch.log_id,action})}));assert.equal(saved.status,200);
   const list=(await (await get()).json()).rows;
   if(action==='delete')assert.ok(!list.some(row=>row.log_id===batch.log_id));else assert.equal(list.find(row=>row.log_id===batch.log_id).review_status,action);
  }
  assert.deepEqual(t.sqlite.prepare('SELECT * FROM operator_audit_logs ORDER BY log_id').all(),before);
  assert.deepEqual(t.sqlite.prepare('SELECT * FROM change_requests ORDER BY id').all(),requestBefore);
  assert.equal((await (await get('staff','2000-01')).json()).rows.length,0);
  await t.drain();
  console.log('PASS: request links, partial approvals, readable changes, fallback, month filter, staff access, review actions and original-data preservation');
 }finally{t.close()}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)await main();

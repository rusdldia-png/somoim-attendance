import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';
const t=await voteTestRuntime({sources:new Map([[resolve('app/api/_central-sheet.ts'),"export async function replaceSheet(){return true}"]])});
try{
 const route=t.load(resolve('app/api/requests/route.ts'));
 const call=(role,body)=>route.POST(new Request(t.origin+'/api/requests',{method:'POST',headers:{origin:t.origin,'content-type':'application/json',...t.headers[role]},body:JSON.stringify(body)}));
 const body={request_type:'event_add',reason:'테스트',requested_value:JSON.stringify({event_date:'2026-10-03',event_time:'15:00',place:'테스트 암장',title:'테스트',notes:'메모'})};
 for(const role of ['anonymous','member'])assert.notEqual((await call(role,body)).status,200);
 for(const value of [{event_date:'2026-02-30',place:'암장'},{event_date:'2026-10-03',place:''},{event_date:'2026-10-03',place:'암장',event_time:'25:00'}])assert.equal((await call('staff',{...body,requested_value:JSON.stringify(value)})).status,400);
 assert.equal((await call('staff',body)).status,200);
 const row=t.sqlite.prepare("SELECT * FROM change_requests WHERE request_type='event_add'").get();assert.match(row.event_id,/^STAFF_/);assert.equal(row.staff_verified,1);assert.equal(row.requester_name,'테스트 운영진');assert.equal(JSON.parse(row.requested_value).place,'테스트 암장');
 const participant={request_type:'participant_add',member_id:'TEST_MEMBER',event_id:'TEST_EVENT'};
 for(const role of ['anonymous','member'])assert.notEqual((await call(role,participant)).status,200);
 assert.equal((await call('staff',{...participant,event_id:''})).status,400);
 assert.equal((await call('staff',participant)).status,200);
 const added=t.sqlite.prepare("SELECT * FROM change_requests WHERE request_type='participant_add'").get();
 assert.equal(added.reason,'추가 참가 요청');assert.equal(added.staff_verified,1);assert.equal(added.status,'pending');
 assert.equal((await call('staff',participant)).status,409);
 assert.equal((await call('staff',{...participant,event_id:'SECOND_EVENT',reason:'  '})).status,200);
 assert.equal((await call('staff',{request_type:'withdrawal',member_id:'TEST_MEMBER'})).status,400);
 console.log('PASS staff-only event add and participant add without reason; duplicate, missing event and other required reasons preserved');
}finally{t.close()}

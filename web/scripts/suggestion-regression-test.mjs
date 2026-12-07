// Real route/auth/SQL, disposable data only. Never submits a production suggestion.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {voteTestRuntime} from './vote-test-runtime.mjs';
const tests=[],test=(name,run)=>tests.push({name,run});
const body=(content='격리 테스트 건의')=>({content,submission_key:crypto.randomUUID()});
const count=t=>t.sqlite.prepare('SELECT COUNT(*) n FROM anonymous_suggestions').get().n;
const records=t=>t.sqlite.prepare('SELECT * FROM anonymous_suggestions').all();
async function fixture(){
 const t=await voteTestRuntime(),route=t.load(resolve('app/api/suggestions/route.ts'));
 t.domain=t.load(resolve('app/suggestion-domain.ts'));t.helper=t.load(resolve('app/api/_suggestions.ts'));
 t.send=(method,value,role='member',extra={})=>route[method](new Request(`${t.origin}/api/suggestions`,{method,headers:{origin:t.origin,'content-type':'application/json',...t.headers[role],...extra},...(method==='GET'?{}:{body:typeof value==='string'?value:JSON.stringify(value)})}));
 await t.send('GET',undefined,'staff');return t;
}
test('anonymous/member cannot read or moderate; staff can read',async t=>{
 for(const role of ['anonymous','member']){assert.equal((await t.send('GET',undefined,role)).status,401);assert.equal((await t.send('PUT',{status:'hidden',suggestion_id:'nope'},role)).status,401)}
 assert.equal((await t.send('POST',body(),'anonymous')).status,401);
 const response=await t.send('GET',undefined,'staff');assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
});
test('member CSRF and staff cross-origin moderation denied',async t=>{
 assert.equal((await t.send('POST',body(),'member',{'x-member-csrf':'bad'})).status,401);
 assert.equal((await t.send('POST',body(),'member',{origin:'https://untrusted.invalid'})).status,401);
 for(const extra of [{origin:'https://untrusted.invalid'},{'x-staff-request':''}])assert.equal((await t.send('PUT',{status:'hidden',suggestion_id:'missing'},'staff',extra)).status,403);
 assert.equal(count(t),0);
});
test('one submit and stable-key retries create exactly one',async t=>{
 const value=body();assert.equal((await (await t.send('POST',value)).json()).duplicate,false);
 for(let i=0;i<8;i++)assert.equal((await (await t.send('POST',value)).json()).duplicate,true);
 assert.equal(count(t),1);assert.equal(t.sqlite.prepare('SELECT request_count FROM security_rate_limits').get().request_count,1);
});
test('parallel identical requests insert once atomically',async t=>{
 const value=body(),results=await Promise.all(Array.from({length:10},()=>t.send('POST',value)));
 assert.ok(results.every(r=>r.status===200));assert.equal(count(t),1);
});
test('new keys and legacy clients deduplicate same session/content for ten minutes',async t=>{
 const results=await Promise.all([t.send('POST',body()),t.send('POST',body()),t.send('POST',{content:'격리 테스트 건의'})]);
 assert.ok(results.every(r=>r.status===200));assert.equal(count(t),1);
});
test('different content is never dropped even with same client key',async t=>{
 const a=body();await t.send('POST',a);await t.send('POST',{...a,content:'별개의 건의 내용'});assert.equal(count(t),2);
});
test('independent sessions retain separate opinions; presentation shows count',async t=>{
 const a=body();await t.send('POST',a);const second=await t.memberAuth.createMemberSession();
 assert.equal((await t.send('POST',a,'member',{cookie:`ddoraiming_member_session=${second.token}`,'x-member-csrf':second.payload.csrf})).status,200);
 assert.equal(count(t),2);const data=await (await t.send('GET',undefined,'staff')).json();assert.equal(data.rows.length,1);assert.equal(data.rows[0].duplicate_count,2);assert.equal(data.rows[0].suggestion_ids.length,2);
});
test('after ten minutes new key allows another; original key remains idempotent',async t=>{
 const a=body();await t.send('POST',a);t.sqlite.prepare('UPDATE anonymous_suggestions SET created_at=?').run(new Date(Date.now()-601_000).toISOString());
 assert.equal((await (await t.send('POST',a)).json()).duplicate,true);assert.equal(count(t),1);
 assert.equal((await (await t.send('POST',body())).json()).duplicate,false);assert.equal(count(t),2);
});
test('normalizes edge whitespace/CRLF without conflating distinct messages',async t=>{
 await t.send('POST',body('  첫 줄\r\n둘째 줄  '));await t.send('POST',body('첫 줄\n둘째 줄'));assert.equal(count(t),1);assert.equal(records(t)[0].content,'첫 줄\n둘째 줄');
});
test('invalid JSON, types, key and size rejected before save',async t=>{
 for(const value of ['{',null,[],{content:42},{content:'a'},{content:'a'.repeat(2001)},{content:'내용',submission_key:{}},{content:'내용',submission_key:'x'}])assert.equal((await t.send('POST',value)).status,400);
 assert.equal(count(t),0);
});
test('failed insert reports failure; retry then saves once',async t=>{
 t.sqlite.exec("CREATE TRIGGER fail_suggestion BEFORE INSERT ON anonymous_suggestions BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
 const a=body();assert.equal((await t.send('POST',a)).status,503);assert.equal(count(t),0);t.sqlite.exec('DROP TRIGGER fail_suggestion');
 assert.equal((await t.send('POST',a)).status,200);assert.equal(count(t),1);
});
test('mirror failure after commit is not reported as submission failure',async t=>{
 const response=await t.send('POST',body());assert.equal(response.status,200);await t.drain();assert.equal(count(t),1);assert.ok(t.diagnostics.some(x=>x.includes('suggestion sheet sync failed')));
});
test('rate limit retains basic spam protection but accepted retry succeeds',async t=>{
 const first=body('내용 0');await t.send('POST',first);for(let i=1;i<5;i++)assert.equal((await t.send('POST',body(`내용 ${i}`))).status,200);
 assert.equal((await t.send('POST',body('내용 6'))).status,429);assert.equal((await t.send('POST',first)).status,200);assert.equal(count(t),5);
});
test('historical duplicate groups preserve all original rows and moderation IDs',async t=>{
 const insert=t.sqlite.prepare('INSERT INTO anonymous_suggestions VALUES(?,?,?,?,?,?)'),now=Date.now();
 for(const [i,content,status,hidden,age] of [[1,'첫 건의','new',0,0],[2,'첫 건의','reviewing',0,700],[3,'둘째 건의','new',0,0],[4,'둘째 건의','new',0,1000],[5,'둘째 건의','new',0,1100],[6,'별도 건의','new',0,0],[7,'첫 건의','new',1,0],[8,'첫 건의','completed',0,121000]]){const stamp=new Date(now-age).toISOString();insert.run(`old-${i}`,content,status,hidden,stamp,stamp)}
 const rows=(await (await t.send('GET',undefined,'staff')).json()).rows;assert.equal(rows.length,4);assert.deepEqual(rows.map(r=>r.duplicate_count).sort(),[1,1,2,3]);assert.equal(count(t),8);
 const grouped=rows.find(r=>r.content==='둘째 건의');assert.equal((await t.send('PUT',{suggestion_ids:grouped.suggestion_ids,status:'completed',operator_name:'forged'},'staff')).status,200);
 assert.equal(t.sqlite.prepare("SELECT COUNT(*) n FROM anonymous_suggestions WHERE content='둘째 건의' AND status='completed'").get().n,3);
 const logs=t.sqlite.prepare('SELECT operator_id,operator_name FROM operator_audit_logs').all();assert.equal(logs.length,3);assert.ok(logs.every(r=>r.operator_id==='TEST_STAFF'&&r.operator_name==='테스트 운영진'));
 assert.equal((await t.send('PUT',{suggestion_ids:grouped.suggestion_ids,status:'hidden'},'staff')).status,200);assert.equal(count(t),8);assert.equal((await (await t.send('GET',undefined,'staff')).json()).rows.length,3);
});
test('malformed moderation input and nonexistent IDs fail safely',async t=>{
 for(const value of [null,'{',{status:'no'},{status:'hidden',suggestion_ids:[{}]},{status:'hidden',suggestion_ids:'not-array'},{status:'hidden',suggestion_id:"x' OR 1=1"}])assert.equal((await t.send('PUT',value,'staff')).status,400);
 assert.equal((await t.send('PUT',{status:'hidden',suggestion_id:'missing'},'staff')).status,404);
});
test('sidebar counts same groups and is staff-only',async t=>{
 t.sqlite.exec('CREATE TABLE change_requests(id TEXT,request_group_id TEXT,status TEXT);CREATE TABLE change_request_view_states(request_id TEXT,hidden INTEGER)');
 const a=body();await t.send('POST',a);const row=records(t)[0];t.sqlite.prepare('INSERT INTO anonymous_suggestions VALUES(?,?,?,?,?,?)').run('legacy-copy',row.content,'new',0,row.created_at,row.updated_at);
 const alert=t.load(resolve('app/api/staff/alert-counts/route.ts'));
 for(const role of ['member','anonymous','staff']){const r=await alert.GET(new Request(`${t.origin}/api/staff/alert-counts`,{headers:t.headers[role]}));assert.equal(r.status,role==='staff'?200:401);if(role==='staff')assert.equal((await r.json()).suggestions,1)}
 assert.equal(count(t),2);
});
test('stored anonymity and text rendering are maintained',async t=>{
 const text='<img src=x onerror="alert(1)">';await t.send('POST',body(text));const data=await (await t.send('GET',undefined,'staff')).json();
 assert.equal(data.rows[0].content,text);assert.deepEqual(Object.keys(data.rows[0]).sort(),['content','created_at','duplicate_count','hidden','status','suggestion_id','suggestion_ids','updated_at'].sort());
 const source=readFileSync('app/page.tsx','utf8').split('function Suggestions(')[1].split('function ')[0];
 const full=readFileSync('app/page.tsx','utf8');assert.ok(full.includes('<p>{row.content}</p>'));assert.ok(!source.includes('dangerouslySetInnerHTML'));
 assert.ok(!JSON.stringify(data).includes(t.headers.member.cookie));
});
test('submit guard blocks immediate second action and keeps retry key',async t=>{
 const guard=t.domain.createSuggestionSubmitGuard(),key=guard.begin('내용');assert.ok(key);assert.equal(guard.begin('내용'),null);guard.finish();assert.equal(guard.begin('내용'),key);guard.finish();assert.notEqual(guard.begin('다른 내용'),key);
});
test('dedup checks use indexed ID lookups, not full Sheet reads',async t=>{
 await t.send('POST',body());const sql=t.controls.queries.find(x=>x.startsWith('SELECT suggestion_id FROM anonymous_suggestions WHERE suggestion_id=?'));
 const plan=t.sqlite.prepare('EXPLAIN QUERY PLAN '+sql).all('a','a','b','2026-01-01');assert.ok(plan.some(r=>/USING INDEX/.test(r.detail)));assert.ok(!plan.some(r=>/SCAN anonymous_suggestions/.test(r.detail)));
});
let failed=0;for(const {name,run} of tests){const t=await fixture();try{await run(t);console.log(`PASS ${name}`)}catch(error){failed++;console.error(`FAIL ${name}: ${error.stack}`)}finally{await t.drain();t.close()}}
console.log(`${tests.length-failed}/${tests.length} suggestion checks passed (isolated SQLite; production records untouched)`);if(failed)process.exitCode=1;

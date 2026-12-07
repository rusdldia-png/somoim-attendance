import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const tests=[],test=(name,run)=>tests.push({name,run});
const post=(extra={})=>({action:'create',title:'테스트 건의 제목',content:'테스트 건의 본문',visibility:'private',password:'test1234',submission_key:crypto.randomUUID(),...extra});
const number=(t,table)=>t.sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
async function fixture(){const t=await voteTestRuntime(),route=t.load(resolve('app/api/suggestion-board/route.ts'));
 t.send=(method,body,role='member',query='',extra={})=>route[method](new Request(`${t.origin}/api/suggestion-board${query}`,{method,headers:{origin:t.origin,'content-type':'application/json',...t.headers[role],...extra},...(method==='GET'?{}:{body:typeof body==='string'?body:JSON.stringify(body)})}));
 t.create=async body=>{const response=await t.send('POST',body);assert.equal(response.status,200,await response.clone().text());return response.json()};return t;
}
test('public list is available without login, with no private body/title/hash/actor/session',async t=>{
 const privatePost=await t.create(post({title:'SECRET_TITLE',content:'SECRET_BODY'}));await t.create(post({title:'공개 제목',content:'공개 본문',visibility:'public'}));
 for(const role of ['anonymous','member','staff']){const r=await t.send('GET',null,role);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);const data=await r.json();assert.equal(data.rows.length,2);const row=data.rows.find(x=>x.id===privatePost.id);assert.equal(row.title,'비공개');assert.deepEqual(Object.keys(row).sort(),['id','title','visibility','status','created_at','reply_count'].sort());assert.doesNotMatch(JSON.stringify(data),/SECRET_|password|salt|operator|suggestion_id|session|TEST_STAFF/)}
});
test('private titles stay masked in staff/public lists and appear only in authorized details',async t=>{
 const {id}=await t.create(post({title:'PRIVATE_TITLE_SENTINEL',content:'PRIVATE_BODY_SENTINEL'}));
 await t.create(post({visibility:'public',title:'PUBLIC_TITLE_SENTINEL'}));
 for(const [role,query] of [['anonymous',''],['member',''],['staff','?scope=staff']]){
  const response=await t.send('GET',null,role,query);assert.equal(response.status,200);
  const data=await response.json();assert.equal(data.rows.find(row=>row.id===id).title,'비공개');
  assert.ok(data.rows.some(row=>row.title==='PUBLIC_TITLE_SENTINEL'));
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE_|password|salt/);
 }
 for(const role of ['anonymous','member']){
  const denied=await t.send('GET',null,role,`?id=${id}`);assert.equal(denied.status,403);assert.doesNotMatch(await denied.text(),/PRIVATE_/);
 }
 const wrong=await t.send('POST',{action:'unlock',id,password:'wrong'});assert.equal(wrong.status,403);assert.doesNotMatch(await wrong.text(),/PRIVATE_/);
 const unlocked=await(await t.send('POST',{action:'unlock',id,password:'test1234'})).json();
 assert.equal(unlocked.title,'PRIVATE_TITLE_SENTINEL');assert.equal(unlocked.content,'PRIVATE_BODY_SENTINEL');
 const staff=await(await t.send('GET',null,'staff',`?scope=staff&id=${id}`)).json();assert.equal(staff.title,'PRIVATE_TITLE_SENTINEL');
 assert.doesNotMatch(await(await t.send('GET',null,'staff','?scope=staff')).text(),/PRIVATE_/);
 const source=readFileSync('app/suggestion-board.tsx','utf8');
 assert.ok(source.includes("<strong>{row.visibility==='private'?'비공개':row.title}</strong>"),'UI also masks legacy list payloads for every role');
});
test('private titles remain masked on subsequent pages for public and staff scopes',async t=>{
 const a=t.sqlite.prepare('INSERT INTO anonymous_suggestions VALUES(?,?,?,?,?,?)'),p=t.sqlite.prepare('INSERT INTO suggestion_board_posts VALUES(?,?,?,?,?,?,?)');
 for(let i=0;i<22;i++){const stamp=new Date(1700000000000+i*1000).toISOString();a.run(`private-page-${i}`,'PRIVATE_BODY','new',0,stamp,stamp);p.run(`private-page-${i}`,crypto.randomUUID(),`PRIVATE_TITLE_${i}`,'private','salt','hash',stamp)}
 for(const [role,scope] of [['anonymous','public'],['staff','staff']]){
  const first=await(await t.send('GET',null,role,`?scope=${scope}`)).json();assert.equal(first.rows.length,20);
  const last=await(await t.send('GET',null,role,`?scope=${scope}&cursor=${encodeURIComponent(first.next_cursor)}`)).json();assert.equal(last.rows.length,2);
  for(const page of [first,last]){assert.ok(page.rows.every(row=>row.title==='비공개'));assert.doesNotMatch(JSON.stringify(page),/PRIVATE_|password|salt/)}
 }
});
test('staff list and private details reject anonymous/member even if claiming role/name',async t=>{
 const {id}=await t.create(post());for(const role of ['anonymous','member']){assert.equal((await t.send('GET',null,role,'?scope=staff')).status,401);assert.equal((await t.send('GET',null,role,`?scope=staff&id=${id}`,{'x-staff-request':'1',operator_name:'forged-staff'})).status,401);assert.equal((await t.send('GET',null,role,`?id=${id}`)).status,403)}
 const staff=await t.send('GET',null,'staff',`?scope=staff&id=${id}`);assert.equal(staff.status,200);assert.equal((await staff.json()).content,'테스트 건의 본문');
});
test('public details allow read only, never disclose internal IDs or staff identity',async t=>{
 const {id}=await t.create(post({visibility:'public'}));const response=await t.send('GET',null,'anonymous',`?id=${id}`);assert.equal(response.status,200);assert.equal((await response.json()).content,'테스트 건의 본문');
 assert.equal((await t.send('POST',{action:'reply',id,content:'위조 답변',submission_key:crypto.randomUUID()},'anonymous')).status,401);
 assert.equal((await t.send('POST',{action:'reply',id,content:'위조 답변',submission_key:crypto.randomUUID(),operator_name:'운영진'},'member')).status,403);
});
test('CSRF, missing session, and cross-origin writes rejected',async t=>{
 for(const [role,headers] of [['anonymous',{}],['member',{'x-member-csrf':''}],['member',{origin:'https://evil.example'}]])assert.equal((await t.send('POST',post(),role,'',headers)).status,401);
 const {id}=await t.create(post());const body={action:'reply',id,content:'정상 답변',submission_key:crypto.randomUUID()};
 assert.equal((await t.send('POST',body,'staff','',{origin:'https://evil.example'})).status,403);assert.equal((await t.send('POST',body,'staff','',{'x-staff-request':''})).status,403);assert.equal(number(t,'suggestion_board_replies'),0);
});
test('private password is salted PBKDF2, accepts correct only, not persisted in cleartext',async t=>{
 const {id}=await t.create(post());const stored=t.sqlite.prepare('SELECT * FROM suggestion_board_posts').get();assert.equal(stored.password_hash.length,64);assert.ok(stored.password_salt);assert.doesNotMatch(JSON.stringify(stored),/test1234/);
 const body={action:'unlock',id,password:'wrong'};assert.equal((await t.send('POST',body)).status,403);body.password='test1234';const response=await t.send('POST',body);assert.equal(response.status,200);assert.equal((await response.json()).content,'테스트 건의 본문');assert.equal((await t.send('GET',null,'member',`?id=${id}`)).status,403,'Unlock does not turn a private URL into a public one');
});
test('unlocking one post does not unlock another; forged grant does not bypass IDOR',async t=>{
 const a=await t.create(post()),b=await t.create(post({title:'다른 비밀',password:'different'}));assert.equal((await t.send('POST',{action:'unlock',id:a.id,password:'test1234'})).status,200);
 assert.equal((await t.send('POST',{action:'unlock',id:b.id,password:'test1234',unlocked:true,role:'staff'})).status,403);
 assert.equal((await t.send('GET',null,'member',`?id=${b.id}&unlocked=1`)).status,403);
});
test('private posts and replies remain private after staff reply, public author only 운영진',async t=>{
 const {id}=await t.create(post());const reply={action:'reply',id,content:'SECRET_REPLY',submission_key:crypto.randomUUID(),operator_name:'forged',operator_id:'forged'};
 assert.equal((await t.send('POST',reply,'staff')).status,200);const audit=t.sqlite.prepare('SELECT * FROM operator_audit_logs').get();assert.equal(audit.operator_id,'TEST_STAFF');assert.equal(audit.operator_name,'테스트 운영진');assert.doesNotMatch(JSON.stringify(audit),/test1234|SECRET_REPLY|forged/);
 const response=await t.send('POST',{action:'unlock',id,password:'test1234'}),data=await response.json();assert.equal(data.replies[0].author,'운영진');assert.equal(data.replies[0].content,'SECRET_REPLY');assert.doesNotMatch(JSON.stringify(data),/테스트 운영진|TEST_STAFF|operator_id|password/);
 const list=await (await t.send('GET',null,'anonymous')).json();assert.equal(list.rows[0].reply_count,1);assert.doesNotMatch(JSON.stringify(list),/SECRET_REPLY/);assert.equal((await t.send('GET',null,'anonymous',`?id=${id}`)).status,403);
});
test('reply retries and double taps are atomic and logged once',async t=>{
 const {id}=await t.create(post({visibility:'public'})),body={action:'reply',id,content:'한 번만 저장',submission_key:crypto.randomUUID()};
 const results=await Promise.all(Array.from({length:6},()=>t.send('POST',body,'staff')));assert.ok(results.every(x=>x.status===200));assert.equal(number(t,'suggestion_board_replies'),1);assert.equal(number(t,'operator_audit_logs'),1);assert.equal((await t.send('POST',body,'staff')).status,200);assert.equal(number(t,'suggestion_board_replies'),1);
});
test('post retries and concurrent new-key duplicates are saved once with original password',async t=>{
 const body=post(),results=await Promise.all(Array.from({length:4},()=>t.send('POST',{...body,submission_key:crypto.randomUUID()})));assert.ok(results.every(x=>x.status===200));const data=await Promise.all(results.map(x=>x.json()));assert.equal(new Set(data.map(x=>x.id)).size,1);assert.equal(number(t,'suggestion_board_posts'),1);assert.equal(number(t,'anonymous_suggestions'),1);
 assert.equal((await t.send('POST',{...body,password:'changed'})).status,200);const id=data[0].id;assert.equal((await t.send('POST',{action:'unlock',id,password:'changed'})).status,403);assert.equal((await t.send('POST',{action:'unlock',id,password:'test1234'})).status,200);
});
test('identical content in public/private scope is never merged across visibility',async t=>{
 const a=await t.create(post()),b=await t.create(post({visibility:'public'}));assert.notEqual(a.id,b.id);assert.equal((await t.send('GET',null,'anonymous',`?id=${a.id}`)).status,403);assert.equal((await t.send('GET',null,'anonymous',`?id=${b.id}`)).status,200);
});
test('same text from independent anonymous sessions remains independent',async t=>{
 const body=post();await t.create(body);const second=await t.memberAuth.createMemberSession();const headers={cookie:`ddoraiming_member_session=${second.token}`,'x-member-csrf':second.payload.csrf};assert.equal((await t.send('POST',body,'member','',headers)).status,200);assert.equal(number(t,'suggestion_board_posts'),2);
});
test('transaction failure leaves neither orphan content nor partial policy',async t=>{
 t.sqlite.exec("CREATE TRIGGER fail_board BEFORE INSERT ON suggestion_board_posts BEGIN SELECT RAISE(ABORT,'fixture'); END");assert.equal((await t.send('POST',post())).status,503);assert.equal(number(t,'anonymous_suggestions'),0);assert.equal(number(t,'suggestion_board_posts'),0);
});
test('mirror/network failure cannot turn committed save into failed submission',async t=>{
 const body=post();await t.create(body);await t.drain();assert.ok(t.diagnostics.some(x=>x.includes('suggestion sheet sync failed')));assert.equal((await t.send('POST',body)).status,200);assert.equal(number(t,'suggestion_board_posts'),1);
});
test('malformed IDs, scope, cursor, JSON, and lengths return generic bounded errors',async t=>{
 for(const query of ['?scope=admin',"?id=x%27OR1=1",'?cursor=abc','?cursor='+'x'.repeat(101)]){const response=await t.send('GET',null,'anonymous',query);assert.ok([400,404].includes(response.status));assert.doesNotMatch(await response.text(),/sqlite|SELECT|stack|password_hash|C:\\/)}
 for(const body of ['{',null,[],post({title:'x'}),post({title:'x'.repeat(81)}),post({content:'x'.repeat(2001)}),post({content:'bad\u0000text'}),post({password:'123'}),post({password:'x'.repeat(33)}),post({visibility:'unknown'}),post({submission_key:'x'}),{action:'unknown'}])assert.equal((await t.send('POST',body)).status,400);
 assert.equal((await t.send('POST','x'.repeat(16385))).status,413);assert.equal(number(t,'suggestion_board_posts'),0);
});
test('actual streamed body limit works without Content-Length',async t=>{
 const route=t.load(resolve('app/api/suggestion-board/route.ts'));const stream=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('x'.repeat(17000)));controller.close()}});
 const r=await route.POST(new Request(t.origin+'/api/suggestion-board',{method:'POST',headers:{origin:t.origin,...t.headers.member},body:stream,duplex:'half'}));assert.equal(r.status,413);
});
test('password throttling is atomic and combines session, IP, target limits',async t=>{
 const {id}=await t.create(post());const attempts=await Promise.all(Array.from({length:15},()=>t.send('POST',{action:'unlock',id,password:'wrong'})));assert.equal(attempts.filter(x=>x.status===403).length,12);assert.equal(attempts.filter(x=>x.status===429).length,3);assert.equal((await t.send('POST',{action:'unlock',id,password:'test1234'})).status,429);
 const records=t.sqlite.prepare('SELECT bucket FROM suggestion_board_attempts').all();assert.ok(records.every(x=>/^[a-f0-9]{64}$/.test(x.bucket)));
 t.setClock(Date.now()+16*60_000);assert.equal((await t.send('POST',{action:'unlock',id,password:'test1234'})).status,200);
});
test('posting spam limited but accepted idempotent retry still succeeds',async t=>{
 const original=post();await t.create(original);for(let i=0;i<4;i++)await t.create(post({title:`별도 건의 ${i}`}));assert.equal((await t.send('POST',post({title:'도배 초과'}))).status,429);assert.equal((await t.send('POST',original)).status,200);
});
test('disabled/revised staff sessions cannot reply or view protected board scope',async t=>{
 const {id}=await t.create(post());assert.equal((await t.send('GET',null,'staff','?scope=staff')).status,200);t.sqlite.exec("UPDATE staff_accounts SET active=0");assert.equal((await t.send('GET',null,'staff','?scope=staff')).status,401);assert.equal((await t.send('POST',{action:'reply',id,content:'금지 답변',submission_key:crypto.randomUUID()},'staff')).status,401);
 t.sqlite.exec("UPDATE staff_accounts SET active=1,updated_at='revision-change'");assert.equal((await t.send('GET',null,'staff','?scope=staff')).status,401);
});
test('soft hide removes public/private access and replies but preserves original rows',async t=>{
 const {id}=await t.create(post({visibility:'public'}));await t.send('POST',{action:'reply',id,content:'보존 답변',submission_key:crypto.randomUUID()},'staff');const row=t.sqlite.prepare('SELECT suggestion_id FROM suggestion_board_posts').get(),legacy=t.load(resolve('app/api/suggestions/route.ts'));
 const response=await legacy.PUT(new Request(t.origin+'/api/suggestions',{method:'PUT',headers:{origin:t.origin,...t.headers.staff},body:JSON.stringify({suggestion_id:row.suggestion_id,status:'hidden'})}));assert.equal(response.status,200);assert.equal((await t.send('GET',null,'anonymous',`?id=${id}`)).status,404);assert.equal((await (await t.send('GET',null,'anonymous')).json()).rows.length,0);assert.equal(number(t,'anonymous_suggestions'),1);assert.equal(number(t,'suggestion_board_replies'),1);
});
test('board deletion is staff-only and blocks both visibility types and direct links',async t=>{
 const legacy=t.load(resolve('app/api/suggestions/route.ts'));
 for(const visibility of ['public','private']){
  const {id}=await t.create(post({visibility,title:`삭제 권한 테스트 ${visibility}`}));
  await t.send('POST',{action:'reply',id,content:'보존할 운영진 답변',submission_key:crypto.randomUUID()},'staff');
  const row=t.sqlite.prepare('SELECT suggestion_id FROM suggestion_board_posts WHERE public_id=?').get(id);
  const remove=(role,extra={})=>legacy.PUT(new Request(t.origin+'/api/suggestions',{method:'PUT',headers:{origin:t.origin,...t.headers[role],...extra},body:JSON.stringify({suggestion_id:row.suggestion_id,status:'hidden',operator_name:'forged'})}));
  for(const role of ['anonymous','member'])assert.equal((await remove(role,{'x-staff-request':'1'})).status,401);
  assert.equal((await remove('staff',{origin:'https://other.invalid'})).status,403);
  assert.equal((await remove('staff',{'x-staff-request':''})).status,403);
  assert.equal((await remove('staff')).status,200);
  for(const role of ['anonymous','member','staff'])assert.equal((await t.send('GET',null,role,`?id=${id}${role==='staff'?'&scope=staff':''}`)).status,404);
  if(visibility==='private')assert.equal((await t.send('POST',{action:'unlock',id,password:'test1234'})).status,404);
  assert.equal(t.sqlite.prepare('SELECT hidden FROM anonymous_suggestions WHERE suggestion_id=?').get(row.suggestion_id).hidden,1);
 }
 assert.equal(number(t,'anonymous_suggestions'),2);assert.equal(number(t,'suggestion_board_replies'),2);
});
test('old suggestions remain staff-only archives; new board notifications count separately',async t=>{
 t.sqlite.prepare('INSERT INTO anonymous_suggestions VALUES(?,?,?,?,?,?)').run('old','LEGACY_PRIVATE','new',0,'2026-01-01','2026-01-01');await t.create(post());const legacy=t.load(resolve('app/api/suggestions/route.ts'));const read=role=>legacy.GET(new Request(t.origin+'/api/suggestions',{headers:t.headers[role]}));
 assert.equal((await read('anonymous')).status,401);assert.equal((await read('member')).status,401);const data=await (await read('staff')).json();assert.equal(data.rows.length,1);assert.equal(data.rows[0].content,'LEGACY_PRIVATE');assert.doesNotMatch(JSON.stringify(await(await t.send('GET')).json()),/LEGACY_PRIVATE/);
 t.sqlite.exec('CREATE TABLE change_requests(id TEXT,request_group_id TEXT,status TEXT);CREATE TABLE change_request_view_states(request_id TEXT,hidden INTEGER)');const alerts=t.load(resolve('app/api/staff/alert-counts/route.ts'));const r=await alerts.GET(new Request(t.origin+'/api/staff/alert-counts',{headers:t.headers.staff}));assert.equal((await r.json()).suggestions,2);
});
test('cursor pagination is stable, 20 per page, no duplicates, indexed reads without Google',async t=>{
 const a=t.sqlite.prepare('INSERT INTO anonymous_suggestions VALUES(?,?,?,?,?,?)'),p=t.sqlite.prepare('INSERT INTO suggestion_board_posts VALUES(?,?,?,?,?,?,?)');for(let i=0;i<45;i++){const stamp=new Date(1700000000000+i*1000).toISOString();a.run(`page-${i}`,'본문','new',0,stamp,stamp);p.run(`page-${i}`,crypto.randomUUID(),'제목','public','','',stamp)}
 let cursor=null,ids=[];for(let i=0;i<3;i++){const data=await(await t.send('GET',null,'anonymous',cursor?'?cursor='+encodeURIComponent(cursor):'')).json();assert.equal(data.rows.length,i<2?20:5);ids.push(...data.rows.map(x=>x.id));cursor=data.next_cursor}assert.equal(cursor,null);assert.equal(new Set(ids).size,45);
 const sql=t.controls.queries.find(x=>x.includes('ORDER BY p.created_at DESC,p.public_id DESC LIMIT 21'));assert.doesNotMatch(sql,/password|a.content/);const plan=t.sqlite.prepare('EXPLAIN QUERY PLAN '+sql).all();assert.ok(plan.some(x=>x.detail.includes('suggestion_board_page')));assert.equal(t.diagnostics.length,0);assert.ok(!t.controls.queries.some(x=>/central_data_snapshots|staff_accounts|Google/.test(x)));
});
test('XSS remains inert text and board code is lazy, no browser password storage',async t=>{
 const payload='<img src=x onerror="alert(1)">',created=await t.create(post({title:payload,content:payload,visibility:'public'})),data=await(await t.send('GET',null,'anonymous',`?id=${created.id}`)).json();assert.equal(data.content,payload);
 const source=readFileSync('app/suggestion-board.tsx','utf8');assert.doesNotMatch(source,/dangerouslySetInnerHTML|localStorage|sessionStorage/);assert.match(source,/<p className="board-body">\{detail.content\}<\/p>/);assert.match(readFileSync('app/page.tsx','utf8'),/lazy\(\(\)=>import\('\.\/suggestion-board'\)\)/);
});
test('existing central, staff, requests, suggestions, audit gates remain closed',async t=>{
 for(const path of ['central-data','staff/central-data','requests','suggestions','operations']){
  const route=t.load(resolve(`app/api/${path}/route.ts`));
  for(const role of ['anonymous','member'])assert.equal((await route.GET(new Request(t.origin+'/api/'+path+(path==='requests'?'?scope=staff':''),{headers:t.headers[role]}))).status,401,`${path}: ${role}`);
 }
});
test('migration rerun preserves legacy rows and does not make them public',async t=>{
 const stamp='2026-01-01',insert=t.sqlite.prepare('INSERT INTO anonymous_suggestions VALUES(?,?,?,?,?,?)');insert.run('old-untouched','기존 비공개 내용','completed',0,stamp,stamp);
 const before=JSON.stringify(t.sqlite.prepare('SELECT * FROM anonymous_suggestions').all());t.sqlite.exec(readFileSync('drizzle/0015_suggestion_board.sql','utf8'));assert.equal(JSON.stringify(t.sqlite.prepare('SELECT * FROM anonymous_suggestions').all()),before);assert.equal(number(t,'suggestion_board_posts'),0);
});
test('reply transaction audit cannot record spoofed operator or password',async t=>{
 const {id}=await t.create(post()),body={action:'reply',id,content:'답변 내용',submission_key:crypto.randomUUID(),operator_name:'FAKE',password:'SHOULD_NOT_LOG'};await t.send('POST',body,'staff');const all=JSON.stringify(t.sqlite.prepare('SELECT * FROM operator_audit_logs').all());assert.doesNotMatch(all,/FAKE|SHOULD_NOT_LOG|test1234/);assert.match(all,/테스트 운영진/);
});
let failed=0;for(const {name,run} of tests){const t=await fixture();try{await run(t);console.log('PASS '+name)}catch(error){failed++;console.error('FAIL '+name+': '+error.stack)}finally{await t.drain();t.close()}}
console.log(`${tests.length-failed}/${tests.length} board checks passed; isolated SQLite only`);if(failed)process.exitCode=1;

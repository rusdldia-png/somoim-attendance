// Disposable in-memory D1/auth fixture; never reads or writes production notices.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
(async()=>{
 const {voteTestRuntime}=await import('./vote-test-runtime.mjs');const t=await voteTestRuntime(),route=t.load(resolve('app/api/notices/route.ts'));
 t.sqlite.exec(readFileSync('drizzle/0017_notices.sql','utf8'));
 const send=(method,body,role='staff',extra={},query='')=>route[method](new Request(`${t.origin}/api/notices${query}`,{method,headers:{origin:t.origin,'content-type':'application/json',...t.headers[role],...extra},...(method==='GET'?{}:{body:JSON.stringify(body)})}));
 const fields={id:crypto.randomUUID(),title:'모임 안내',content:'첫 줄\n둘째 줄'},logs=()=>t.sqlite.prepare("SELECT COUNT(*) n FROM operator_audit_logs WHERE action_type LIKE '공지사항 %'").get().n;
 try{
  assert.equal((await send('GET',null,'anonymous')).status,200);
  for(const role of ['anonymous','member'])for(const method of ['POST','PUT'])assert.equal((await send(method,{...fields,revision:1,operator_name:'위조 운영진'},role)).status,401);
  for(const method of ['POST','PUT'])for(const extra of [{origin:'https://evil.example'},{'x-staff-request':''}])assert.equal((await send(method,{...fields,revision:1},'staff',extra)).status,403);
  for(const bad of [{title:''},{title:'x'.repeat(101)},{content:''},{content:'x'.repeat(5001)},{title:42},{id:"' OR 1=1 --"}])assert.equal((await send('POST',{...fields,...bad})).status,400);
  const created=await send('POST',fields);assert.equal(created.status,200);const first=(await created.json()).row;assert.equal(first.revision,1);assert.equal(logs(),1);
  assert.equal((await send('POST',fields)).status,200);assert.equal(logs(),1);
  assert.equal((await send('POST',{...fields,content:'다른 내용'})).status,409);
  for(const role of ['anonymous','member','staff']){const response=await send('GET',null,role);assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);const list=await response.json();assert.equal(list.rows[0].content,fields.content);assert.doesNotMatch(JSON.stringify(list),/TEST_STAFF|operator_id|operator_name|cookie|password|pin/)}
  const edit={...fields,title:'수정 제목',content:'수정 내용\n줄바꿈 보존',revision:1};assert.equal((await send('PUT',edit)).status,200);
  const updated=t.sqlite.prepare('SELECT * FROM notices WHERE id=?').get(fields.id);assert.equal(updated.revision,2);assert.equal(updated.created_at,first.created_at);assert.equal(logs(),2);
  assert.equal((await send('PUT',edit)).status,200);assert.equal(logs(),2);
  assert.equal((await send('PUT',{...edit,content:'오래된 화면 덮어쓰기'})).status,409);assert.equal(logs(),2);assert.equal(t.sqlite.prepare('SELECT content FROM notices WHERE id=?').get(fields.id).content,edit.content);
  assert.equal((await send('PUT',{...edit,id:crypto.randomUUID()})).status,404);
  const history=t.sqlite.prepare("SELECT before_value,after_value,operator_id FROM operator_audit_logs WHERE action_type='공지사항 수정'").get();assert.equal(JSON.parse(history.before_value).content,fields.content);assert.equal(JSON.parse(history.after_value).content,edit.content);assert.equal(history.operator_id,'TEST_STAFF');
  // Audit failure rolls back the notice itself.
  t.sqlite.exec("CREATE TRIGGER fail_notice_audit BEFORE INSERT ON operator_audit_logs WHEN NEW.action_type='공지사항 등록' BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
  const rejected={...fields,id:crypto.randomUUID()};assert.equal((await send('POST',rejected)).status,503);assert.equal(t.sqlite.prepare('SELECT id FROM notices WHERE id=?').get(rejected.id),undefined);t.sqlite.exec('DROP TRIGGER fail_notice_audit');
  // A real concurrent edit between read and batch cannot overwrite the new revision.
  t.controls.beforeBatch=()=>t.sqlite.prepare('UPDATE notices SET revision=revision+1,content=? WHERE id=?').run('다른 운영진 수정',fields.id);
  assert.equal((await send('PUT',{...edit,revision:2,content:'충돌 수정'})).status,409);assert.equal(logs(),2);
  const insert=t.sqlite.prepare('INSERT INTO notices VALUES(?,?,?,?,?,1)');for(let i=0;i<22;i++)insert.run(crypto.randomUUID(),`공지 ${i}`,'본문',first.created_at,first.created_at);
  const page1=await(await send('GET',null,'anonymous')).json(),page2=await(await send('GET',null,'anonymous',{},`?cursor=${encodeURIComponent(page1.next_cursor)}`)).json();assert.equal(page1.rows.length,20);assert.equal(page2.rows.length,3);assert.equal(new Set([...page1.rows,...page2.rows].map(x=>x.id)).size,23);assert.equal(page2.next_cursor,null);
  assert.equal((await send('GET',null,'anonymous',{},'?cursor=invalid')).status,400);
  const preserved=t.sqlite.prepare('SELECT COUNT(*) n FROM notices').get().n;t.sqlite.exec('UPDATE staff_accounts SET active=0');assert.equal((await send('POST',{...fields,id:crypto.randomUUID()})).status,401);assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM notices').get().n,preserved);
  console.log('공지 검증 통과: 공개 조회, 운영진 작성/수정, 일반회원 차단, CSRF, 입력 한도, 중복 재시도, 수정 충돌, 기록 원자성, 페이지 조회, 세션 폐기');
 }finally{t.close()}
})().catch(error=>{console.error(error);process.exitCode=1});

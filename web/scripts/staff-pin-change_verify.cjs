const assert=require('node:assert/strict'),{resolve}=require('node:path'),{readFileSync}=require('node:fs'),{createHash}=require('node:crypto'),{DatabaseSync}=require('node:sqlite');
(async()=>{
 const {voteTestRuntime}=await import('./vote-test-runtime.mjs'),tests=[],test=(name,run)=>tests.push({name,run});
 async function fixture(){
  const now=Date.now(),t=await voteTestRuntime({now}),helper=t.load(resolve('app/api/_staff-pin.ts')),pin=await helper.createStaffPin('4141');
  t.sqlite.prepare('UPDATE staff_accounts SET pin_salt=?,pin_hash=?,pin_iterations=?').run(pin.salt,pin.hash,pin.iterations);
  const account=t.sqlite.prepare('SELECT * FROM staff_accounts').get(),route=t.load(resolve('app/api/staff/change-pin/route.ts')),sessions=t.load(resolve('app/api/_staff-session.ts')),auth=t.load(resolve('app/api/staff-auth/route.ts'));
  t.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY='isolated-main-sync-key';
  const mainToken=createHash('sha256').update(t.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).digest('hex'),sync=t.load(resolve('app/api/staff-accounts/route.ts'));
  const change=(body={current_pin:'4141',new_pin:'Aa!5252한글',confirm_pin:'Aa!5252한글'},role='staff',headers={})=>route.POST(new Request(t.origin+'/api/staff/change-pin',{method:'POST',headers:{origin:t.origin,'content-type':'application/json',...t.headers[role],...headers},body:typeof body==='string'?body:JSON.stringify(body)}));
  const resend=(body=account)=>sync.PUT(new Request(t.origin+'/api/staff-accounts',{method:'PUT',headers:{'content-type':'application/json','x-main-sync-token':mainToken},body:JSON.stringify(body)}));
  const state=()=>t.sqlite.prepare('SELECT * FROM staff_accounts WHERE member_id=?').get('TEST_STAFF');
  const valid=pin=>sessions.authenticateStaff(state(),pin);
  return {t,route,sessions,auth,helper,account,change,resend,state,valid,now};
 }
 test('signed-in staff changes own PIN, old sessions stop, new login succeeds',async f=>{
  const another=await f.sessions.createStaffSession(f.account,true),response=await f.change();assert.equal(response.status,200);
  assert.match(response.headers.get('set-cookie'),/Max-Age=0/);assert.match(response.headers.get('cache-control'),/no-store/);
  assert.equal(await f.valid('4141'),null);assert.ok(await f.valid('Aa!5252한글'));assert.notEqual(f.state().pin_salt,f.account.pin_salt);
  for(const cookie of [f.t.headers.staff.cookie,'ddoraiming_staff_session='+another])assert.equal(await f.sessions.verifyStaffSession(new Request(f.t.origin,{headers:{cookie}})),null);
  const login=await f.auth.POST(new Request(f.t.origin+'/api/staff-auth',{method:'POST',headers:{origin:f.t.origin,'content-type':'application/json'},body:JSON.stringify({name:f.account.staff_name,pin:'Aa!5252한글'})}));assert.equal(login.status,200);
  assert.ok(await f.sessions.verifyStaffSession(new Request(f.t.origin,{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}})));
 });
 test('anonymous, member, forged, inactive and expired sessions cannot change a PIN',async f=>{
  const before=JSON.stringify(f.state());for(const role of ['anonymous','member'])assert.equal((await f.change(undefined,role)).status,role==='anonymous'||role==='member'?403:401);
  assert.equal((await f.change(undefined,'member',{'x-staff-request':'1'})).status,401);
  assert.equal((await f.change(undefined,'staff',{cookie:'ddoraiming_staff_session=forged'})).status,401);
  f.t.sqlite.prepare('UPDATE staff_accounts SET active=0').run();assert.equal((await f.change()).status,401);f.t.sqlite.prepare('UPDATE staff_accounts SET active=1').run();
  f.t.setClock(f.now+13*3600000);assert.equal((await f.change()).status,401);assert.equal(JSON.stringify(f.state()),before);
 });
 test('foreign, absent, opaque origins, cross-site fetch and non-JSON are rejected',async f=>{
  for(const headers of [{origin:''},{origin:'null'},{origin:'https://untrusted.invalid'},{'sec-fetch-site':'cross-site'},{'x-staff-request':''}])assert.equal((await f.change(undefined,'staff',headers)).status,403);
  for(const type of ['','text/plain','application/x-www-form-urlencoded'])assert.equal((await f.change(undefined,'staff',{'content-type':type})).status,415);
  assert.deepEqual(f.state(),f.account);
 });
 test('wrong current PIN, confirmation, same PIN, target injection and large input preserve accounts',async f=>{
  assert.equal((await f.change({current_pin:'0000',new_pin:'Aa!5252한글',confirm_pin:'Aa!5252한글'})).status,403);
  for(const body of [{current_pin:'4141',new_pin:'Aa!5252한글',confirm_pin:'Bb@6363한글'},{current_pin:'4141',new_pin:'4141',confirm_pin:'4141'},{current_pin:'4141',new_pin:'123',confirm_pin:'123'},{current_pin:'4141',new_pin:'Aa!5252한글',confirm_pin:'Aa!5252한글',member_id:'OTHER'},'x'.repeat(4097),'null','{'])assert.equal((await f.change(body)).status,400);
  assert.deepEqual(f.state(),f.account);
 });
 test('parallel wrong-current guesses are atomically limited and recover after 15 minutes',async f=>{
  const responses=await Promise.all(Array.from({length:12},()=>f.change({current_pin:'0000',new_pin:'Aa!5252한글',confirm_pin:'Aa!5252한글'})));
  assert.equal(responses.filter(r=>r.status===403).length,5);assert.equal(responses.filter(r=>r.status===429).length,7);
  f.t.setClock(f.now+900001);assert.equal((await f.change()).status,200);
 });
 test('only the authenticated account changes and audit contains no credential values',async f=>{
  f.t.sqlite.prepare('INSERT INTO staff_accounts(member_id,staff_name,pin_salt,pin_hash,pin_iterations,active,updated_at) VALUES(?,?,?,?,?,?,?)').run('OTHER','다른 운영진','other-salt','other-hash',1,1,'2026-01-01');
  const other=f.t.sqlite.prepare('SELECT * FROM staff_accounts WHERE member_id=?').get('OTHER');assert.equal((await f.change()).status,200);assert.deepEqual(f.t.sqlite.prepare('SELECT * FROM staff_accounts WHERE member_id=?').get('OTHER'),other);
  const log=f.t.sqlite.prepare('SELECT * FROM operator_audit_logs WHERE action_type=?').get('운영진 비밀번호 변경');assert.equal(log.operator_id,'TEST_STAFF');assert.equal(log.before_value,'');assert.equal(log.after_value,'본인 비밀번호 변경');assert.equal(log.request_content,'현재 비밀번호 확인 후 변경');
  const response=await (await f.t.load(resolve('app/api/staff-accounts/route.ts')).GET(new Request(f.t.origin,{headers:{cookie:'ddoraiming_staff_session='+await f.sessions.createStaffSession(f.state())}}))).text();assert.ok(!/pin_hash|pin_salt|sync_pin_fingerprint/.test(response));
 });
 test('unchanged old PC sync keeps web PIN and its session version, including repeated resends',async f=>{
  assert.equal((await f.change()).status,200);const after=f.state();assert.ok(after.sync_pin_fingerprint);
  for(let i=0;i<3;i++)assert.equal((await f.resend()).status,200);
  assert.deepEqual(f.state(),after);assert.ok(await f.valid('Aa!5252한글'));assert.equal(await f.valid('4141'),null);
 });
 test('PC metadata changes preserve web PIN; explicit PC reset remains available',async f=>{
  await f.change();assert.equal((await f.resend({...f.account,staff_name:'변경된 표시 이름'})).status,200);assert.ok(await f.valid('Aa!5252한글'));
  const pin=await f.helper.createStaffPin('Bb@6363한글');assert.equal((await f.resend({...f.account,staff_name:'변경된 표시 이름',pin_salt:pin.salt,pin_hash:pin.hash,pin_iterations:pin.iterations,pin_reset_base_version:f.state().updated_at})).status,200);
  assert.ok(await f.valid('Bb@6363한글'));assert.equal(await f.valid('Aa!5252한글'),null);
  assert.equal((await f.resend({...f.account,staff_name:'변경된 표시 이름',pin_salt:pin.salt,pin_hash:pin.hash,pin_iterations:pin.iterations,active:false})).status,200);assert.equal(f.state().active,0);
 });
 test('PC sync immediately before or during web change cannot lose an update',async f=>{
  assert.equal((await f.resend()).status,200);assert.equal((await f.change()).status,200);assert.ok(await f.valid('Aa!5252한글'));
  const before=f.state();const token=await f.sessions.createStaffSession(before);f.t.headers.staff.cookie='ddoraiming_staff_session='+token;
  f.t.controls.beforeBatch=()=>f.t.sqlite.prepare("UPDATE staff_accounts SET updated_at='other-revision'").run();
  const response=await f.change({current_pin:'Aa!5252한글',new_pin:'Bb@6363한글',confirm_pin:'Bb@6363한글'});assert.equal(response.status,409);assert.equal(f.state().pin_hash,before.pin_hash);
  assert.equal(f.t.sqlite.prepare('SELECT COUNT(*) n FROM operator_audit_logs WHERE action_type=?').get('운영진 비밀번호 변경').n,1);
 });
 test('database batch failure returns no success and does not change PIN or clear cookie',async f=>{
  const batch=f.t.db.batch;f.t.db.batch=async()=>{throw Error('isolated DB failure')};
  const response=await f.change();assert.equal(response.status,503);assert.equal(response.headers.has('set-cookie'),false);assert.deepEqual(f.state(),f.account);f.t.db.batch=batch;
 });
 test('PC upsert racing a web change reports conflict and its retry preserves the new PIN',async f=>{
  const prepare=f.t.db.prepare;let pending=true;
  f.t.db.prepare=sql=>{const statement=prepare(sql);if(pending&&sql.startsWith('INSERT INTO staff_accounts(')){pending=false;const run=statement.run;statement.run=async()=>{assert.equal((await f.change()).status,200);return run.call(statement)}}return statement};
  assert.equal((await f.resend()).status,409);assert.ok(await f.valid('Aa!5252한글'));
  assert.equal((await f.resend()).status,200);assert.ok(await f.valid('Aa!5252한글'));
 });
 test('migration adds metadata while preserving all legacy credential fields',async()=>{
  const db=new DatabaseSync(':memory:');try{db.exec("CREATE TABLE staff_accounts(member_id TEXT PRIMARY KEY,staff_name TEXT,pin_salt TEXT,pin_hash TEXT,pin_iterations INTEGER,active INTEGER,updated_at TEXT);INSERT INTO staff_accounts VALUES('member','staff','salt','hash',100000,1,'old')");const before=db.prepare('SELECT * FROM staff_accounts').get();db.exec(readFileSync(resolve('drizzle/0019_staff_self_pin.sql'),'utf8'));const after=db.prepare('SELECT * FROM staff_accounts').get();assert.equal(after.sync_pin_fingerprint,'');delete after.sync_pin_fingerprint;assert.deepEqual(after,before)}finally{db.close()}
 });
 test('new passwords accept all character classes at 4 and 128 characters, with exact case and spaces',async f=>{
  for(const password of ['abcd','ABCD','1234','!@#$','가나다라','1234567','Aa!한글 9 ',' '+ '가'.repeat(126)+' ']){
   const inner=await fixture();try{assert.equal((await inner.change({current_pin:'4141',new_pin:password,confirm_pin:password})).status,200);assert.ok(await inner.valid(password));if(password.trim()!==password)assert.equal(await inner.valid(password.trim()),null);if(password.toLowerCase()!==password)assert.equal(await inner.valid(password.toLowerCase()),null)}finally{await inner.t.drain();inner.t.close()}
  }
 });
 test('empty, 3-character, 129-character and non-string new passwords are rejected without mutation',async f=>{
  for(const password of ['', '123','x'.repeat(129),12345678,null])assert.equal((await f.change({current_pin:'4141',new_pin:password,confirm_pin:password})).status,400);
  assert.deepEqual(f.state(),f.account);
 });
 test('128-character Unicode current and new passwords fit the bounded request and can be changed again',async f=>{
  const current='가'.repeat(128),next='나'.repeat(128);assert.equal((await f.change({current_pin:'4141',new_pin:current,confirm_pin:current})).status,200);
  const token=await f.sessions.createStaffSession(f.state());f.t.headers.staff.cookie='ddoraiming_staff_session='+token;
  assert.equal((await f.change({current_pin:current,new_pin:next,confirm_pin:next})).status,200);assert.ok(await f.valid(next));assert.equal(await f.valid(current),null);
 });
 let failed=0;for(const {name,run}of tests){const f=await fixture();try{await run(f);console.log('PASS '+name)}catch(error){failed++;console.error('FAIL '+name+': '+error.stack)}finally{await f.t.drain();f.t.close()}}
 console.log(JSON.stringify({passed:tests.length-failed,total:tests.length,production_requests:0}));if(failed)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1});

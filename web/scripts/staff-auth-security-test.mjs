import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const tests=[],test=(name,run)=>tests.push({name,run});
async function fixture(){
 const now=Date.now(),t=await voteTestRuntime({now}),auth=t.load(resolve('app/api/staff-auth/route.ts')),sessions=t.load(resolve('app/api/_staff-session.ts'));
 const encoder=new TextEncoder(),key=await crypto.subtle.importKey('raw',encoder.encode('4141'),'PBKDF2',false,['deriveBits']);
 const hash=Buffer.from(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode('fixture'),iterations:1},key,256)).toString('hex');
 t.sqlite.prepare('UPDATE staff_accounts SET pin_hash=?').run(hash);
 const post=(extra={},pin='4141')=>auth.POST(new Request(t.origin+'/api/staff-auth',{method:'POST',headers:{origin:t.origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.55',...extra},body:JSON.stringify({name:'테스트 운영진',pin,remember:true})}));
 const login=async()=>{const r=await post();assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]};
 const request=(cookie,headers={})=>new Request(t.origin+'/api/staff-auth',{headers:{cookie,...headers}});
 const logout=(cookie,headers={})=>auth.DELETE(new Request(t.origin+'/api/staff-auth',{method:'DELETE',headers:{cookie,origin:t.origin,...headers}}));
 return {t,auth,sessions,post,login,request,logout,now};
}

test('same-origin JSON login retains secure remembered cookie',async f=>{
 const r=await f.post({'content-type':'application/json; charset=utf-8','sec-fetch-site':'same-origin'});
 assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict; Max-Age=604800/);
 assert.equal(r.headers.get('cache-control'),'no-store');
});
test('authentication reads use the migrated table without request-bound schema initialization',async f=>{
 const db=f.t.db;f.t.env.DB={prepare(sql){assert.doesNotMatch(sql,/CREATE|ALTER/);return db.prepare(sql)}};
 const start=f.t.controls.queries.length;
 assert.equal((await f.auth.GET(new Request(f.t.origin+'/api/staff-auth',{headers:f.t.headers.staff}))).status,200);
 const queries=f.t.controls.queries.slice(start);assert.equal(queries.length,1);assert.match(queries[0],/staff_session_revocations/);
});
test('foreign, missing, opaque, similar and cross-site origins rejected before database access',async f=>{
 for(const headers of [{origin:'https://untrusted.example'},{origin:''},{origin:'null'},{origin:f.t.origin+'.evil.example'},{'sec-fetch-site':'cross-site'}]){
  const start=f.t.controls.queries.length,r=await f.post(headers);
  assert.equal(r.status,403);assert.equal(r.headers.has('set-cookie'),false);assert.equal(f.t.controls.queries.length,start);
 }
});
test('simple and missing content types rejected before authentication or lockout',async f=>{
 for(const type of ['text/plain','application/x-www-form-urlencoded','multipart/form-data','']){
  const start=f.t.controls.queries.length,r=await f.post({'content-type':type});
  assert.equal(r.status,415);assert.equal(r.headers.has('set-cookie'),false);assert.equal(f.t.controls.queries.length,start);
 }
 assert.equal((await f.post()).status,200);
});
test('logout rejects foreign or missing origin and keeps the session valid',async f=>{
 const cookie=await f.login();
 for(const origin of ['https://untrusted.example','','null']){const r=await f.logout(cookie,{origin});assert.equal(r.status,403);assert.equal(r.headers.has('set-cookie'),false)}
 assert.equal((await f.auth.GET(f.request(cookie))).status,200);
});
test('logout revokes copied token immediately, including cached and alternate-signature requests',async f=>{
 const cookie=await f.login();assert.equal((await f.auth.GET(f.request(cookie))).status,200);
 const r=await f.logout(cookie);assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/Max-Age=0/);
 assert.equal((await f.auth.GET(f.request(cookie))).status,401);
 assert.equal((await f.auth.GET(f.request(cookie+'%3D'))).status,401);
 const central=f.t.load(resolve('app/api/staff/central-data/route.ts'));
 assert.equal((await central.GET(new Request(f.t.origin+'/api/staff/central-data',{headers:{cookie}}))).status,401);
 const rows=f.t.sqlite.prepare('SELECT * FROM staff_session_revocations').all();assert.equal(rows.length,1);assert.match(rows[0].token_hash,/^[a-f0-9]{64}$/);
 assert.equal(JSON.stringify(rows).includes('TEST_STAFF'),false);assert.equal(JSON.stringify(rows).includes(cookie),false);
 assert.equal((await f.logout(cookie)).status,200);
});
test('another device and a fresh login survive a single-session logout',async f=>{
 const a=await f.login(),b=await f.login();assert.notEqual(a,b);
 assert.equal((await f.logout(a)).status,200);assert.equal((await f.auth.GET(f.request(b))).status,200);
 const c=await f.login();assert.notEqual(a,c);assert.equal((await f.auth.GET(f.request(c))).status,200);
});
test('a separate warm worker checks persisted revocation on every request',async f=>{
 const cookie=await f.login(),other=await voteTestRuntime({now:f.now});
 try{other.env.DB=f.t.db;const auth=other.load(resolve('app/api/staff-auth/route.ts'));
  assert.equal((await auth.GET(f.request(cookie))).status,200);
  assert.equal((await f.logout(cookie)).status,200);
  assert.equal((await auth.GET(f.request(cookie))).status,401);
 }finally{await other.drain();other.close()}
});
test('pre-deployment tokens without session ID remain usable and can be revoked',async f=>{
 const payload={memberId:'TEST_STAFF',name:'테스트 운영진',accountVersion:'2026-01-01',exp:f.now+604800000};
 const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url'),key=await crypto.subtle.importKey('raw',new TextEncoder().encode(f.t.env.VOTE_ADMIN_PIN),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(encoded))).toString('base64url'),cookie='ddoraiming_staff_session='+encoded+'.'+signature;
 assert.equal((await f.auth.GET(f.request(cookie))).status,200);assert.equal((await f.logout(cookie)).status,200);assert.equal((await f.auth.GET(f.request(cookie))).status,401);
});
test('database write failure does not falsely report logout success or clear the cookie',async f=>{
 const cookie=await f.login(),db=f.t.db;
 f.t.env.DB={prepare(sql){if(sql.startsWith('INSERT INTO staff_session_revocations'))throw Error('private storage error');return db.prepare(sql)}};
 const r=await f.logout(cookie);assert.equal(r.status,503);assert.equal(r.headers.has('set-cookie'),false);assert.equal((await r.text()).includes('private storage'),false);
 f.t.env.DB=db;assert.equal((await f.auth.GET(f.request(cookie))).status,200);assert.equal((await f.logout(cookie)).status,200);
});
test('expired, forged and absent tokens cannot create revocation records',async f=>{
 f.t.sqlite.exec(readFileSync(resolve('drizzle/0018_staff_session_revocations.sql'),'utf8'));
 const cookie=await f.login();f.t.setClock(f.now+604800001);
 for(const token of [cookie,'ddoraiming_staff_session=forged',''])assert.equal((await f.logout(token)).status,200);
 assert.equal(f.t.sqlite.prepare('SELECT COUNT(*) n FROM staff_session_revocations').get().n,0);
});
test('five failures lock for exactly five minutes and success resets failures',async f=>{
 for(let i=0;i<5;i++)assert.equal((await f.post({},'0000')).status,403);
 const blocked=await f.post();assert.equal(blocked.status,429);assert.equal(blocked.headers.get('retry-after'),'300');
 assert.equal(f.t.sqlite.prepare('SELECT locked_until FROM staff_login_security').get().locked_until,f.now+300000);
 f.t.setClock(f.now+299999);assert.equal((await f.post()).status,429);
 f.t.setClock(f.now+300000);assert.equal((await f.post()).status,200);
 assert.equal(f.t.sqlite.prepare('SELECT failed_count FROM staff_login_security').get().failed_count,0);
});
test('additive migration is idempotent and preserves account and revocation rows',async f=>{
 const cookie=await f.login();await f.logout(cookie);
 const before=f.t.sqlite.prepare('SELECT * FROM staff_accounts').all(),revoked=f.t.sqlite.prepare('SELECT * FROM staff_session_revocations').all();
 const sql=readFileSync(resolve('drizzle/0018_staff_session_revocations.sql'),'utf8');f.t.sqlite.exec(sql);f.t.sqlite.exec(sql);
 assert.deepEqual(f.t.sqlite.prepare('SELECT * FROM staff_accounts').all(),before);assert.deepEqual(f.t.sqlite.prepare('SELECT * FROM staff_session_revocations').all(),revoked);
});

let failed=0;
for(const {name,run}of tests){const f=await fixture();try{await run(f);console.log('PASS '+name)}catch(e){failed++;console.error('FAIL '+name+': '+e.stack)}finally{await f.t.drain();f.t.close()}}
console.log(JSON.stringify({passed:tests.length-failed,total:tests.length,production_requests:0}));if(failed)process.exitCode=1;

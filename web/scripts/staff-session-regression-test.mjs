import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const now=Date.now(),t=await voteTestRuntime({now});let checks=0;
const auth=t.load(resolve('app/api/staff-auth/route.ts'));
const sessions=t.load(resolve('app/api/_staff-session.ts'));
const client=t.load(resolve('app/staff-auth-client.ts'));
const request=role=>new Request(t.origin+'/api/staff-auth',{headers:t.headers[role]});
const status=async(role,expected)=>{const response=await auth.GET(request(role));assert.equal(response.status,expected);assert.equal(response.headers.get('cache-control'),'no-store');checks++};
try{
 await status('anonymous',401);await status('member',401);await status('staff',200);
 const start=t.controls.queries.length;await status('staff',200);
 const queries=t.controls.queries.slice(start);assert.equal(queries.length,1);assert.match(queries[0],/FROM staff_accounts/);checks++;
 t.sqlite.prepare('UPDATE staff_accounts SET active=0').run();await status('staff',401);
 t.sqlite.prepare('UPDATE staff_accounts SET active=1').run();await status('staff',200);
 t.sqlite.prepare("UPDATE staff_accounts SET updated_at='changed'").run();await status('staff',401);
 t.sqlite.prepare("UPDATE staff_accounts SET updated_at='2026-01-01'").run();await status('staff',200);
 t.env.DB={prepare(){throw Error('fixture DB outage with private path')}};
 const unavailable=await auth.GET(request('staff'));assert.equal(unavailable.status,503);assert.equal((await unavailable.text()).includes('private path'),false);checks++;
 assert.equal(await sessions.verifyStaffSession(request('staff')),null);checks++;
 t.env.DB=t.db;await status('staff',200);
 const central=t.load(resolve('app/api/staff/central-data/route.ts'));
 const store=t.load(resolve('app/api/_snapshot-store.ts'));
 await store.upsertSnapshotRecord('staff-month-v1:2026-09',{version:'fixture',synced_at:'2026-09-17',sheets:{members:[],events:[],attendance:[],profiles:[],exceptions:[]}}, {},'2026-09-17');
 for(const [role,expected] of [['anonymous',401],['member',401],['staff',200]]){
  const response=await central.GET(new Request(t.origin+'/api/staff/central-data?month=2026-09',{headers:t.headers[role]}));assert.equal(response.status,expected);checks++;
 }
 t.env.DB={prepare(){throw Error('fixture outage')}};
 assert.equal((await central.GET(new Request(t.origin+'/api/staff/central-data?month=2026-09',{headers:t.headers.staff}))).status,503);checks++;
 t.env.DB=t.db;
 const account=t.sqlite.prepare('SELECT * FROM staff_accounts').get();
 const token=await sessions.createStaffSession(account,true),cookie=sessions.staffSessionCookie(token,true);
 assert.match(cookie,/HttpOnly; Secure; SameSite=Strict; Max-Age=604800/);checks++;
 const remembered=new Request(t.origin+'/api/staff-auth',{headers:{cookie:cookie.split(';')[0]}});
 t.setClock(now+6*86400000);assert.equal((await auth.GET(remembered)).status,200);checks++;
 t.setClock(now+7*86400000);assert.equal((await auth.GET(remembered)).status,401);checks++;
 const restarted=await voteTestRuntime({now:now+86400000});try{assert.equal((await restarted.load(resolve('app/api/staff-auth/route.ts')).GET(remembered)).status,200);checks++}finally{restarted.close()}
 const tampered=new Request(t.origin+'/api/staff-auth',{headers:{cookie:'ddoraiming_staff_session=%bad'}});assert.equal((await auth.GET(tampered)).status,401);checks++;
 for(const [code,body,expected] of [[200,{ok:true,name:'테스트'},'authenticated'],[401,{},'unauthenticated'],[403,{},'unauthenticated'],[503,{},'unavailable'],[429,{},'unavailable'],[200,{},'unavailable']]){
  assert.equal((await client.checkStaffAccess(async()=>Response.json(body,{status:code}))).status,expected);checks++;
 }
 assert.equal((await client.checkStaffAccess(async()=>{throw Error('timeout')})).status,'unavailable');checks++;
 assert.equal((await client.checkStaffAccess(async()=>new Response('<html>gateway</html>'))).status,'unavailable');checks++;
 let fetches=0;const unusedFetch=async()=>{fetches++;throw Error('must not double-fetch')};
 assert.equal((await client.checkStaffAccess(unusedFetch,Promise.resolve(Response.json({ok:true,name:'테스트'})))).status,'authenticated');
 assert.equal((await client.checkStaffAccess(unusedFetch,Promise.resolve(null))).status,'unavailable');assert.equal(fetches,0);checks+=3;
 console.log(JSON.stringify({passed:checks,live_data_modified:false,external_network_calls:0,auth_queries_per_check:queries.length}));
}finally{await t.drain();t.close()}

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {voteTestRuntime} from './vote-test-runtime.mjs';
const tests=[],test=(name,run)=>tests.push({name,run}),ip='192.0.2.18';
const inspect=(t,role='staff',vote=t.slot.vote_id)=>t.activityRoute.GET(new Request(`${t.origin}/api/staff/vote-activity?vote_id=${encodeURIComponent(vote)}`,{headers:t.headers[role]}));
// Each new submission is a different fictional device; a transport retry keeps its ID.
const vote=(t,extra={},body={})=>{const submission_key=body.submission_key||crypto.randomUUID();return t.call('POST',{vote_id:t.slot.vote_id,gym_names:['더클라임 양재'],submission_key,voter_id:submission_key,...body},'member',{'cf-connecting-ip':ip,...extra})};
test('only active staff can inspect, no-store and safe input errors',async t=>{
 for(const role of ['member','anonymous']){const r=await inspect(t,role);assert.equal(r.status,401);assert.match(r.headers.get('cache-control'),/no-store/)}
 assert.equal((await inspect(t,'staff',"x' OR 1=1")).status,400);
 assert.equal((await inspect(t,'staff','VOTE_1999-01-01_WED')).status,404);
 assert.equal((await inspect(t)).status,200);
 t.sqlite.prepare('UPDATE staff_accounts SET active=0').run();assert.equal((await inspect(t)).status,401);
});
test('five devices flag network; retries do not inflate; no identity/raw IP leakage',async t=>{
 const submission_key=crypto.randomUUID();for(let i=0;i<2;i++)assert.equal((await vote(t,{}, {submission_key})).status,200);
 for(let i=0;i<4;i++)assert.equal((await vote(t)).status,200);await t.drain();
 const r=await inspect(t),s=await r.text(),data=JSON.parse(s);
 assert.equal(data.total_submissions,5);assert.equal(data.recorded_submissions,5);assert.equal(data.networks[0].submissions,5);assert.equal(data.networks[0].peak_10min,5);assert.equal(data.networks[0].gyms[0].votes,5);
 for(const secret of [ip,'TEST_STAFF','actor_tag','network_tag',t.env.VOTE_MONITOR_SECRET,t.headers.member.cookie])assert.equal(s.includes(secret),false);
 const raw=JSON.stringify(t.sqlite.prepare('SELECT * FROM gym_vote_activity_v1').all());assert.equal(raw.includes(ip),false);assert.equal(raw.includes('member:'),false);
 const publicResult=await (await t.call('GET')).text();assert.equal(publicResult.includes('network_label'),false);
});
test('network combines separate sessions but does not claim one person',async t=>{
 for(let i=0;i<5;i++){const m=await t.memberAuth.createMemberSession();assert.equal((await vote(t,{cookie:`ddoraiming_member_session=${m.token}`,'x-member-csrf':m.payload.csrf})).status,200)}await t.drain();
 const data=await (await inspect(t)).json();assert.equal(data.networks[0].session_count,5);assert.equal(data.networks[0].max_session_submissions,1);
});
test('separate networks and slots not mixed; IP/actor tags rotate per slot',async t=>{
 for(let i=0;i<4;i++)await vote(t,{'cf-connecting-ip':`192.0.2.${i+1}`});
 const other=t.data.weeks[1].slots[1].vote_id;await vote(t);await vote(t,{}, {vote_id:other});await t.drain();
 assert.equal((await (await inspect(t)).json()).flagged_network_count,0);
 const tags=[t.slot.vote_id,other].map(id=>t.sqlite.prepare('SELECT network_tag,actor_tag FROM gym_vote_activity_v1 WHERE vote_id=? AND network_tag IS NOT NULL ORDER BY submitted_at DESC, rowid DESC LIMIT 1').get(id));
 assert.notEqual(tags[0].network_tag,tags[1].network_tag);assert.notEqual(tags[0].actor_tag,tags[1].actor_tag);
});
test('untrusted/missing/proxy sentinel addresses stay unknown, not a shared offender',async t=>{
 for(const header of ['', 'not-an-ip', '2a06:98c0:3600::103'])await vote(t,{'cf-connecting-ip':header,'x-real-ip':ip,'x-forwarded-for':ip});await t.drain();
 const data=await (await inspect(t)).json();assert.equal(data.network_known_submissions,0);assert.equal(data.recorded_submissions,3);assert.equal(data.flagged_network_count,0);
 assert.equal(t.activity.visitorNetwork(new Request(t.origin,{headers:{'cf-connecting-ip':'2001:0db8::1'}})),t.activity.visitorNetwork(new Request(t.origin,{headers:{'cf-connecting-ip':'2001:db8::1'}})));
});
test('failed or delayed telemetry never delays or fails a vote',async t=>{
 let release;t.controls.activityWriteGate=new Promise(r=>release=r);
 const started=performance.now();const r=await Promise.race([vote(t),new Promise((_,reject)=>setTimeout(()=>reject(Error('vote waited for monitor')),1000))]);
 assert.equal(r.status,200);assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_activity_v1').get().n,0);release();await t.drain();
 t.controls.activityWriteGate=null;t.controls.failActivityWrite=true;assert.equal((await vote(t)).status,200);await t.drain();
 const data=await (await inspect(t)).json();assert.equal(data.total_submissions,2);assert.equal(data.unobserved_submissions,1);
 console.log(`  Vote response with blocked telemetry: ${(performance.now()-started).toFixed(1)}ms (isolated runtime)`);
});
test('ordinary vote result reads never query activity',async t=>{t.controls.queries.length=0;await t.call('GET');assert.equal(t.controls.queries.some(sql=>sql.includes('gym_vote_activity')),false)});
test('telemetry read failure and absent key do not break voting',async t=>{
 t.controls.failActivityRead=true;const r=await inspect(t);assert.equal(r.status,503);assert.equal((await r.text()).includes('SELECT'),false);assert.equal((await vote(t)).status,200);await t.drain();
 delete t.env.VOTE_MONITOR_SECRET;assert.equal((await inspect(t)).status,503);assert.equal((await vote(t)).status,200);
});
test('reset and rejected votes do not appear as current suspicious votes',async t=>{
 for(let i=0;i<5;i++)await vote(t);await t.drain();
 assert.equal((await t.call('PUT',{vote_id:t.slot.vote_id,action:'reset_votes'},'staff')).status,200);
 assert.equal((await (await inspect(t)).json()).flagged_network_count,0);
 await t.call('PUT',{vote_id:t.slot.vote_id,action:'set_status',status:'closed'},'staff');assert.equal((await vote(t)).status,409);await t.drain();
 assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_activity_v1').get().n,5);
});
test('one choice per device enforced; time-window boundary exact',async t=>{
 assert.equal((await vote(t,{}, {gym_names:['더클라임 양재','더클라임 성수']})).status,400);
 for(let i=0;i<5;i++)assert.equal((await vote(t)).status,200);await t.drain();
 const data=await (await inspect(t)).json();assert.equal(data.networks[0].submissions,5);assert.equal(data.networks[0].votes,5);
 const rows=Array.from({length:5},(_,i)=>({submission_group_id:`s${i}`,network_tag:'network',actor_tag:`a${i}`,submitted_at:new Date(1000000+i*150001).toISOString(),gym_name:'gym'}));assert.equal(t.activity.summarizeActivity(rows).flagged_network_count,0);
 rows[4].submitted_at=new Date(1600000).toISOString();assert.equal(t.activity.summarizeActivity(rows).networks[0].peak_10min,5);
});
test('retention and coverage preserve historical votes, index used',async t=>{
 await vote(t);await t.drain();t.sqlite.prepare("UPDATE gym_vote_activity_v1 SET submitted_at='2000-01-01T00:00:00.000Z'").run();
 const data=await (await inspect(t)).json();assert.equal(data.total_submissions,1);assert.equal(data.recorded_submissions,0);assert.equal(data.unobserved_submissions,1);
 const plan=t.sqlite.prepare('EXPLAIN QUERY PLAN SELECT * FROM gym_vote_activity_v1 WHERE vote_id=? AND submitted_at>=? ORDER BY submitted_at DESC LIMIT 2001').all(t.slot.vote_id,'2000');assert.match(JSON.stringify(plan),/idx_gym_vote_activity_slot_time/);
 const n=t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n;t.sqlite.exec(readFileSync(new URL('../drizzle/0013_vote_activity.sql',import.meta.url),'utf8'));assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,n);
});
test('large reports bounded and escaped React rendering; lazy staff-only UI',async t=>{
 const option=t.slot.options[0].option_id,at=new Date().toISOString();for(let i=0;i<2020;i++){t.sqlite.prepare("INSERT INTO gym_vote_entries_v2(vote_entry_id,vote_id,option_id,voter_id,submitted_at,submission_group_id,sheet_sync_status) VALUES(?,?,?,?,?,?,'pending')").run(`bulk${i}`,t.slot.vote_id,option,`device${i}`,at,`bulk${i}`);t.sqlite.prepare('INSERT INTO gym_vote_activity_v1 VALUES(?,?,?,?,?)').run(`bulk${i}`,t.slot.vote_id,`network${i}`,'session',at)}
 const data=await (await inspect(t)).json();assert.equal(data.limited,true);assert.equal(data.recorded_submissions,2001);
 const component=readFileSync(new URL('../app/staff-vote-activity.tsx',import.meta.url),'utf8'),page=readFileSync(new URL('../app/page.tsx',import.meta.url),'utf8');
 assert.equal(component.includes('dangerouslySetInnerHTML'),false);assert.equal(component.includes('setInterval'),false);assert.match(page,/staff&&data\?\.weeks.length>0&&<details/);assert.match(page,/monitorOpen&&<VoteActivityBoundary><Suspense/);
});
let failed=0;for(const {name,run}of tests){const t=await voteTestRuntime();try{t.data=await (await t.call('GET')).json();t.slot=t.data.weeks[1].slots[0];await run(t);console.log(`PASS ${name}`)}catch(e){failed++;console.error(`FAIL ${name}: ${e.stack}`)}finally{await t.drain();t.close()}}
console.log(`${tests.length-failed}/${tests.length} activity checks passed; no production votes used`);if(failed)process.exitCode=1;

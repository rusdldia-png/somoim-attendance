import assert from 'node:assert/strict';
import {voteTestRuntime} from './vote-test-runtime.mjs';
const tests=[],test=(name,run)=>tests.push({name,run});
// The current week's Wednesday can be closed naturally by Thursday.
const slotOf=body=>body.weeks[1].slots[0];
const options={gym_names:['더클라임 양재']};
test('four weeks expose eight independent slots and matching labels',async t=>{
 const body=await (await t.call('GET',undefined,'anonymous')).json();
 assert.deepEqual(body.weeks.map(w=>[w.key,w.label]),[['this','금주'],['next','차주'],['third','차차주'],['fourth','차차차주']]);
 assert.equal(new Set(body.weeks.flatMap(w=>w.slots.map(s=>s.vote_id))).size,8);
 for(let i=0;i<4;i++){assert.equal((Date.parse(body.weeks[i].week_start)-Date.parse(body.current_week))/86400000,i*7);assert.equal(body.weeks[i].slots.length,2)}
});
test('fourth-week vote, repeat and staff pick work without changing other weeks',async t=>{
 const before=await (await t.call('GET')).json(),slot=before.weeks[3].slots[0];
 for(let i=0;i<2;i++)assert.equal((await t.call('POST',{vote_id:slot.vote_id,...options})).status,200);
 assert.equal((await t.call('PUT',{action:'set_staff_pick',vote_id:slot.vote_id,gym_name:'더클라임 성수'},'staff')).status,200);
 const after=await (await t.call('GET')).json();
 assert.equal(after.weeks[3].slots[0].total_votes,1);assert.equal(after.weeks[3].slots[0].staff_picks[0].staff_name,'테스트 운영진');
 assert.deepEqual(after.weeks.slice(0,3),before.weeks.slice(0,3));
 assert.equal((await t.call('POST',{vote_id:slot.vote_id,...options},'anonymous')).status,401);
 assert.equal((await t.call('PUT',{action:'set_staff_pick',vote_id:slot.vote_id,gym_name:'더클라임 성수'},'member')).status,403);
});
test('month/year rollover keeps vote IDs, results and closed status',async()=>{
 const t=await voteTestRuntime({now:Date.parse('2026-12-27T12:00:00+09:00')});
 try{
  const first=await (await t.call('GET',undefined,'anonymous')).json(),slot=first.weeks[3].slots[0];
  assert.equal(first.weeks[3].week_start,'2027-01-17');
  await t.call('POST',{vote_id:slot.vote_id,...options});
  await t.call('PUT',{action:'finalize_vote',vote_id:slot.vote_id,gym_name:'더클라임 양재'},'staff');
  t.setClock(Date.parse('2027-01-03T12:00:00+09:00'));
  const next=await (await t.call('GET',undefined,'anonymous')).json();
  assert.equal(next.weeks[2].slots[0].vote_id,slot.vote_id);
  assert.equal(next.weeks[2].slots[0].total_votes,1);
  assert.equal(next.weeks[2].slots[0].status,'closed');
  assert.equal(next.weeks[3].week_start,'2027-01-24');
  assert.equal(next.weeks[3].slots[0].open,true);
 }finally{await t.drain();t.close()}
});
test('anonymous writes denied',async t=>assert.equal((await t.call('POST',options,'anonymous')).status,401));
test('member cannot manage votes',async t=>assert.equal((await t.call('PUT',{action:'reset_votes',vote_id:t.slot.vote_id})).status,403));
test('member CSRF denied',async t=>assert.equal((await t.call('POST',{vote_id:t.slot.vote_id,...options},'member',{'x-member-csrf':'wrong'})).status,401));
test('staff cross-origin write denied',async t=>assert.equal((await t.call('PUT',{action:'set_status',status:'closed',vote_id:t.slot.vote_id},'staff',{origin:'https://untrusted.invalid'})).status,403));
test('same device repeat stays one vote',async t=>{for(let i=0;i<2;i++){const r=await t.call('POST',{vote_id:t.slot.vote_id,...options});assert.equal(r.status,200);assert.equal(slotOf((await r.json()).data).total_votes,1)}assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,1)});
test('changed selection updates the existing vote',async t=>{await t.call('POST',{vote_id:t.slot.vote_id,...options});const r=await t.call('POST',{vote_id:t.slot.vote_id,gym_names:['더클라임 성수']});const slot=slotOf((await r.json()).data);assert.equal(slot.total_votes,1);assert.equal(slot.options.find(o=>o.gym_name==='더클라임 성수').votes,1);assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,1)});
test('same submission retry is idempotent',async t=>{const body={vote_id:t.slot.vote_id,...options,submission_key:crypto.randomUUID()};await t.call('POST',body);await t.call('POST',body);assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,1)});
test('closed vote rejects direct POST and creates no candidate',async t=>{await t.call('PUT',{action:'finalize_vote',vote_id:t.slot.vote_id,gym_name:'더클라임 양재'},'staff');const r=await t.call('POST',{vote_id:t.slot.vote_id,gym_names:['마감 후 새 암장']});assert.equal(r.status,409);assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,0);assert.equal(t.sqlite.prepare("SELECT COUNT(*) n FROM gym_vote_options_v2 WHERE gym_name='마감 후 새 암장'").get().n,0)});
test('closed revote is rejected and preserves the original vote',async t=>{await t.call('POST',{vote_id:t.slot.vote_id,...options});await t.call('PUT',{action:'finalize_vote',vote_id:t.slot.vote_id,gym_name:'더클라임 양재'},'staff');const before=t.sqlite.prepare('SELECT option_id FROM gym_vote_entries_v2').get().option_id,r=await t.call('POST',{vote_id:t.slot.vote_id,gym_names:['더클라임 성수']});assert.equal(r.status,409);assert.equal(t.sqlite.prepare('SELECT option_id FROM gym_vote_entries_v2').get().option_id,before);assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,1)});
test('close between validation and insert is blocked',async t=>{t.controls.beforeBatch=()=>t.sqlite.prepare("UPDATE gym_vote_sessions_v3 SET status='closed' WHERE vote_id=?").run(t.slot.vote_id);const r=await t.call('POST',{vote_id:t.slot.vote_id,...options});assert.equal(r.status,409);assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,0)});
test('session window overrides candidate window',async t=>{t.sqlite.prepare("UPDATE gym_vote_sessions_v3 SET end_at='2000-01-01T00:00:00Z' WHERE vote_id=?").run(t.slot.vote_id);assert.equal((await t.call('POST',{vote_id:t.slot.vote_id,...options})).status,409)});
test('malformed inputs return 400, not 500',async t=>{for(const body of ['{',null,{vote_id:t.slot.vote_id,gym_names:'bad'},{vote_id:t.slot.vote_id,option_ids:[{}]}])assert.equal((await t.call('POST',body)).status,400)});
test('invalid gym HTML rejected',async t=>assert.equal((await t.call('POST',{vote_id:t.slot.vote_id,gym_names:['<script>alert(1)</script>']})).status,400));
test('post-commit result failure must not report vote failure',async t=>{t.controls.failResults=true;const r=await t.call('POST',{vote_id:t.slot.vote_id,...options});assert.equal(r.status,200);assert.equal((await r.json()).ok,true);assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,1)});
test('GET cannot restore stale cross-instance results',async t=>{await t.call('GET');const option=t.slot.options[0].option_id;t.sqlite.prepare("INSERT INTO gym_vote_entries_v2 VALUES('other-worker',?,?,NULL,?,'other-group','pending')").run(t.slot.vote_id,option,new Date().toISOString());const r=await t.call('GET');assert.equal(slotOf(await r.json()).total_votes,1);assert.match(r.headers.get('cache-control'),/no-store/)});
test('staff recommendation records authenticated identity',async t=>{const r=await t.call('PUT',{action:'set_staff_pick',vote_id:t.slot.vote_id,gym_name:'더클라임 성수',staff_name:'forged',staff_key:'forged'},'staff');assert.equal(r.status,200);const pick=slotOf((await r.json()).data).staff_picks[0];assert.equal(pick.staff_key,'TEST_STAFF');assert.equal(pick.staff_name,'테스트 운영진')});
test('management rejects nonexistent slot',async t=>assert.equal((await t.call('PUT',{action:'finalize_vote',vote_id:'MISSING',gym_name:'더클라임 양재'},'staff')).status,404));
test('merged aliases are ranked by combined votes',async t=>{
 const base=t.slot.options[0];
 for(const [id,gym,count] of [['other','피커스 종로',4],['alias-a','서울숲 잠실',3],['alias-b','서울숲클라이밍 잠실점',2]]){
  t.sqlite.prepare("INSERT INTO gym_vote_options_v2 VALUES(?,?,?,?,?,99,1,?,?,'pending',?,?)").run(id,t.slot.vote_id,base.week_start,base.meeting_day,gym,base.start_at,base.end_at,new Date().toISOString(),new Date().toISOString());
  for(let i=0;i<count;i++)t.sqlite.prepare("INSERT INTO gym_vote_entries_v2 VALUES(?,?,?,NULL,?,?,'pending')").run(`${id}-${i}`,t.slot.vote_id,id,new Date().toISOString(),`${id}-${i}`);
 }
 const slot=slotOf(await (await t.call('GET')).json()),top=slot.options.filter(o=>o.votes>0);
 assert.equal(top[0].votes,5);assert.equal(top[0].rank,1);assert.equal(top[1].votes,4);assert.equal(top[1].rank,2);assert.equal(slot.total_votes,9);
});
test('requested gym abbreviations combine existing votes',async t=>{
 const base=t.slot.options[0],names=['더클 강남','덕클 강남','더클라임 강남','클팍 강남','클라이밍파크 강남','닷클','닷클라이밍'];
 for(const [index,gym] of names.entries()){
  const id=`requested-alias-${index}`;
  t.sqlite.prepare("INSERT INTO gym_vote_options_v2 VALUES(?,?,?,?,?,99,1,?,?,'pending',?,?)").run(id,t.slot.vote_id,base.week_start,base.meeting_day,gym,base.start_at,base.end_at,new Date().toISOString(),new Date().toISOString());
  t.sqlite.prepare("INSERT INTO gym_vote_entries_v2 VALUES(?,?,?,NULL,?,?,'pending')").run(`entry-${id}`,t.slot.vote_id,id,new Date().toISOString(),`group-${id}`);
 }
 const slot=slotOf(await(await t.call('GET')).json());
 assert.equal(slot.options.find(x=>x.gym_name==='더클라임 강남')?.votes,3);
 assert.equal(slot.options.find(x=>x.gym_name==='클라이밍파크 강남')?.votes,2);
 assert.equal(slot.options.find(x=>x.gym_name==='닷클라이밍')?.votes,2);
 assert.equal(slot.total_votes,7);
});
test('typed new gym registers on vote and alias reuses it',async t=>{
 const first=await t.call('POST',{vote_id:t.slot.vote_id,gym_names:['클팍 강남']});assert.equal(first.status,200);
 const second=await t.call('POST',{vote_id:t.slot.vote_id,gym_names:['클라이밍파크 강남'],voter_id:'second-device-0001'});assert.equal(second.status,200);
 const slot=slotOf(await(await t.call('GET')).json());assert.equal(slot.options.find(x=>x.gym_name==='클라이밍파크 강남')?.votes,2);
 assert.equal(t.sqlite.prepare("SELECT COUNT(*) n FROM gym_vote_options_v2 WHERE gym_name='클라이밍파크 강남'").get().n,1);
});
test('two devices keep separate votes',async t=>{await t.call('POST',{vote_id:t.slot.vote_id,...options,voter_id:'device-aaaaaaaa-0001'},'member');await t.call('POST',{vote_id:t.slot.vote_id,...options,voter_id:'device-bbbbbbbb-0002'},'member');assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,2)});
test('parallel retry of one request inserts only once',async t=>{const body={vote_id:t.slot.vote_id,...options,submission_key:crypto.randomUUID()};const results=await Promise.all([t.call('POST',body),t.call('POST',body)]);assert.ok(results.every(r=>r.status===200));assert.equal(t.sqlite.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2').get().n,1)});
test('reset and reopen apply to the selected slot only',async t=>{await t.call('POST',{vote_id:t.slot.vote_id,...options});await t.call('PUT',{action:'finalize_vote',vote_id:t.slot.vote_id,gym_name:'더클라임 양재'},'staff');const r=await t.call('PUT',{action:'reset_votes',vote_id:t.slot.vote_id},'staff'),slot=slotOf((await r.json()).data);assert.equal(slot.total_votes,0);assert.equal(slot.open,true);assert.equal(slot.finalized_gym,'');assert.equal((await t.call('POST',{vote_id:t.slot.vote_id,...options})).status,200)});
test('separate weekly polls stay independent for one device',async t=>{const data=await(await t.call('GET')).json(),slots=data.weeks.flatMap(w=>w.slots).slice(1,5);for(const slot of slots)assert.equal((await t.call('POST',{vote_id:slot.vote_id,...options})).status,200);assert.equal(t.sqlite.prepare("SELECT COUNT(DISTINCT vote_id) n FROM gym_vote_entries_v2 WHERE voter_id='member-device-0001'").get().n,4)});
test('public reads and vote replies omit staff keys while preserving PICK and totals',async t=>{
 await t.call('PUT',{action:'set_staff_pick',vote_id:t.slot.vote_id,gym_name:'더클라임 성수'},'staff');
 await t.call('POST',{vote_id:t.slot.vote_id,...options});
 const staffBody=await (await t.call('GET',undefined,'staff')).json(),staffPick=slotOf(staffBody).staff_picks[0];
 assert.equal(staffPick.staff_key,'TEST_STAFF');
 const expected=structuredClone(staffBody);
 for(const slot of expected.weeks.flatMap(week=>week.slots))for(const pick of slot.staff_picks)delete pick.staff_key;
 for(const role of ['anonymous','member']){
  const response=await t.call('GET',undefined,role),body=await response.json();
  assert.equal(response.status,200);assert.deepEqual(body,expected);
  assert.deepEqual(Object.keys(slotOf(body).staff_picks[0]).sort(),['canonical_place','staff_name','updated_at']);
 }
 const response=await t.call('POST',{vote_id:t.slot.vote_id,gym_names:['더클라임 성수']}),body=await response.json();
 assert.equal(response.status,200);assert.equal(slotOf(body.data).total_votes,1);
 assert.equal(slotOf(body.data).staff_picks[0].staff_name,'테스트 운영진');
 assert.equal(JSON.stringify(body).includes('staff_key'),false);
 assert.equal(t.sqlite.prepare('SELECT staff_key FROM gym_vote_staff_picks_v4').get().staff_key,'TEST_STAFF');
});
test('staff can change and remove an existing PICK after public projection',async t=>{
 for(const gym of ['더클라임 성수','더클라임 양재']){
  const response=await t.call('PUT',{action:'set_staff_pick',vote_id:t.slot.vote_id,gym_name:gym},'staff');
  assert.equal(response.status,200);assert.equal(slotOf((await response.json()).data).staff_picks[0].canonical_place,gym);
  const pick=slotOf(await (await t.call('GET',undefined,'anonymous')).json()).staff_picks[0];
  assert.equal(pick.canonical_place,gym);assert.equal('staff_key' in pick,false);
 }
 const response=await t.call('PUT',{action:'remove_staff_pick',vote_id:t.slot.vote_id},'staff');
 assert.equal(response.status,200);assert.equal(slotOf((await response.json()).data).staff_picks.length,0);
 assert.equal(slotOf(await (await t.call('GET',undefined,'anonymous')).json()).staff_picks.length,0);
});
let failed=0;
for(const {name,run} of tests){const t=await voteTestRuntime();try{t.slot=slotOf(await (await t.call('GET')).json());await run(t);console.log(`PASS ${name}`)}catch(error){failed++;console.error(`FAIL ${name}: ${error.message}`)}finally{await t.drain();t.close()}}
console.log(`${tests.length-failed}/${tests.length} vote route checks passed (isolated SQLite; no live votes)`);if(failed)process.exitCode=1;

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const routePath=resolve('app/api/sync/central-delta/route.ts');
const baselinePath=process.argv[2],fixtureKey='central-delta-isolated-fixture-key';
const token=createHash('sha256').update(fixtureKey).digest('hex');
const months=Array.from({length:9},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`);
const stamp='2026-10-11T12:00:00.000Z';
const fixture={version:'fixture',synced_at:stamp,checked_at:stamp,source:'fixture',sheets:{
  members:[{member_id:'M1',real_name:'시험 회원',app_id:'fixture',join_date:'2026-01-01',status:'active'},{member_id:'M2',real_name:'보존 회원',app_id:'retained',join_date:'2026-01-01',status:'inactive',memo:'x'.repeat(260000)}],
  events:months.map((month,i)=>({event_id:`E${i}`,event_date:month+'-10',title:'시험 모임',manual_override:'1'})),
  attendance:months.flatMap((month,i)=>[{event_id:`E${i}`,local_member_id:'M1',attendance_status:'attended',manual_override:'1'},{event_id:`E${i}`,local_member_id:'M2',attendance_status:'absent',manual_override:'0'}]),
  profiles:[{profile_id:'P1',member_id:'M1',drive_file_id:'fixture',active:'1',representative:'1'}],exceptions:[]
}};
const cases=[
  {changes:{members:[{...fixture.sheets.members[0],app_id:'changed'}]}},
  {changes:{profiles:[{...fixture.sheets.profiles[0],drive_file_id:'changed'}]}},
  {changes:{attendance:[{...fixture.sheets.attendance[0],attendance_status:'absent'}]}},
  {changes:{events:[{...fixture.sheets.events[0],event_date:'2026-09-10'}]}},
  {changes:{members:[{member_id:'M3',real_name:'신규 시험',join_date:'2026-09-01',status:'active'}]}},
  {changes:{events:[{event_id:'E0',is_deleted:'1'}]}},
  {changes:{exceptions:[{exception_id:'X1',local_member_id:'M1',start_date:'2026-08-01',reason_code:'fixture',is_active:'1'}]}},
  {changes:{},materialize_months:['2026-09']}
];
function normalized(value){return JSON.parse(JSON.stringify(value));}
async function scenario(before,{failure=false,delayMs=0}={}){
  const sources=new Map();if(before)sources.set(routePath,readFileSync(baselinePath,'utf8'));
  const t=await voteTestRuntime({now:Date.parse(stamp),sources});
  let active=0,peak=0,maxBodyBytes=0,failNext=failure;
  try{
    t.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY=fixtureKey;
    const store=t.load(resolve('app/api/_snapshot-store.ts')),domain=t.load(resolve('app/central-delta-domain.ts'));
    await store.upsertSnapshotRecord('staff-central-v1',fixture,{},stamp);
    await store.upsertSnapshotRecord('public-central-v1',{...fixture,sheets:{events:fixture.sheets.events}}, {},stamp);
    for(const month of months)await store.upsertSnapshotRecord('staff-month-v1:'+month,domain.buildMonthSnapshot(fixture,month,'fixture',stamp),{},stamp);
    const prepare=t.db.prepare;
    t.db.prepare=sql=>{
      const statement=prepare(sql);
      for(const operation of ['first','all','run']){
        const original=statement[operation];statement[operation]=async()=>{
          active++;peak=Math.max(peak,active);
          try{
            if(delayMs)await new Promise(resolve=>setTimeout(resolve,delayMs));
            if(failNext&&operation==='run'&&sql.startsWith('UPDATE central_data_snapshots')){failNext=false;throw Error('Isolated month write failure');}
            const result=await original.call(statement);
            if(operation!=='run'){
              const bytes=Buffer.byteLength(JSON.stringify(result));maxBodyBytes=Math.max(maxBodyBytes,bytes);
              assert.ok(bytes<2000000,'Each D1 JSON result stays below aggregate size limit');
            }
            return result;
          }finally{active--;}
        };
      }
      return statement;
    };
    const route=t.load(routePath);
    const request=(body,authorized=true)=>new Request(t.origin+'/api/sync/central-delta',{method:'POST',headers:{'content-type':'application/json',...(authorized?{'x-main-sync-token':token}:{})},body:JSON.stringify({version:'changed',synced_at:stamp,...body})});
    const unauthorized=await route.POST(request(cases[0],false));assert.equal(unauthorized.status,403);
    const invalid=await route.POST(request({changes:{members:[null]}}));assert.equal(invalid.status,500);
    const started=performance.now();const first=await route.POST(request(cases[0]));const ms=performance.now()-started;
    if(failure){assert.equal(first.status,500);assert.equal(active,0,'Every started operation settles before failure response');assert.equal((await route.POST(request(cases[0]))).status,200);}
    else assert.equal(first.status,200);
    const responses=failure?[]:[normalized(await first.json())];
    for(const body of cases.slice(1)){const response=await route.POST(request(body));assert.equal(response.status,200);responses.push(normalized(await response.json()));}
    assert.equal(active,0);if(!before)assert.ok(peak<=3,'At most three independent months are in flight');
    const rows=t.sqlite.prepare('SELECT cache_key,body_json,versions_json FROM central_data_snapshots ORDER BY cache_key').all();
    const sept=JSON.parse(rows.find(row=>row.cache_key==='staff-month-v1:2026-09').body_json),jan=JSON.parse(rows.find(row=>row.cache_key==='staff-month-v1:2026-01').body_json);
    assert.equal(sept.sheets.members.find(row=>row.member_id==='M1').app_id,'changed');
    assert.ok(sept.sheets.members.some(row=>row.member_id==='M3'));assert.ok(!jan.sheets.members.some(row=>row.member_id==='M3'));
    assert.equal(sept.sheets.attendance.find(row=>row.local_member_id==='M2').attendance_status,'absent');
    assert.equal(sept.sheets.members.find(row=>row.member_id==='M2').status,'inactive');
    return {rows:normalized(rows),responses,metrics:{ms,peak,maxBodyBytes}};
  }finally{t.close();}
}
const after=await scenario(false,{delayMs:20});
let comparison=null;
if(baselinePath){const before=await scenario(true,{delayMs:20});assert.deepEqual(after.rows,before.rows);assert.deepEqual(after.responses,before.responses);assert.ok(after.metrics.ms<before.metrics.ms*.7);comparison={before:before.metrics,after:after.metrics};}
await scenario(false,{failure:true,delayMs:5});
const result={ok:true,cases:cases.length,auth_preserved:true,rows_identical:!!comparison,bounded_month_concurrency:3,failed_writes_settled:true,comparison};
writeFileSync(resolve('../output/sync-performance-qa/central-delta-test.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));

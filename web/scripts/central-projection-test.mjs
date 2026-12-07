import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {gzipSync,brotliCompressSync} from 'node:zlib';
import {voteTestRuntime} from './vote-test-runtime.mjs';

// Read-only historical input; only the disposable in-memory SQL database is written.
const original=JSON.parse(readFileSync('../viewer/cache/central.json','utf8'));
const month=[...new Set(original.sheets.events.map(e=>e.event_date.slice(0,7)))].sort().at(-1);
const ids=new Set(original.sheets.events.filter(e=>e.event_date.startsWith(month)).map(e=>e.event_id));
const body={version:'projection-test',synced_at:original.synced_at,checked_at:original.synced_at,source:original.source,sheets:{...original.sheets,attendance:original.sheets.attendance.filter(a=>ids.has(a.event_id))}};
const eventId=body.sheets.attendance.find(a=>a.attendance_status==='attended')?.event_id;
async function run(before){
 const sources=new Map();
 if(before)for(const file of ['app/api/staff/central-data/route.ts','app/api/_member-public.ts'])sources.set(resolve(file),execFileSync('git',['show',`512b7fce548cda239af75fa01ca18a87be4e8ce7:${file}`],{encoding:'utf8'}));
 const t=await voteTestRuntime({sources});
 try{
  const store=t.load(resolve('app/api/_snapshot-store.ts'));
  await store.upsertSnapshotRecord('staff-month-v1:'+month,body,{},body.synced_at);
  await store.upsertSnapshotRecord('staff-central-v1',original,{},body.synced_at);
  await store.upsertSnapshotRecord('public-central-v1',{sheets:{events:body.sheets.events}}, {},body.synced_at);
  const prepare=t.db.prepare;let dbBytes=0;
  t.db.prepare=sql=>{const statement=prepare(sql);for(const op of ['first','all']){const fn=statement[op];statement[op]=async()=>{const value=await fn.call(statement);dbBytes+=Buffer.byteLength(JSON.stringify(value));return value}}return statement};
  const central=t.load(resolve('app/api/staff/central-data/route.ts')),publicApi=t.load(resolve('app/api/_member-public.ts'));
  const start=performance.now(),response=await central.GET(new Request(t.origin+'/api/staff/central-data?month='+month,{headers:t.headers.staff})),text=await response.text(),staffMs=performance.now()-start;
  assert.equal(response.status,200);const payload=JSON.parse(text),staffDbBytes=dbBytes;
  dbBytes=0;const pStart=performance.now(),participants=await publicApi.publicEventParticipants(eventId,t.memberAuth?'test-sid':''),participantMs=performance.now()-pStart,participantDbBytes=dbBytes;
  dbBytes=0;await publicApi.resolvePublicProfileToken('missing','test-sid');const profileDbBytes=dbBytes;
  assert.equal((await store.readSnapshotRecord('staff-month-v1:'+month)).body_json,JSON.stringify(body),'source snapshot unchanged');
  const notModified=await central.GET(new Request(t.origin+'/api/staff/central-data?month='+month,{headers:{...t.headers.staff,'x-known-data-key':response.headers.get('x-data-key')}}));assert.equal(notModified.status,304);
  if(!before){const project=t.load(resolve('app/api/_viewer-projection.ts'));assert.ok(JSON.stringify(await project.readStaffViewerSnapshot('staff-month-v1:'+month))===JSON.stringify(project.projectStaffBody(body)),'SQL and fallback projections agree');const count=t.controls.queries.length;await project.readParticipantViewerSnapshot(month,eventId);assert.equal(t.controls.queries.length,count,'existing source-data reuse must not turn into an extra monthly DB read');t.setClock(Date.now()+31_000);await project.readParticipantViewerSnapshot(month,eventId);assert.equal(t.controls.queries.length,count+1,'expired source data must be read again');}
  return {payload,participants,metrics:{before,month,rows:Object.fromEntries(Object.entries(body.sheets).map(([key,rows])=>[key,rows.length])),staffJson:Buffer.byteLength(text),staffGzip:gzipSync(text).length,staffBrotli:brotliCompressSync(text).length,staffDbBytes,participantDbBytes,profileDbBytes,staffMs,participantMs}};
 }finally{t.close()}
}
const before=await run(true),after=await run(false);
const appNamedParticipants=rows=>({...rows,participants:rows.participants.map(person=>({...person,display_name:person.app_id?.trim()||person.display_name})).sort((a,b)=>a.display_name.localeCompare(b.display_name,'ko-KR')||a.app_id.localeCompare(b.app_id,'ko-KR'))});
assert.deepEqual(JSON.parse(JSON.stringify(after.participants)),JSON.parse(JSON.stringify(appNamedParticipants(before.participants))),'Somoim display names use the same identities and signed profile URLs without status data');
for(const [sheet,rows] of Object.entries(after.payload.sheets))for(let i=0;i<rows.length;i++)for(const [key,value] of Object.entries(rows[i]))assert.equal(value,before.payload.sheets[sheet][i][key]??'',`${sheet}.${key} preserved`);
assert.ok(after.metrics.staffJson<before.metrics.staffJson*.8);assert.ok(after.metrics.participantDbBytes<before.metrics.participantDbBytes*.5);assert.ok(after.metrics.profileDbBytes<before.metrics.profileDbBytes*.2);
mkdirSync('outputs/startup-profile',{recursive:true});writeFileSync('outputs/startup-profile/projection-comparison.json',JSON.stringify([before.metrics,after.metrics],null,2));console.log(JSON.stringify([before.metrics,after.metrics],null,2));

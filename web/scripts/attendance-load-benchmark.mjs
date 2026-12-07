import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {voteTestRuntime} from './vote-test-runtime.mjs';
// Identical fictional input and 80ms D1-read latency. Not a real-device timing claim.
const previous='e191ff585868af8ba1f3c4ea9c0d351de6b0d379';
async function run(before){
 const sources=new Map();
 if(before)for(const file of ['app/api/staff/central-data/route.ts','app/api/_new-member-grace.ts'])sources.set(resolve(file),execFileSync('git',['show',`${previous}:${file}`],{encoding:'utf8'}));
 const t=await voteTestRuntime({now:Date.parse('2026-09-18T03:00:00Z'),sources});
 try{
  const store=t.load(resolve('app/api/_snapshot-store.ts'));
  const members=Array.from({length:70},(_,i)=>({member_id:'M'+i,join_date:`2026-${String(i%8+1).padStart(2,'0')}-02`,status:'active'}));
  const events=Array.from({length:9},(_,i)=>({event_id:'E'+i,event_date:`2026-${String(i+1).padStart(2,'0')}-10`}));
  for(let m=1;m<=9;m++)await store.upsertSnapshotRecord(`staff-month-v1:2026-${String(m).padStart(2,'0')}`,{version:'benchmark',sheets:{members,events,attendance:[],profiles:[],exceptions:[]}},{},'2026-09-18');
  const route=t.load(resolve('app/api/staff/central-data/route.ts'));t.controls.queries.length=0;t.controls.queryDelayMs=80;
  const start=performance.now(),response=await route.GET(new Request(t.origin+'/api/staff/central-data?month=2026-09',{headers:t.headers.staff}));await response.text();
  return{mode:before?'before':'after',status:response.status,ms:Math.round(performance.now()-start),snapshotReads:t.controls.queries.filter(x=>x.includes('FROM central_data_snapshots')).length};
 }finally{t.close()}
}
const before=await run(true),after=await run(false);console.log(JSON.stringify({before,after,speedup:(before.ms/after.ms).toFixed(2),scope:'controlled 70-member cold route; artificial 80ms D1 read latency, not production phone timing'},null,2));

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const routePath=resolve('app/api/sync/central-delta/route.ts');
const sources=new Map([[routePath,readFileSync(routePath,'utf8').replace('console.warn(','console.error(')]]);
const t=await voteTestRuntime({sources});
try{
 t.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY='profile-retention-fixture';
 const token=createHash('sha256').update(t.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).digest('hex');
 const store=t.load(resolve('app/api/_snapshot-store.ts')),route=t.load(routePath),staff=t.load(resolve('app/api/staff/central-data/route.ts'));
 const body={version:'old',synced_at:'2026-10-01',checked_at:'2026-10-01',source:'fixture',sheets:{members:[{member_id:'M1',real_name:'신규',status:'active'}],events:[],attendance:[],exceptions:[],profiles:[]}};
 await store.upsertSnapshotRecord('staff-central-v1',body,{profiles:'old'},body.synced_at);
 await store.upsertSnapshotRecord('staff-month-v1:2026-10',body,{},body.synced_at);
 const original=t.db.prepare;
 t.db.prepare=sql=>{const statement=original(sql),bind=statement.bind;statement.bind=(...args)=>{bind(...args);if(args.at(-1)==='staff-central-v1'&&sql.startsWith('UPDATE central_data_snapshots'))statement.run=async()=>{throw Error('full snapshot write limit')};return statement};return statement};
 const profile={profile_id:'P1',member_id:'M1',drive_file_id:'existing-profile-file',active:'1',representative:'1',updated_at:'2026-10-12'};
 async function publish(p,version){const response=await route.POST(new Request(t.origin+'/api/sync/central-delta',{method:'POST',headers:{'content-type':'application/json','x-main-sync-token':token},body:JSON.stringify({version,changes:{profiles:[p]}})}));assert.equal(response.status,200);return response.json()}
 const result=await publish(profile,'new');assert.equal(result.full_snapshot_updated,false);
 assert.deepEqual(JSON.parse((await store.readSnapshotRecord('staff-central-v1')).body_json).sheets.profiles,[]);
 // Reproduce the later monthly rebuild from the still-old full snapshot.
 await store.upsertSnapshotRecord('staff-month-v1:2026-10',body,{},body.synced_at);
 const request=()=>new Request(t.origin+'/api/staff/central-data?month=2026-10',{headers:t.headers.staff});
 const response=await staff.GET(request()),visible=await response.json();assert.equal(response.status,200);assert.equal(visible.sheets.profiles[0].drive_file_id,profile.drive_file_id);
 const fullResponse=await staff.GET(new Request(t.origin+'/api/staff/central-data',{headers:t.headers.staff}));assert.equal((await fullResponse.json()).sheets.profiles[0].drive_file_id,profile.drive_file_id);
 const refreshed=await staff.GET(new Request(t.origin+'/api/staff/central-data?month=2026-10&refresh=1',{headers:t.headers.staff}));assert.equal((await refreshed.json()).sheets.profiles[0].drive_file_id,profile.drive_file_id);
 const oldKey=response.headers.get('x-data-key');await publish({...profile,active:'0'},'removed');
 const changed=await staff.GET(new Request(t.origin+'/api/staff/central-data?month=2026-10',{headers:{...t.headers.staff,'x-known-data-key':oldKey}}));assert.equal(changed.status,200);assert.equal((await changed.json()).sheets.profiles[0].active,'0');
 assert.deepEqual(visible.sheets.members,body.sheets.members.map(r=>Object.fromEntries(['member_id','real_name','app_id','aliases','status','birthday','join_date','memo','phone_number'].map(k=>[k,r[k]||'']))));
 const denied=await staff.GET(new Request(t.origin+'/api/staff/central-data?month=2026-10'));assert.equal(denied.status,401);
 console.log(JSON.stringify({ok:true,deferred_full_write_reproduced:true,stale_month_rebuild_retains_profile:true,inactive_profile_preserved:true,profile_version_invalidates_304:true,staff_auth_preserved:true}));
}finally{t.close()}

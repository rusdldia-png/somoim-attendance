import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {voteTestRuntime} from './vote-test-runtime.mjs';

// Google writes are replaced only at the network boundary; D1 SQL, sessions,
// snapshot sanitizers, profile routes and the retention route run unchanged.
const sources=new Map([[resolve('app/api/_central-sheet.ts'),`export async function purgePrivateSheetCells(){return{cells:0,sheets:0}}`]]);
const t=await voteTestRuntime({now:Date.parse('2026-10-20T03:00:00Z'),sources}),load=file=>t.load(resolve(file));
try{
 const d=load('app/privacy-retention-domain.ts'),s=load('app/privacy-sheet-domain.ts');
 assert.equal(d.addMonths('2026-01-31'),'2026-04-30');
 const rule={member_id:'OLD_TEST',status:'inactive',inactive_since:'2026-07-20',erase_after:'2026-10-20'};
 assert.equal(d.expiredIds([rule],new Date('2026-10-19T14:59:59Z')).size,0);
 assert.equal(d.expiredIds([rule],new Date('2026-10-19T15:00:00Z')).size,1);
 assert.equal(d.expiredIds([{...rule,status:'active'}]).size,0);
 const values=[['member_id','real_name','status','join_date','attendance_rate'],['OLD_TEST','옛 개인정보','inactive','2020-01-01','=C2/10'],['KEEP','현재회원','active','2026-01-01','=C3/10']],copy=JSON.stringify(values),edits=s.privacySheetEdits('members',values,new Set(['OLD_TEST']));
 assert.equal(JSON.stringify(values),copy);assert.deepEqual(Array.from(edits.next[1]),['','','','','=C2/10']);assert.equal(edits.next.length,values.length);assert.equal(JSON.stringify(edits.next[2]),JSON.stringify(values[2]));
 assert.throws(()=>s.privacySheetEdits('members',[values[0],['OLD_TEST','=PRIVATE_VALUE()','inactive','2020-01-01']],new Set(['OLD_TEST'])));
 const store=load('app/api/_snapshot-store.ts'),privacy=load('app/api/_remote-privacy.ts');
 const sheets={members:[{member_id:'OLD_TEST',real_name:'옛 개인정보',app_id:'old-alias',birthday:'1980-01-01',status:'inactive',join_date:'2020-01-01'},{member_id:'KEEP',real_name:'현재회원',status:'active',join_date:'2026-01-01'}],events:[{event_id:'E',event_date:'2026-10-01',event_time:'20:00',applicant_count:'2'}],attendance:[{event_id:'E',local_member_id:'OLD_TEST',attendance_status:'attended',manual_override:'1',raw_value:'옛 개인정보'},{event_id:'E',local_member_id:'KEEP',attendance_status:'attended',manual_override:'1'}],exceptions:[{exception_id:'X',local_member_id:'OLD_TEST',start_date:'2026-01-01',end_date:'2026-12-31',is_active:'1',reason_code:'injury',reason_text:'민감한 사유'}],profiles:[{profile_id:'P1',member_id:'OLD_TEST',drive_file_id:'old-photo-file-123',active:'1',representative:'1'},{profile_id:'P2',member_id:'KEEP',drive_file_id:'shared-photo-file-123',active:'1',representative:'1'},{profile_id:'P3',member_id:'OLD_TEST',drive_file_id:'shared-photo-file-123',active:'1',representative:'1'}]};
 await store.upsertSnapshotRecord('staff-central-v1',{sheets},{},'2026-10-20');
 await store.upsertSnapshotRecord('staff-month-v1:2026-10',{sheets},{},'2026-10-20');
 const blobs=new Map([['old-photo-file-123',1],['shared-photo-file-123',1]]),removed=[];
 t.env.PROFILE_IMAGES={delete:async id=>{removed.push(id);blobs.delete(id)},get:async id=>blobs.has(id)?{body:new Uint8Array([1]),writeHttpMetadata(){}}:null,head:async id=>blobs.has(id)?{customMetadata:{}}:null};
 const route=load('app/api/sync/member-retention/route.ts');t.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY='fixture';const token=createHash('sha256').update('fixture').digest('hex');
 const request=(rules,key=token)=>new Request(t.origin+'/api/sync/member-retention',{method:'POST',headers:{'content-type':'application/json','x-main-sync-token':key},body:JSON.stringify({rules})});
 assert.equal((await route.POST(request([rule],'invalid'))).status,403);
 const response=await route.POST(request([rule,{member_id:'KEEP',status:'active',inactive_since:'',erase_after:''}]));assert.equal(response.status,200);assert.equal((await response.json()).erased,1);
 assert.deepEqual(removed,['old-photo-file-123']);assert.equal(blobs.has('shared-photo-file-123'),true);
 const raw=JSON.parse(t.sqlite.prepare("SELECT body_json FROM central_data_snapshots WHERE cache_key='staff-central-v1'").get().body_json);
 assert.equal(JSON.stringify(raw).includes('OLD_TEST'),false);assert.equal(JSON.stringify(raw).includes('옛 개인정보'),false);assert.equal(JSON.stringify(raw).includes('민감한 사유'),false);assert.equal(d.statisticsSignature(raw.sheets),d.statisticsSignature(sheets,new Set(['OLD_TEST'])));assert.equal(raw.sheets.members[0].real_name,'현재회원');assert.equal(raw.sheets.events[0].confirmed_count,'2');assert.equal(raw.sheets.attendance.length,1);assert.equal(raw.sheets.profiles.length,1);assert.equal(raw.sheets.exceptions.length,0);
 t.setClock(Date.parse('2026-10-20T05:00:00Z'));const queryStart=t.controls.queries.length;privacy.queueRetentionSweep();await t.drain();assert.equal(t.controls.queries.slice(queryStart).some(sql=>sql.includes('UPDATE central_data_snapshots')),false,'Ordinary reads must not repeat completed deletion');
 // Repeated disposal is harmless. A restored pre-disposal snapshot and a late
 // upload are still filtered even though the disposal job already completed.
 assert.equal((await (await route.POST(request([rule]))).json()).erased,0);
 await store.upsertSnapshotRecord('staff-month-v1:2026-10',{sheets},{},'2026-10-20');
 assert.equal(JSON.stringify(await store.readSnapshotRecord('staff-month-v1:2026-10')).includes('old-alias'),false);
 assert.equal(await privacy.assetDisposed('old-photo-file-123'),true);
 const upload=load('app/api/profile-assets/[id]/route.ts'),photo=load('app/profiles/[id]/route.ts'),params={params:Promise.resolve({id:'old-photo-file-123'})};
 assert.equal((await upload.HEAD(new Request(t.origin+'/api/profile-assets/old-photo-file-123',{headers:{'x-main-sync-token':token}}),params)).status,410);
 assert.equal((await upload.PUT(new Request(t.origin+'/api/profile-assets/old-photo-file-123',{method:'PUT',headers:{'x-main-sync-token':token},body:'bad'}),params)).status,410);
 assert.equal((await photo.GET(new Request(t.origin+'/profiles/old-photo-file-123',{headers:t.headers.staff}),params)).status,410);
 assert.equal((await photo.GET(new Request(t.origin+'/profiles/old-photo-file-123'),params)).status,401);
 assert.equal((await (await route.POST(request([{...rule,status:'active',inactive_since:'',erase_after:''}]))).json()).ok,true);
 await store.upsertSnapshotRecord('staff-central-v1',{sheets},{},'2026-10-20');assert.equal((await store.readSnapshotRecord('staff-central-v1')).body_json.includes('old-alias'),true,'an explicit PC reactivation keeps the member ID and permits fresh sync');
 await t.drain();assert.equal(t.diagnostics.length,0,t.diagnostics.join(';'));
 console.log(JSON.stringify({ok:true,kst_boundary:true,calendar_month_clamp:true,formula_preserved:true,formula_target_refused:true,counts_manual_and_dates_unchanged:true,shared_photo_preserved:true,physical_r2_delete:true,unauthorized_denied:true,repeated_disposal_idempotent:true,late_snapshot_redacted:true,disposed_photo_410:true,pc_reactivation:true}));
}finally{t.close()}

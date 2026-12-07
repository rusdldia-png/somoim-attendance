import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const t=await voteTestRuntime({now:Date.parse('2026-10-20T01:00:00Z')}),load=file=>t.load(resolve(file));
try{
 const store=load('app/api/_snapshot-store.ts'),month='2026-10',eventId='DISPLAY_EVENT';
 const members=['NORMAL','NEW','EXPIRED_NEW','INJURY','TRIP','EXCEPTION','RELEASED','DELETED','OUTSIDE','PRIVATE'].map(id=>({member_id:id,real_name:id,app_id:id.toLowerCase(),status:'active',join_date:id==='NEW'?'2026-10-07':id==='EXPIRED_NEW'?'2026-10-06':'2026-01-01',birthday:'1990-10-20',memo:'not-public'}));
 Object.assign(members[0],{real_name:'회원실명',app_id:' 소모임이름 ',aliases:'["등록별명"]'});
 const exception=(id,reason,extra={})=>({exception_id:id,local_member_id:id,reason_code:reason,reason_text:'private-reason',is_active:'1',start_date:'2026-10-01',end_date:'2026-10-31',...extra});
 const exceptions=[exception('INJURY','injury'),exception('INJURY','injury'),exception('TRIP','business_trip'),exception('EXCEPTION','personal'),exception('RELEASED','injury',{released_on:'2026-10-05'}),exception('DELETED','injury',{is_deleted:'1'}),exception('OUTSIDE','injury',{end_date:'2026-09-30'}),exception('PRIVATE','injury')];
 const body={version:'tags',synced_at:'2026-10-20',checked_at:'2026-10-20',source:'fixture',sheets:{members,events:[{event_id:eventId,event_date:'2026-10-20',canonical_place:'가상 암장'}],attendance:members.map(m=>({event_id:eventId,local_member_id:m.member_id,attendance_status:'attended'})),exceptions,profiles:[]}};
 await store.upsertSnapshotRecord('staff-central-v1',body,{},body.synced_at);
 await store.upsertSnapshotRecord('staff-month-v1:'+month,body,{},body.synced_at);
 await store.upsertSnapshotRecord('public-central-v1',{...body,sheets:{events:body.sheets.events}}, {},body.synced_at);
 const route=load('app/api/member/events/[event_id]/participants/route.ts');
 const roster=async headers=>{const response=await route.GET(new Request(t.origin+'/api/member/events/'+eventId+'/participants',{headers:headers||t.headers.member}),{params:Promise.resolve({event_id:eventId})});assert.equal(response.status,200);return(await response.json()).participants};
 let rows=await roster();
 assert.equal(rows.length,members.length);
 for(const row of rows){assert.deepEqual(Object.keys(row).sort(),['app_id','display_name','profile_thumb']);assert.equal(row.display_name,row.app_id,'show only the Somoim display name');}
 assert.ok(rows.some(row=>row.display_name==='소모임이름'&&row.app_id==='소모임이름'));
 const serialized=JSON.stringify(rows);
 for(const secret of ['status_tags','부상','출장','예외','신규','회원실명','등록별명','join_date','birthday','reason_text','start_date','end_date','private-reason','not-public'])assert.ok(!serialized.includes(secret),'unrequested status or identity detail stays out: '+secret);
 const settings=load('app/api/staff/member-privacy/route.ts');
 const saved=await settings.PUT(new Request(t.origin+'/api/staff/member-privacy',{method:'PUT',headers:{origin:t.origin,'content-type':'application/json',...t.headers.staff},body:JSON.stringify({member_id:'PRIVATE',enabled:true,public_alias:'구름별',password:'test1234',revision:''})}));
 assert.equal(saved.status,200);
 rows=await roster();const privateRow=rows.find(row=>row.display_name==='구름별');
 assert.deepEqual(Object.keys(privateRow).sort(),['app_id','display_name','profile_thumb'],'privacy protection adds no status detail');
 assert.equal(privateRow.app_id,'');
 const denied=await route.GET(new Request(t.origin+'/api/member/events/'+eventId+'/participants'),{params:Promise.resolve({event_id:eventId})});assert.equal(denied.status,401);
 assert.equal((await store.readSnapshotRecord('staff-month-v1:'+month)).body_json,JSON.stringify(body),'source member/attendance data remains unchanged');
 console.log(JSON.stringify({ok:true,somoim_name_only:true,no_real_name_or_registered_alias:true,no_injury_exception_new_status:true,raw_details_not_exposed:true,privacy_lock_preserved:true,anonymous_denied:true,source_unchanged:true}));
}finally{t.close()}

import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';

const t=await voteTestRuntime(),load=file=>t.load(resolve(file));
try{
 const store=load('app/api/_snapshot-store.ts'),month='2026-10',eventId='PROFILE_EVENT';
 const member=(id,name)=>({member_id:id,real_name:name,app_id:id.toLowerCase(),status:'active',join_date:'2026-01-01'});
 const members=[member('OPEN','공개회원'),member('PRIVATE','보호회원'),member('REMOVED','삭제사진회원')];
 const body={version:'stale-month',synced_at:'2026-10-01',checked_at:'2026-10-01',source:'fixture',sheets:{members,events:[{event_id:eventId,event_date:month+'-01',canonical_place:'가상 암장'}],attendance:members.map(m=>({event_id:eventId,local_member_id:m.member_id,attendance_status:'attended'})),exceptions:[],profiles:[]}};
 const profiles=[{member_id:'OPEN',drive_file_id:'current-open-file',active:'1',representative:'1',updated_at:'2026-10-20'},{member_id:'PRIVATE',drive_file_id:'current-private-file',active:'1',representative:'1',updated_at:'2026-10-20'},{member_id:'REMOVED',drive_file_id:'old-removed-file',active:'0',representative:'1',updated_at:'2026-10-20'}];
 await store.upsertSnapshotRecord('staff-central-v1',body,{},body.synced_at);
 await store.upsertSnapshotRecord('staff-month-v1:'+month,body,{},body.synced_at);
 await store.upsertSnapshotRecord('public-central-v1',{...body,sheets:{events:body.sheets.events}}, {},body.synced_at);
 await store.upsertSnapshotRecord('staff-profiles-v1',{...body,version:'current-profiles',sheets:{profiles}}, {},'2026-10-20');
 const search=load('app/api/member/attendance-search/route.ts'),people=load('app/api/member/events/[event_id]/participants/route.ts'),thumb=load('app/api/member/profile-thumb/[id]/route.ts');
 const request=(path,headers=t.headers.member)=>new Request(t.origin+path,{headers});
 const find=async name=>{const response=await search.GET(request('/api/member/attendance-search?q='+encodeURIComponent(name)+'&month='+month));assert.equal(response.status,200);return(await response.json()).results[0]};
 const roster=async()=>{const response=await people.GET(request('/api/member/events/'+eventId+'/participants'),{params:Promise.resolve({event_id:eventId})});assert.equal(response.status,200);return(await response.json()).participants};
 const opened=await find('공개회원');
 assert.ok(opened.profile_thumb,'search must use retained profiles when the monthly snapshot has none');
 assert.equal(opened.attendance_count,1);
 assert.ok(!opened.profile_thumb.includes('current-open-file'),'public URL must not expose the Drive file ID');
 const participants=await roster();
 assert.equal(participants.find(p=>p.app_id==='open').profile_thumb,opened.profile_thumb,'participants and search use the same current profile');
 assert.equal(participants.find(p=>p.app_id==='removed').profile_thumb,'','inactive profiles stay hidden');
 t.env.PROFILE_IMAGES={get:async id=>({body:new Uint8Array([1,2]),httpEtag:id,writeHttpMetadata(headers){headers.set('content-type','image/png')}})};
 const photo=(url,headers=t.headers.member)=>thumb.GET(request(url,headers),{params:Promise.resolve({id:new URL(url,t.origin).pathname.split('/').pop()})});
 assert.equal((await photo(opened.profile_thumb)).status,200,'current signed thumbnail resolves through retained profiles');
 assert.equal((await photo(opened.profile_thumb,{})).status,401,'anonymous thumbnail access is still denied');
 const settings=load('app/api/staff/member-privacy/route.ts');
 const locked=await settings.PUT(new Request(t.origin+'/api/staff/member-privacy',{method:'PUT',headers:{origin:t.origin,'content-type':'application/json',...t.headers.staff},body:JSON.stringify({member_id:'PRIVATE',enabled:true,public_alias:'구름별',password:'test1234',revision:''})}));
 assert.equal(locked.status,200);
 assert.equal((await find('구름별')).profile_thumb,'','protected member search stays locked');
 assert.equal((await roster()).find(p=>p.display_name==='구름별').profile_thumb,'','protected participant stays locked');
 // An authoritative inactive profile must not revive an old monthly photo.
 await store.upsertSnapshotRecord('staff-month-v1:'+month,{...body,sheets:{...body.sheets,profiles:[{...profiles[2],active:'1'}]}}, {},body.synced_at);
 assert.equal((await find('삭제사진회원')).profile_thumb,'');
 const fallback=await voteTestRuntime();
 try{
  const fallbackStore=fallback.load(resolve('app/api/_snapshot-store.ts'));
  await fallbackStore.upsertSnapshotRecord('staff-month-v1:'+month,{...body,sheets:{...body.sheets,profiles:[profiles[0]]}}, {},body.synced_at);
  const projection=fallback.load(resolve('app/api/_viewer-projection.ts'));
  assert.equal((await projection.readLatestProfileSnapshot()).sheets.profiles[0].drive_file_id,profiles[0].drive_file_id,'monthly fallback remains available when no retained profile snapshot exists');
 }finally{fallback.close()}
 console.log(JSON.stringify({ok:true,search_profile_restored:true,participant_profile_restored:true,signed_thumbnail_200:true,anonymous_denied:true,privacy_lock_preserved:true,inactive_profile_hidden:true,monthly_fallback_preserved:true}));
}finally{t.close()}

'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createFullBackup}=require('./backup_service.cjs');
const {preserveEventFromWebRematch}=require('./profile_image_matcher.cjs');
const states=new WeakMap();
const readJson=value=>{try{return JSON.parse(value||'{}')}catch{return{}}};
function pendingRows(db){
  return db.prepare("SELECT r.*,e.event_date,e.participant_capture_status,e.final_capture_batch_id,e.is_deleted FROM review_queue r JOIN events e ON e.event_id=r.event_id WHERE r.status='pending' AND r.issue_type='unknown_participant' ORDER BY r.issue_id").all().filter(row=>{
    if(preserveEventFromWebRematch(row))return false;
    const details=readJson(row.details_json);
    if(!details.capture_batch_id)return true;
    const batch=db.prepare('SELECT status FROM event_capture_batches WHERE batch_id=?').get(details.capture_batch_id);
    return batch&&batch.status!=='finalized';
  });
}
function queryImage(db,root,details){
  let stored=details.profile_crop_path||'';
  if(!stored&&details.image_url&&details.image_url!=='/default_face.svg')stored=db.prepare("SELECT image_path FROM web_profile_images WHERE image_url=? AND download_status='downloaded'").get(details.image_url)?.image_path||'';
  if(!stored)return'';
  const resolved=path.resolve(root,stored),dataRoot=path.resolve(root,'data')+path.sep;
  return resolved.startsWith(dataRoot)&&fs.existsSync(resolved)?resolved:'';
}
async function recheckPendingParticipants(db,root,{force=false,nameMatches,imageSuggestions,memberName}={}){
  const state=states.get(db)||{};states.set(db,state);
  if(state.running){await state.running;return recheckPendingParticipants(db,root,{force,nameMatches,imageSuggestions,memberName})}
  const rows=pendingRows(db);
  if(!rows.length)return{ran:false,checked:0,changed:0,reason:'no_pending'};
  const members=db.prepare("SELECT local_member_id,name,canonical_name,real_name,display_name,activity_status,join_date,merged_into FROM members ORDER BY local_member_id").all();
  const signature=crypto.createHash('sha256').update(JSON.stringify({members,aliases:db.prepare('SELECT local_member_id,alias,alias_normalized FROM member_aliases ORDER BY local_member_id,alias_normalized').all(),profiles:db.prepare('SELECT local_member_id,profile_path,profile_sha256,is_active,is_primary FROM member_profiles ORDER BY profile_id').all(),pending:rows.map(row=>{const d=readJson(row.details_json);return[row.issue_id,row.event_date,d.name,d.captured_name,d.image_url,d.profile_crop_path,d.capture_batch_id]})})).digest('hex');
  if(!force&&state.signature===signature)return{ran:false,checked:0,changed:0,reason:'unchanged'};
  state.running=(async()=>{
    const active=new Map(members.filter(m=>m.activity_status==='active'&&!m.merged_into).map(m=>[m.local_member_id,m])),cache={},updates=[];
    for(const row of rows){
      const details=readJson(row.details_json),eligible=id=>{const m=active.get(id);return m&&(!m.join_date||m.join_date<=row.event_date)},byMember=new Map();
      for(const name of [details.captured_name,details.name].filter(Boolean))for(const m of nameMatches(db,name))if(eligible(m.local_member_id))byMember.set(m.local_member_id,{local_member_id:m.local_member_id,name:memberName(m),score:1,method:'exact_name'});
      const image=queryImage(db,root,details);
      if(image)for(const candidate of await imageSuggestions(db,root,image,cache))if(eligible(candidate.local_member_id)&&!byMember.has(candidate.local_member_id))byMember.set(candidate.local_member_id,{...candidate,name:memberName(active.get(candidate.local_member_id)),method:'profile_image'});
      const candidates=[...byMember.values()].sort((a,b)=>b.score-a.score||a.local_member_id.localeCompare(b.local_member_id)).slice(0,5);
      if(!details.participant_recheck||JSON.stringify(details.image_candidates||[])!==JSON.stringify(candidates))updates.push({row,details:{...details,image_candidates:candidates,best_candidate:candidates[0]?.name||'',participant_recheck:{at:new Date().toISOString(),candidate_count:candidates.length}}});
    }
    let changed=0;
    if(updates.length){
      createFullBackup(db,root,'before_pending_participant_candidates_recheck','automatic');
      db.exec('BEGIN IMMEDIATE');try{
        const allowed=new Set(pendingRows(db).map(row=>row.issue_id));
        const update=db.prepare("UPDATE review_queue SET details_json=? WHERE issue_id=? AND status='pending' AND details_json IS ?");
        for(const {row,details} of updates)if(allowed.has(row.issue_id))changed+=Number(update.run(JSON.stringify(details),row.issue_id,row.details_json).changes);
        if(changed)db.prepare('INSERT INTO review_audit(action_at,action_type,target_id,details_json) VALUES(?,?,?,?)').run(new Date().toISOString(),'recheck_pending_participant_candidates','pending_participants',JSON.stringify({checked:rows.length,changed,forced:force,attendance_changed:false}));
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    }
    state.signature=signature;
    return{ran:true,checked:rows.length,changed};
  })();
  try{return await state.running}finally{state.running=null}
}
module.exports={recheckPendingParticipants,pendingRows};

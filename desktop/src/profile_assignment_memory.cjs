'use strict';
const cache=new WeakMap();
// Only an exact, non-placeholder image explicitly assigned by a user is reusable.
// Never reuse a name, participant order, fuzzy candidate, or changed image URL.
function resolvedUserAssignments(db){
  const version=`${db.prepare('PRAGMA data_version').get().data_version}:${db.prepare('SELECT total_changes() n').get().n}`;
  const previous=cache.get(db);if(previous?.version===version)return previous.assignments;
  const candidates=new Map(),assignments=new Map();
  for(const row of db.prepare("SELECT event_id,details_json,resolution_json FROM review_queue WHERE issue_type='unknown_participant' AND status='resolved'").all()){
    let d,r;try{d=JSON.parse(row.details_json||'{}');r=JSON.parse(row.resolution_json||'{}');}catch{continue;}
    if(r.by!=='user'||!r.member_id||d.capture_batch_id||!/^https:\/\//i.test(d.image_url||''))continue;
    if(!db.prepare('SELECT 1 FROM members WHERE local_member_id=? AND merged_into IS NULL').get(r.member_id))continue;
    for(const key of [`${row.event_id}|url:${d.image_url}`,`image:${d.image_url}`]){
      const ids=candidates.get(key)||new Set();ids.add(r.member_id);candidates.set(key,ids);
    }
  }
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='profile_image_matches'").get()){
    for(const row of db.prepare("SELECT p.event_id,p.image_url,p.local_member_id FROM profile_image_matches p JOIN members m ON m.local_member_id=p.local_member_id WHERE p.decision_status IN ('user_matched','confirmed') AND m.merged_into IS NULL").all()){
      if(!/^https:\/\//i.test(row.image_url||''))continue;
      const local=`${row.event_id}|url:${row.image_url}`,global=`image:${row.image_url}`;
      // The user's explicit review record outranks an older derived match row.
      if(!candidates.has(local))candidates.set(local,new Set([row.local_member_id]));
      const ids=candidates.get(global)||new Set();
      for(const id of candidates.get(local))ids.add(id);
      candidates.set(global,ids);
    }
  }
  for(const [key,ids] of candidates)if(ids.size===1)assignments.set(key,[...ids][0]);
  cache.set(db,{version,assignments});return assignments;
}
function assignedMember(assignments,eventId,url){return assignments.get(`${eventId}|url:${url}`)||assignments.get(`image:${url}`)||'';}
function snapshotMatches(profiles,matches){
  const byUrl=new Map(matches.map(row=>[row.image_url,row]));
  const ids=new Set();let unresolved=0;
  for(const profile of profiles){const row=byUrl.get(profile.image_url);
    if(row?.local_member_id&&['auto_matched','user_matched','confirmed'].includes(row.decision_status)){
      if(ids.has(row.local_member_id))unresolved++;else ids.add(row.local_member_id);
    }else unresolved++;
  }
  return{memberIds:[...ids],unresolved};
}
module.exports={resolvedUserAssignments,assignedMember,snapshotMatches};

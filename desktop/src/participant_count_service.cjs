'use strict';
const {resolvedUserAssignments,assignedMember,snapshotMatches}=require('./profile_assignment_memory.cjs');

const numberOrNull=value=>value===null||value===undefined||String(value).trim()===''?null:Number(value);

function parsedArray(value){
  try{const parsed=JSON.parse(value||'[]');return Array.isArray(parsed)?parsed:[];}catch{return [];}
}

function resolvedSnapshotAssignments(db,eventId,snapshot){
  if(!snapshot)return 0;
  const profiles=parsedArray(snapshot.profile_keys_json),currentTargets=new Set();
  for(const profile of profiles){
    if(profile?.profile_image_id)currentTargets.add(`id:${profile.profile_image_id}`);
    if(profile?.image_url)currentTargets.add(`url:${profile.image_url}`);
  }
  if(!currentTargets.size)return 0;
  const resolved=new Set();
  for(const issue of db.prepare("SELECT target_id,details_json,resolution_json FROM review_queue WHERE event_id=? AND issue_type='unknown_participant' AND status='resolved'").all(eventId)){
    let details={},resolution={};
    try{details=JSON.parse(issue.details_json||'{}');}catch{}
    try{resolution=JSON.parse(issue.resolution_json||'{}');}catch{}
    if(!resolution.member_id||resolution.by!=='user')continue;
    const target=details.profile_image_id||issue.target_id||'',url=details.image_url||'';
    if(target&&currentTargets.has(`id:${target}`))resolved.add(`id:${target}`);
    else if(url&&currentTargets.has(`url:${url}`))resolved.add(`url:${url}`);
  }
  return resolved.size;
}

function eventParticipantCounts(db,eventOrId){
  const event=typeof eventOrId==='string'?db.prepare('SELECT * FROM events WHERE event_id=?').get(eventOrId):eventOrId;
  if(!event)throw new Error('모임을 찾지 못했습니다.');
  const confirmed=Number(db.prepare(`SELECT COUNT(DISTINCT a.local_member_id) n
    FROM effective_attendance_records a
    JOIN members m ON m.local_member_id=a.local_member_id
    WHERE a.event_id=? AND a.attendance_status='attended' AND m.merged_into IS NULL`).get(event.event_id).n||0);
  const applicant=numberOrNull(event.applicant_count),visible=numberOrNull(event.visible_profile_count);
  const finalized=String(event.participant_capture_status||'')==='finalized';
  const pendingLinked=Number(db.prepare("SELECT COUNT(DISTINCT target_id) n FROM review_queue WHERE event_id=? AND issue_type='unknown_participant' AND status='pending'").get(event.event_id).n||0);
  const webUnexposed=applicant===null||visible===null?0:Math.max(0,applicant-visible);
  const hasSnapshots=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='web_event_snapshots'").get());
  const latestSnapshot=hasSnapshots?db.prepare(`SELECT * FROM web_event_snapshots
    WHERE event_id=? AND is_valid=1 ORDER BY captured_at DESC,rowid DESC LIMIT 1`).get(event.event_id):null;
  // Confirmed attendance may contain older/manual O rows.  It must not hide
  // people that the latest web snapshot still could not identify. A user
  // assignment for a profile in that same snapshot is authoritative, though;
  // the snapshot aggregate can remain stale until the next matcher run.
  const resolvedAssignments=resolvedSnapshotAssignments(db,event.event_id,latestSnapshot);
  let snapshotUnresolved=latestSnapshot?Math.max(0,Number(latestSnapshot.unmatched_count||0)-resolvedAssignments)+webUnexposed:0;
  const currentProfiles=parsedArray(latestSnapshot?.profile_keys_json);
  let identifiedIds=new Set(parsedArray(latestSnapshot?.matched_member_ids_json));
  if(currentProfiles.length&&db.prepare("SELECT 1 FROM sqlite_master WHERE name='profile_image_matches'").get()){
    const assignments=resolvedUserAssignments(db),matches=db.prepare(`SELECT p.image_url,p.local_member_id,p.decision_status
      FROM profile_image_matches p JOIN members m ON m.local_member_id=p.local_member_id
      WHERE p.event_id=? AND m.merged_into IS NULL`).all(event.event_id);
    for(const profile of currentProfiles){const memberId=assignedMember(assignments,event.event_id,profile.image_url);
      if(memberId){const index=matches.findIndex(row=>row.image_url===profile.image_url);
        const row={image_url:profile.image_url,local_member_id:memberId,decision_status:'user_matched'};
        if(index<0)matches.push(row);else matches[index]=row;
      }
    }
    // Do not subtract resolved people from an unrelated newly unresolved image.
    const currentMatches=snapshotMatches(currentProfiles,matches);
    snapshotUnresolved=currentMatches.unresolved+webUnexposed;
    identifiedIds=new Set(currentMatches.memberIds);
  }
  // A known profile explicitly marked X/cancelled is accounted for. It is not
  // an unidentified person, and must never be changed back to attendance O.
  const nonAttending=identifiedIds.size?db.prepare(`SELECT m.*,a.attendance_status FROM effective_attendance_records a JOIN members m ON m.local_member_id=a.local_member_id WHERE a.event_id=? AND a.manual_override=1 AND a.attendance_status IN ('absent','excluded') AND m.merged_into IS NULL`).all(event.event_id).filter(row=>identifiedIds.has(row.local_member_id)):[];
  const knownNonAttending=[...new Map(nonAttending.map(row=>[row.local_member_id,{member_id:row.local_member_id,name:row.display_name||row.canonical_name||row.real_name||row.name||row.local_member_id,status:row.attendance_status}])).values()];
  const accounted=confirmed+knownNonAttending.length;
  const countGap=applicant===null?0:Math.max(0,applicant-accounted);
  const unidentified=finalized?0:Math.max(pendingLinked,countGap,snapshotUnresolved);
  // A manual O may be a correction of an existing profile, not a new applicant.
  // Never increase the collected applicant count to hide a mismatch.
  const over=!finalized&&applicant!==null&&confirmed>applicant;
  return {
    event_id:event.event_id,
    applicant,
    registered:accounted+unidentified,
    confirmed,
    known_non_attending:knownNonAttending,
    unidentified,
    visible,
    web_unexposed:webUnexposed,
    snapshot_unresolved:snapshotUnresolved,
    resolved_snapshot_assignments:resolvedAssignments,
    profile_unresolved:Math.max(0,unidentified-webUnexposed),
    over,
    complete:finalized||(applicant!==null&&accounted===applicant&&unidentified===0),
    finalized,
    exposure_limited:applicant!==null&&visible!==null&&applicant>15&&visible<=15&&applicant>visible,
    collection_status:event.collection_status||null,
    last_collected_at:event.web_last_collected_at||null
  };
}

function sumConfirmedParticipants(db,events){return events.reduce((sum,event)=>sum+eventParticipantCounts(db,event).confirmed,0);}

module.exports={eventParticipantCounts,sumConfirmedParticipants,numberOrNull};

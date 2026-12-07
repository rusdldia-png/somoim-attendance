'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');

const arg=name=>{const index=process.argv.indexOf(name);return index>=0?process.argv[index+1]:null;};
const now=()=>new Date().toISOString();
const todayKst=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});

function eligibleMembers(db,event){
  const month=event.event_date.slice(0,7),hasSnapshot=Number(db.prepare('SELECT COUNT(*) n FROM member_monthly_status WHERE year_month=?').get(month).n)>0;
  return db.prepare(`SELECT m.local_member_id,COALESCE(m.canonical_name,m.real_name,m.display_name,m.name) member_name
    FROM members m WHERE m.merged_into IS NULL AND (m.join_date IS NULL OR m.join_date<=?)
      AND (${hasSnapshot?'EXISTS(SELECT 1 FROM member_monthly_status s WHERE s.year_month=? AND s.local_member_id=m.local_member_id AND s.membership_status=\'active\')':"m.activity_status='active'"})
    ORDER BY m.local_member_id`).all(...(hasSnapshot?[event.event_date,month]:[event.event_date]));
}

function loadWebCollections(db,projectRoot){
  const map=new Map(),hasSnapshots=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='web_event_snapshots'").get());
  if(hasSnapshots){for(const row of db.prepare(`SELECT * FROM web_event_snapshots WHERE rowid IN (SELECT rowid FROM web_event_snapshots s2 WHERE s2.event_id=web_event_snapshots.event_id AND is_valid=1 ORDER BY captured_at DESC,rowid DESC LIMIT 1)`).all()){let matched=[];try{matched=JSON.parse(row.matched_member_ids_json||'[]');}catch{}map.set(row.web_event_id,{...row,status:row.collection_status,last_collected_at:row.captured_at,matched_member_ids:[...new Set(matched.filter(Boolean))]});}}
  const file=path.join(projectRoot,'data','attendance_stage2.sqlite');
  if(!fs.existsSync(file))return map;
  const source=new DatabaseSync(file,{readOnly:true});
  try{for(const row of source.prepare('SELECT event_id,applicant_count,visible_profile_count,status,last_collected_at FROM events').all())if(!map.has(row.event_id))map.set(row.event_id,{...row,matched_member_ids:[]});}finally{source.close();}
  return map;
}

function captureEvidence(db,event){
  if(event.participant_capture_status!=='finalized'||!event.final_capture_batch_id)return null;
  const batch=db.prepare('SELECT * FROM event_capture_batches WHERE batch_id=?').get(event.final_capture_batch_id);if(!batch||batch.status!=='finalized')return null;
  const rows=db.prepare('SELECT local_member_id,status FROM event_capture_participants WHERE batch_id=?').all(batch.batch_id),matched=[...new Set(rows.filter(row=>row.status==='matched'&&row.local_member_id).map(row=>row.local_member_id))],pending=rows.filter(row=>row.status==='pending').length,expected=batch.expected_count==null?null:Number(batch.expected_count),verified=Number(batch.full_roster_confirmed||0)===1&&Number(batch.count_verified||0)===1;
  if(Number.isInteger(expected)&&expected>=0&&verified&&pending===0&&matched.length===expected)return{kind:expected===0?'final_capture_empty':'final_capture',classification:expected===0?'B':'A',complete:true,roster:new Set(matched),applicant:null,visible:rows.length,matched:matched.length};
  return{kind:'capture_unresolved',classification:'C',complete:false,roster:new Set(matched),reason:'capture_participants_unresolved',applicant:null,visible:rows.length,matched:matched.length};
}

function eventEvidence(db,event,webCollections){
  const capture=captureEvidence(db,event);if(capture)return capture;
  if(event.source!=='somoim_web')return{kind:'no_complete_roster',classification:'D',complete:false,roster:new Set(),reason:'no_reliable_complete_roster'};
  const sourceId=event.web_event_id||String(event.event_id||'').replace(/^WEB_/,''),collection=webCollections.get(sourceId),fallbackMatches=db.prepare("SELECT DISTINCT local_member_id FROM profile_image_matches WHERE event_id=? AND local_member_id IS NOT NULL AND decision_status IN ('auto_matched','user_matched','confirmed')").all(event.event_id).map(row=>row.local_member_id),roster=new Set(collection?.matched_member_ids?.length?collection.matched_member_ids:fallbackMatches);
  if(!collection||collection.applicant_count==null)return{kind:'web_unknown',classification:'D',complete:false,roster,reason:'web_applicant_count_unknown'};
  const applicant=Number(collection.applicant_count),visible=Number(collection.visible_profile_count||0),pending=Math.max(Number(collection.unmatched_count||0),Number(db.prepare("SELECT COUNT(*) n FROM review_queue WHERE event_id=? AND issue_type='unknown_participant' AND status='pending'").get(event.event_id).n));
  if(!['complete','web_exposure_limit','needs_full_participant_check'].includes(String(collection.status||''))||Number(collection.is_valid??1)!==1)return{kind:'web_collection_failed',classification:'D',complete:false,roster,reason:'web_collection_failed',applicant,visible,matched:roster.size,pending};
  if(applicant===0&&visible===0&&roster.size===0&&pending===0)return{kind:'web_zero_not_final',classification:'C',complete:false,roster,reason:'web_roster_is_not_final_evidence',applicant,visible,matched:0,pending};
  if(applicant>15&&visible<applicant)return{kind:'web_exposure_limit',classification:'C',complete:false,roster,reason:'web_exposure_limit',applicant,visible,matched:roster.size,pending};
  if(visible!==applicant)return{kind:'web_incomplete',classification:'C',complete:false,roster,reason:'web_profile_count_incomplete',applicant,visible,matched:roster.size,pending};
  if(pending>0||roster.size!==applicant)return{kind:'web_unresolved',classification:'C',complete:false,roster,reason:'web_profile_member_unresolved',applicant,visible,matched:roster.size,pending};
  return{kind:'web_visible_roster_only',classification:'C',complete:false,roster,reason:'web_roster_is_not_final_evidence',applicant,visible,matched:roster.size,pending};
}

function analyzePastAttendance(db,projectRoot,{today=todayKst()}={}){
  const webCollections=loadWebCollections(db,projectRoot),events=db.prepare('SELECT * FROM events WHERE event_date<? ORDER BY event_date,event_time,event_id').all(today),changes=[],reasons={},eventReports=[];
  const classificationCounts={A:0,B:0,C:0,D:0};let questionBefore=0,toAttended=0,toAbsent=0,manualProtected=0;
  for(const event of events){
    const evidence=eventEvidence(db,event,webCollections),effective=new Map(db.prepare('SELECT * FROM effective_attendance_records WHERE event_id=?').all(event.event_id).map(row=>[row.local_member_id,row])),eligible=eligibleMembers(db,event);classificationCounts[evidence.classification||'D']++;let eventQuestions=0,eventO=0,eventX=0,eventRemain=0;
    for(const member of eligible){const current=effective.get(member.local_member_id),isQuestion=!current||current.attendance_status==='no_record';if(!isQuestion)continue;questionBefore++;eventQuestions++;
      if(Number(current?.manual_override||0)){manualProtected++;eventRemain++;reasons.manual_override_protected=(reasons.manual_override_protected||0)+1;continue;}
      if(evidence.roster.has(member.local_member_id)){changes.push({event_id:event.event_id,event_date:event.event_date,local_member_id:member.local_member_id,member_name:member.member_name,previous_status:current?.attendance_status||null,new_status:'attended',reason:evidence.kind.startsWith('final_capture')?'final_capture_confirmed_participant':'web_matched_participant',evidence:evidence.kind});toAttended++;eventO++;continue;}
      if(evidence.complete){changes.push({event_id:event.event_id,event_date:event.event_date,local_member_id:member.local_member_id,member_name:member.member_name,previous_status:current?.attendance_status||null,new_status:'absent',reason:evidence.kind==='web_complete_empty'?'confirmed_zero_participant_event':evidence.kind.startsWith('final_capture')?'not_in_final_capture_roster':'not_in_complete_web_roster',evidence:evidence.kind});toAbsent++;eventX++;continue;}
      eventRemain++;const reason=evidence.reason||'insufficient_evidence';reasons[reason]=(reasons[reason]||0)+1;
    }
    if(eventQuestions)eventReports.push({event_id:event.event_id,event_date:event.event_date,title:event.title||event.canonical_place||event.raw_place||'',source:event.source,classification:evidence.classification||'D',evidence:evidence.kind,reason:evidence.reason||null,applicant:evidence.applicant??null,visible:evidence.visible??null,matched:evidence.matched??evidence.roster.size,question_before:eventQuestions,to_attended:eventO,to_absent:eventX,remain_question:eventRemain});
  }
  return{generated_at:now(),today,past_events:events.length,classification_counts:classificationCounts,question_before:questionBefore,to_attended:toAttended,to_absent:toAbsent,remain_question:questionBefore-toAttended-toAbsent,manual_protected:manualProtected,remain_reasons:reasons,changes,event_reports:eventReports};
}

function writeReport(projectRoot,report,phase){
  const dir=path.join(projectRoot,'output','logs');fs.mkdirSync(dir,{recursive:true});const stamp=report.generated_at.replace(/[:.]/g,'-'),file=path.join(dir,`past_attendance_resolution_${stamp}_${phase}.json`);fs.writeFileSync(file,JSON.stringify(report,null,2),'utf8');return file;
}

function applyPastAttendance(db,projectRoot,options={}){
  const report=analyzePastAttendance(db,projectRoot,options),plannedLog=writeReport(projectRoot,report,'planned'),queueEvents=report.event_reports.filter(row=>row.classification==='D'&&row.remain_question>0);
  if(!report.changes.length&&!queueEvents.length)return{...report,applied:0,review_queue_added:0,backup_path:null,planned_log:plannedLog,applied_log:null};
  const features=require('./stage3_features.cjs'),backupPath=features.createFullBackup(db,projectRoot,'before_past_attendance_resolution_apply',report.changes.length>=10?'major':'automatic'),stamp=now(),upsert=db.prepare(`INSERT INTO attendance_records(event_id,local_member_id,attendance_status,source,raw_value,imported_at,manual_override,previous_status,modified_at,post_final_manual_override,final_capture_batch_id) VALUES(?,?,?,?,?,?,?,?,?,0,NULL) ON CONFLICT(event_id,local_member_id,source) DO UPDATE SET attendance_status=excluded.attendance_status,raw_value=excluded.raw_value,previous_status=excluded.previous_status,modified_at=excluded.modified_at WHERE attendance_records.manual_override=0`),history=db.prepare(`INSERT INTO attendance_change_history(change_id,event_id,local_member_id,source,previous_status,new_status,changed_at,changed_by,previous_manual_override,previous_post_final_manual_override,change_origin,change_reason,capture_batch_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL)`);
  const pendingBefore=Number(db.prepare("SELECT COUNT(*) n FROM review_queue WHERE status='pending'").get().n);
  db.exec('BEGIN IMMEDIATE');try{for(const change of report.changes){upsert.run(change.event_id,change.local_member_id,change.new_status,'past_roster_resolution',change.new_status==='attended'?'O':'X',stamp,0,change.previous_status,stamp);history.run(crypto.randomUUID(),change.event_id,change.local_member_id,'past_roster_resolution',change.previous_status,change.new_status,stamp,'system',0,0,'past_roster_resolution',change.reason);}for(const event of queueEvents)features.addIssue(db,'attendance_conflict',`past-roster:${event.event_id}`,event.event_id,{event_id:event.event_id,event_date:event.event_date,title:event.title,reason:event.reason||'no_reliable_complete_roster',classification:'D',question_count:event.remain_question,message:'과거 모임의 전체 참가자 근거가 없어 O/X 자동 확정을 보류했습니다.'});db.prepare('INSERT INTO review_audit(action_at,action_type,target_id,details_json) VALUES(?,?,?,?)').run(stamp,'resolve_past_attendance','past_events',JSON.stringify({question_before:report.question_before,to_attended:report.to_attended,to_absent:report.to_absent,remain_question:report.remain_question,manual_protected:report.manual_protected,queue_events:queueEvents.length,backup_path:backupPath,planned_log:plannedLog}));db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
  for(const month of [...new Set(report.changes.map(change=>change.event_date.slice(0,7)))])features.finalizeMonth(db,month);
  const after=analyzePastAttendance(db,projectRoot,options),pendingAfter=Number(db.prepare("SELECT COUNT(*) n FROM review_queue WHERE status='pending'").get().n),appliedReport={...report,applied:report.changes.length,review_queue_added:Math.max(0,pendingAfter-pendingBefore),backup_path:backupPath,planned_log:plannedLog,after_question:after.question_before,after_remain_reasons:after.remain_reasons},appliedLog=writeReport(projectRoot,appliedReport,'applied');return{...appliedReport,applied_log:appliedLog};
}

if(require.main===module){
  const projectRoot=path.resolve(arg('--project-root')||path.join(__dirname,'..')),dbPath=path.join(projectRoot,'data','attendance_stage3.sqlite'),apply=process.argv.includes('--apply'),db=new DatabaseSync(dbPath,apply?{}:{readOnly:true});
  try{const report=apply?applyPastAttendance(db,projectRoot):analyzePastAttendance(db,projectRoot),log=apply?report.applied_log:writeReport(projectRoot,report,'dry_run');process.stdout.write(`${JSON.stringify({...report,changes:undefined,event_reports:undefined,log},null,2)}\n`);}finally{db.close();}
}

module.exports={eligibleMembers,loadWebCollections,eventEvidence,analyzePastAttendance,applyPastAttendance};

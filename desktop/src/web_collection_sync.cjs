'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const {createFullBackup}=require('./backup_service.cjs');
const lifecycle=require('./web_event_lifecycle.cjs');
const webNewMembers=require('./web_new_members.cjs');

const arg = name => { const i=process.argv.indexOf(name); return i>=0?process.argv[i+1]:null; };
const projectRoot = path.resolve(arg('--project-root') || path.join(__dirname,'..'));
const stage2Path = path.join(projectRoot,'data','attendance_stage2.sqlite');
const stage3Path = path.join(projectRoot,'data','attendance_stage3.sqlite');
const now = () => new Date().toISOString();
const norm = value => String(value||'').trim().toLocaleLowerCase('ko-KR').replace(/[\s._\-·()]/g,'');
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const dayGap = (left,right) => Math.abs((Date.parse(`${left}T00:00:00Z`)-Date.parse(`${right}T00:00:00Z`))/86400000);
function rescheduleCandidates(oldEvent,currentEvents,collectionDate,collectionTimes){
  if(oldEvent.event_date<collectionDate||Number(oldEvent.is_deleted||0)||Number(oldEvent.manual_override||0)||oldEvent.participant_capture_status==='finalized'||oldEvent.final_capture_batch_id)return [];
  const lastSeen=Date.parse(oldEvent.web_last_collected_at||'');
  if(!Number.isFinite(lastSeen)||!norm(oldEvent.title)||!norm(oldEvent.raw_place))return [];
  return currentEvents.filter(event=>{
    const firstSeen=Date.parse(event.first_seen_at||'');
    return Number.isFinite(firstSeen)&&firstSeen>lastSeen&&!collectionTimes.some(time=>time>lastSeen&&time<firstSeen)
      &&event.event_date!==oldEvent.event_date&&dayGap(event.event_date,oldEvent.event_date)<=7
      &&String(event.event_time||'').slice(0,5)===String(oldEvent.event_time||'').slice(0,5)
      &&norm(event.title)===norm(oldEvent.title)&&norm(event.place)===norm(oldEvent.raw_place);
  });
}
function ensureColumn(db,table,column,type){if(!db.prepare(`PRAGMA table_info(${table})`).all().some(row=>row.name===column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);}

function syncWebCollection(root=projectRoot) {
  const sourcePath=path.join(root,'data','attendance_stage2.sqlite'),targetPath=path.join(root,'data','attendance_stage3.sqlite');
  if(!fs.existsSync(sourcePath))throw new Error(`웹 수집 DB를 찾지 못했습니다: ${sourcePath}`);
  if(!fs.existsSync(targetPath))throw new Error(`회원 DB를 찾지 못했습니다: ${targetPath}`);
  const source=new DatabaseSync(sourcePath,{readOnly:true}),target=new DatabaseSync(targetPath);
  try{
    source.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');
    target.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    let backedUp=false;
    const backup=(kind='automatic')=>{if(!backedUp){backedUp=Boolean(createFullBackup(target,root,'before_web_event_lifecycle',kind));}};
    if(!target.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='web_event_absences'").get())backup('major');
    lifecycle.ensureLifecycleSchema(target);
    if(!target.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='web_new_member_candidates'").get())backup('major');
    webNewMembers.ensureSchema(target);
    target.exec(`CREATE TABLE IF NOT EXISTS app_settings(setting_key TEXT PRIMARY KEY,setting_value TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS background_collection_state(singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),running INTEGER NOT NULL DEFAULT 0,last_started_at TEXT,last_completed_at TEXT,last_failed_at TEXT,last_error TEXT,last_result_json TEXT,change_version INTEGER NOT NULL DEFAULT 0,last_change_at TEXT);
      CREATE TABLE IF NOT EXISTS web_event_snapshots(
        snapshot_id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        web_event_id TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        applicant_count INTEGER,
        visible_profile_count INTEGER NOT NULL,
        collection_status TEXT NOT NULL,
        matched_member_ids_json TEXT NOT NULL DEFAULT '[]',
        unmatched_count INTEGER NOT NULL DEFAULT 0,
        profile_keys_json TEXT NOT NULL DEFAULT '[]',
        is_valid INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE(web_event_id,captured_at)
      );
      CREATE INDEX IF NOT EXISTS idx_web_event_snapshots_event_time ON web_event_snapshots(event_id,captured_at DESC);`);
    ensureColumn(target,'events','applicant_count','INTEGER');
    ensureColumn(target,'events','visible_profile_count','INTEGER');
    ensureColumn(target,'events','collection_status','TEXT');
    ensureColumn(target,'events','web_last_collected_at','TEXT');
    ensureColumn(target,'events','web_first_seen_at','TEXT');
    ensureColumn(target,'events','web_presence_status',"TEXT NOT NULL DEFAULT 'known'");
    target.prepare(`INSERT INTO background_collection_state(singleton_id,running,change_version) VALUES(1,0,0) ON CONFLICT(singleton_id) DO NOTHING`).run();
    const hasCurrent=Boolean(source.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name='is_current'").get());
    const events=source.prepare(`SELECT * FROM events${hasCurrent?' WHERE is_current=1':''} ORDER BY event_id`).all();
    lifecycle.assertUniqueSchedules(events);
    const profiles=source.prepare(`SELECT event_id,source_type,image_url,profile_image_id,image_family_key,participant_order,is_current,last_seen_at FROM event_profiles WHERE is_current=1 ORDER BY event_id,participant_order,image_url`).all();
    const currentProfilesByEvent=new Map();
    for(const profile of profiles){if(!currentProfilesByEvent.has(profile.event_id))currentProfilesByEvent.set(profile.event_id,[]);currentProfilesByEvent.get(profile.event_id).push(profile);}
    const collections=source.prepare('SELECT * FROM collections ORDER BY collected_at DESC LIMIT 1').get()||null;
    const newMemberManifest=webNewMembers.readCollection(root,collections);
    const newMemberChanges=webNewMembers.needsBackup(target,newMemberManifest);if(newMemberChanges)backup();
    const snapshotHash=hash({events:events.map(e=>({event_id:e.event_id,event_date:e.event_date,event_time:e.event_time,title:e.title,place:e.place,applicant_count:e.applicant_count,visible_profile_count:e.visible_profile_count,status:e.status})),profiles:profiles.map(profile=>({event_id:profile.event_id,source_type:profile.source_type,image_url:profile.image_url,profile_image_id:profile.profile_image_id,image_family_key:profile.image_family_key,participant_order:profile.participant_order,is_current:profile.is_current}))});
    const previousHash=target.prepare("SELECT setting_value FROM app_settings WHERE setting_key='web_collection_snapshot_hash'").get()?.setting_value||'';
    let inserted=0,updated=0,snapshotsInserted=0,preservedMissing=0,linkCandidates=0,rescheduled=0,restored=0,metadataUpdated=0,lifecycleReviews=0,cancelled=0;
    const stamp=now();
    const boundary=lifecycle.coverageBoundary(collections,events),collectionTime=Date.parse(collections?.collected_at||stamp);
    const currentIds=new Set(events.map(e=>`WEB_${e.event_id}`));
    const metadataDiff=(existing,e)=>String(existing.event_date||'')!==String(e.event_date||'')||String(existing.event_time||'')!==String(e.event_time||'')||String(existing.title||'')!==String(e.title||'')||String(existing.raw_place||'')!==String(e.place||'');
    for(const existing of target.prepare("SELECT * FROM events WHERE source='somoim_web'").all()){
      const e=events.find(e=>`WEB_${e.event_id}`===existing.event_id),start=lifecycle.startTime(existing);
      if(e&&(metadataDiff(existing,e)||existing.web_presence_status==='cancelled_before_start')||boundary&&!currentIds.has(existing.event_id)&&!Number(existing.is_deleted||0)&&start>boundary.collected&&start<boundary.last)backup();
    }
    target.exec('BEGIN IMMEDIATE');
    try{
      const newMembersAdded=webNewMembers.importItems(target,root,newMemberManifest);
      const visibleIds=new Set(events.map(e=>`WEB_${e.event_id}`));
      const knownWebRows=target.prepare("SELECT event_id,web_presence_status FROM events WHERE source='somoim_web'").all(),missingRows=knownWebRows.filter(row=>!visibleIds.has(row.event_id));
      preservedMissing=missingRows.length;
      const markKnownMissing=target.prepare("UPDATE events SET web_presence_status='known_not_visible' WHERE event_id=? AND COALESCE(web_presence_status,'') NOT IN ('known_not_visible','rescheduled','cancelled_before_start')");
      for(const row of missingRows)markKnownMissing.run(row.event_id);
      for(const e of events){
        const eventId=`WEB_${e.event_id}`,existing=target.prepare('SELECT * FROM events WHERE event_id=?').get(eventId);
        if(!existing){
          target.prepare(`INSERT INTO events(event_id,event_date,event_time,title,raw_place,canonical_place,source,source_key,web_event_id,match_status,applicant_count,visible_profile_count,collection_status,web_last_collected_at,web_first_seen_at,web_presence_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(eventId,e.event_date,e.event_time,e.title,e.place,null,'somoim_web',`somoim_web:${e.event_id}`,e.event_id,'separate',e.applicant_count??null,e.visible_profile_count??null,e.status||null,e.last_collected_at||stamp,e.first_seen_at||e.last_collected_at||stamp,'visible',e.first_seen_at||e.last_collected_at||stamp);
          inserted++;
        }else{
          if(existing.web_presence_status==='cancelled_before_start'&&Number(existing.is_deleted||0)===1&&!lifecycle.protectedEvent(target,existing)&&e.status!=='collection_error'){
            target.prepare('UPDATE events SET is_deleted=0,modified_at=? WHERE event_id=?').run(stamp,eventId);
            lifecycle.recordChange(target,existing,'web_cancelled_event_reappeared',{web_event_id:e.event_id},stamp);
            restored++;
          }
          if(existing.web_presence_status==='rescheduled'&&Number(existing.is_deleted||0)===1&&!Number(existing.manual_override||0)){
            target.prepare('UPDATE events SET is_deleted=0,modified_at=? WHERE event_id=?').run(stamp,eventId);
            target.prepare('INSERT INTO review_audit(action_at,action_type,target_id,details_json) VALUES(?,?,?,?)').run(stamp,'web_reschedule_reappeared',eventId,JSON.stringify({web_event_id:e.event_id}));
            restored++;
          }
          const snapshotChanged=Number(existing.applicant_count??-1)!==Number(e.applicant_count??-1)||Number(existing.visible_profile_count??-1)!==Number(e.visible_profile_count??-1)||String(existing.collection_status||'')!==String(e.status||'')||String(existing.web_last_collected_at||'')!==String(e.last_collected_at||'');
          const different=metadataDiff(existing,e),protectedMetadata=lifecycle.protectedEvent(target,existing)||Number(existing.is_deleted||0)===1||lifecycle.startTime(existing)<=collectionTime;
          const eventChanged=!protectedMetadata&&e.status!=='collection_error'&&(different||existing.match_status==='not_in_latest_web_snapshot');
          if(eventChanged){
            const placeChanged=String(existing.raw_place||'')!==String(e.place||'');
            target.prepare(`UPDATE events SET event_date=?,event_time=?,title=?,raw_place=?,canonical_place=CASE WHEN ? THEN NULL ELSE canonical_place END,match_status='separate',modified_at=? WHERE event_id=?`).run(e.event_date,e.event_time,e.title,e.place,placeChanged?1:0,stamp,eventId);
            lifecycle.recordChange(target,existing,'web_event_metadata_updated',{web_event_id:e.event_id},stamp);
            metadataUpdated++;
          }else if(different&&protectedMetadata&&!Number(existing.is_deleted||0)&&e.status!=='collection_error'){
            lifecycleReviews+=lifecycle.queueLifecycleReview(target,existing,'web_event_change',{message:'웹의 모임 정보가 바뀌었지만 수동 수정·캡처 또는 시작 시간이 지난 기록이 있어 자동 수정을 보류했습니다. 기존 출석을 보존한 채 상세 화면에서 변경 내용을 확인해 주세요.',web_title:e.title,web_place:e.place,web_date:e.event_date,web_time:e.event_time},stamp);
          }
          if(!different)target.prepare("UPDATE review_queue SET status='resolved',resolution_json=?,resolved_at=? WHERE event_id=? AND issue_type='web_event_change' AND status='pending'").run(JSON.stringify({action:'web_event_details_agree'}),stamp,eventId);
          target.prepare('DELETE FROM web_event_absences WHERE event_id=?').run(eventId);
          target.prepare("UPDATE review_queue SET status='resolved',resolution_json=?,resolved_at=? WHERE event_id=? AND issue_type='web_event_missing' AND status='pending'").run(JSON.stringify({action:'web_event_reappeared'}),stamp,eventId);
          if(snapshotChanged||eventChanged||existing.web_presence_status!=='visible'){target.prepare(`UPDATE events SET applicant_count=?,visible_profile_count=?,collection_status=?,web_last_collected_at=?,web_first_seen_at=COALESCE(web_first_seen_at,created_at,?),web_presence_status='visible',modified_at=? WHERE event_id=?`).run(e.applicant_count??null,e.visible_profile_count??null,e.status||null,e.last_collected_at||stamp,e.first_seen_at||e.last_collected_at||stamp,e.last_collected_at||stamp,eventId);updated++;}
        }
        const eventProfiles=currentProfilesByEvent.get(e.event_id)||[],profileKeys=eventProfiles.map(p=>({image_url:p.image_url,profile_image_id:p.profile_image_id||null,image_family_key:p.image_family_key||null,participant_order:p.participant_order})),capturedAt=e.last_collected_at||collections?.collected_at||stamp,snapshotId=`WS_${crypto.createHash('sha1').update(`${e.event_id}|${capturedAt}`).digest('hex').slice(0,24)}`;
        snapshotsInserted+=Number(target.prepare(`INSERT INTO web_event_snapshots(snapshot_id,event_id,web_event_id,captured_at,applicant_count,visible_profile_count,collection_status,matched_member_ids_json,unmatched_count,profile_keys_json,is_valid,created_at) VALUES(?,?,?,?,?,?,?,'[]',?,?,?,?) ON CONFLICT(web_event_id,captured_at) DO NOTHING`).run(snapshotId,eventId,e.event_id,capturedAt,e.applicant_count??null,e.visible_profile_count??0,e.status||'collection_error',e.visible_profile_count??0,JSON.stringify(profileKeys),e.status==='collection_error'?0:1,stamp).changes||0);
      }

      const cancellation=lifecycle.cancelMissingEvents(source,target,collections,events,stamp);
      cancelled=cancellation.cancelled;lifecycleReviews+=cancellation.reviewed;

      // 이전 버전에서 이미 발견했지만 현재 4개 목록에서는 밀려난 모임도 마지막 정상 상태를 snapshot으로 보존한다.
      for(const e of source.prepare('SELECT * FROM events ORDER BY event_id').all()){
        const eventId=`WEB_${e.event_id}`,capturedAt=e.last_collected_at||e.first_seen_at||stamp;
        const known=target.prepare('SELECT * FROM events WHERE event_id=?').get(eventId),currentlyVisible=visibleIds.has(eventId);
        if(!known){target.prepare(`INSERT INTO events(event_id,event_date,event_time,title,raw_place,canonical_place,source,source_key,web_event_id,match_status,applicant_count,visible_profile_count,collection_status,web_last_collected_at,web_first_seen_at,web_presence_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(eventId,e.event_date,e.event_time,e.title,e.place,null,'somoim_web',`somoim_web:${e.event_id}`,e.event_id,'separate',e.applicant_count??null,e.visible_profile_count??null,e.status||null,capturedAt,e.first_seen_at||capturedAt,currentlyVisible?'visible':'known_not_visible',e.first_seen_at||capturedAt);inserted++;}
        else if(!currentlyVisible&&(known.applicant_count==null||known.visible_profile_count==null||known.collection_status==='not_in_latest_web_snapshot')){target.prepare(`UPDATE events SET applicant_count=?,visible_profile_count=?,collection_status=?,web_last_collected_at=?,web_first_seen_at=COALESCE(web_first_seen_at,created_at,?),web_presence_status='known_not_visible',match_status=CASE WHEN match_status='not_in_latest_web_snapshot' THEN 'separate' ELSE match_status END,modified_at=? WHERE event_id=?`).run(e.applicant_count??null,e.visible_profile_count??null,e.status||null,capturedAt,e.first_seen_at||capturedAt,stamp,eventId);updated++;}
        const historicalProfiles=source.prepare('SELECT image_url,profile_image_id,image_family_key,participant_order FROM event_profiles WHERE event_id=? AND last_seen_at=? ORDER BY participant_order,image_url').all(e.event_id,capturedAt),profileKeys=historicalProfiles.map(p=>({...p})),profileUrls=new Set(historicalProfiles.map(row=>row.image_url)),hasMatches=Boolean(target.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='profile_image_matches'").get()),memberIds=hasMatches?[...new Set(target.prepare('SELECT image_url,local_member_id FROM profile_image_matches WHERE event_id=? AND local_member_id IS NOT NULL').all(eventId).filter(row=>profileUrls.has(row.image_url)).map(row=>row.local_member_id))]:[];
        const snapshotId=`WS_${crypto.createHash('sha1').update(`${e.event_id}|${capturedAt}`).digest('hex').slice(0,24)}`,visible=Number(e.visible_profile_count??historicalProfiles.length),unmatched=Math.max(0,visible-memberIds.length),valid=e.status==='collection_error'?0:1;
        snapshotsInserted+=Number(target.prepare(`INSERT INTO web_event_snapshots(snapshot_id,event_id,web_event_id,captured_at,applicant_count,visible_profile_count,collection_status,matched_member_ids_json,unmatched_count,profile_keys_json,is_valid,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(web_event_id,captured_at) DO NOTHING`).run(snapshotId,eventId,e.event_id,capturedAt,e.applicant_count??null,visible,e.status||'collection_error',JSON.stringify(memberIds),unmatched,JSON.stringify(profileKeys),valid,stamp).changes||0);
      }
      // 날짜가 바뀐 것으로 확실한 미래 일정만 보관한다. 참가자·출석·스냅샷은 그대로 남긴다.
      const collectionDate=String(collections?.collected_at||stamp).slice(0,10);
      const collectionTimes=source.prepare('SELECT collected_at FROM collections').all().map(row=>Date.parse(row.collected_at)).filter(Number.isFinite);
      const missingEvents=target.prepare("SELECT * FROM events WHERE source='somoim_web' AND web_presence_status='known_not_visible' AND COALESCE(is_deleted,0)=0").all();
      const pairs=missingEvents.map(oldEvent=>({oldEvent,candidates:rescheduleCandidates(oldEvent,events,collectionDate,collectionTimes)})).filter(pair=>pair.candidates.length===1);
      for(const pair of pairs){
        const replacement=pair.candidates[0];
        if(pairs.filter(other=>other.candidates[0].event_id===replacement.event_id).length!==1)continue;
        if(target.prepare('SELECT 1 FROM attendance_records WHERE event_id=? AND manual_override=1 LIMIT 1').get(pair.oldEvent.event_id))continue;
        const result=target.prepare("UPDATE events SET is_deleted=1,web_presence_status='rescheduled',modified_at=? WHERE event_id=? AND COALESCE(is_deleted,0)=0 AND COALESCE(manual_override,0)=0").run(stamp,pair.oldEvent.event_id);
        if(!result.changes)continue;
        target.prepare('INSERT INTO review_audit(action_at,action_type,target_id,details_json) VALUES(?,?,?,?)').run(stamp,'web_event_rescheduled',pair.oldEvent.event_id,JSON.stringify({replacement_event_id:`WEB_${replacement.event_id}`,previous_date:pair.oldEvent.event_date,current_date:replacement.event_date,attendance_preserved:true}));
        rescheduled++;
      }
      const webRows=target.prepare("SELECT event_id,event_date,raw_place FROM events WHERE source='somoim_web'").all(),legacyRows=target.prepare("SELECT event_id,event_date,raw_place FROM events WHERE source='legacy_excel'").all();
      for(const legacy of legacyRows)for(const web of webRows)if(legacy.event_date===web.event_date&&norm(legacy.raw_place)===norm(web.raw_place)){
        const candidateId=`ELC_${crypto.createHash('sha1').update(`${legacy.event_id}|${web.event_id}`).digest('hex').slice(0,16)}`;
        const result=target.prepare(`INSERT INTO event_link_candidates(candidate_id,legacy_event_id,web_event_id,rule) VALUES(?,?,?,?) ON CONFLICT(candidate_id) DO NOTHING`).run(candidateId,legacy.event_id,web.event_id,'same_date_and_exact_raw_place');
        if(Number(result.changes||0)){linkCandidates++;const issueId=`RQ_${crypto.createHash('sha1').update(`event_match|${candidateId}|`).digest('hex').slice(0,20)}`;target.prepare(`INSERT INTO review_queue(issue_id,issue_type,target_id,event_id,occurred_at,details_json,status) VALUES(?,?,?,?,?,?,?) ON CONFLICT(issue_id) DO NOTHING`).run(issueId,'event_match',candidateId,null,stamp,JSON.stringify({candidate_id:candidateId,legacy_event_id:legacy.event_id,web_event_id:web.event_id}),'pending');}
      }
      target.prepare(`INSERT INTO app_settings(setting_key,setting_value,updated_at) VALUES('web_collection_snapshot_hash',?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at`).run(snapshotHash,stamp);
      const changed=(previousHash?previousHash!==snapshotHash:false)||Boolean(inserted||updated||snapshotsInserted||rescheduled||restored||cancelled||lifecycleReviews);
      if(changed||newMemberChanges)target.prepare('UPDATE background_collection_state SET change_version=change_version+1,last_change_at=? WHERE singleton_id=1').run(stamp);
      target.exec('COMMIT');
      const version=Number(target.prepare('SELECT change_version FROM background_collection_state WHERE singleton_id=1').get()?.change_version||0);
      return {ok:true,new_members_added:newMembersAdded,changed,change_version:version,events_seen:events.length,current_profiles:profiles.length,events_inserted:inserted,events_updated:updated,events_preserved_missing:preservedMissing,events_rescheduled:rescheduled,events_restored:restored,events_metadata_updated:metadataUpdated,events_cancelled_before_start:cancelled,event_lifecycle_reviews:lifecycleReviews,snapshots_inserted:snapshotsInserted,events_deactivated:0,link_candidates_added:linkCandidates,latest_collection:collections};
    }catch(error){target.exec('ROLLBACK');throw error;}
  }finally{source.close();target.close();}
}

if(require.main===module){
  try{process.stdout.write(`${JSON.stringify(syncWebCollection())}\n`);}catch(error){process.stderr.write(`${error.stack||error.message}\n`);process.exitCode=1;}
}

module.exports={syncWebCollection};

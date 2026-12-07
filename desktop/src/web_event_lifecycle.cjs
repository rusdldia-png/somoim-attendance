'use strict';

const crypto=require('node:crypto');
const groupHeadingPattern=name=>new RegExp(`^${String(name).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?:\\s*\\([^)]*\\))?\\s*$`);
const startTime=event=>{
  const date=event.event_date||event.date,time=String(event.event_time||event.time||'').slice(0,5);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return NaN;
  return Date.parse(`${date}T${time}:00+09:00`);
};
function assertUniqueSchedules(events){
  const slots=new Set();
  for(const event of events){
    const slot=`${event.event_date||event.date}|${event.event_time||event.time}`;
    if(slots.has(slot))throw new Error('같은 날짜·시간의 모임이 여러 개라 기존 모임과 안전하게 연결할 수 없습니다. 이번 수집의 자동 반영을 중단합니다. 모임을 수동으로 확인해 주세요.');
    slots.add(slot);
  }
}
function scheduleCoverage(heading,rawCount,events){
  const match=String(heading||'').match(/정모\s*일정\s*(\d+)/),declared=match?Number(match[1]):null;
  const times=events.map(startTime);
  return{version:1,limit:4,declared_count:declared,raw_count:rawCount,parsed_count:events.length,
    valid:declared!==null&&declared>0&&rawCount===Math.min(declared,4)&&events.length===rawCount&&times.every(Number.isFinite)&&new Set(times).size===times.length};
}
function coverageBoundary(collection,events){
  let coverage;try{coverage=JSON.parse(collection?.schedule_coverage_json||'null');}catch{return null;}
  if(!coverage?.valid||coverage.version!==1||!['complete','needs_review'].includes(collection.result_status)
    ||!events.length||coverage.parsed_count!==events.length||Number(collection.event_count)!==events.length
    ||events.some(e=>e.latest_collection_id!==collection.collection_id||e.status==='collection_error'))return null;
  const times=events.map(startTime),collected=Date.parse(collection.collected_at);
  if(!Number.isFinite(collected)||!times.every(t=>Number.isFinite(t)&&t>collected)||new Set(times).size!==times.length)return null;
  // A time at the last exposed slot may be hidden by a tie or the four-card limit.
  return{collected,last:Math.max(...times)};
}
function ensureLifecycleSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS web_event_absences(event_id TEXT NOT NULL,collection_id TEXT NOT NULL,collected_at TEXT NOT NULL,PRIMARY KEY(event_id,collection_id));
    CREATE TABLE IF NOT EXISTS event_change_history(change_id TEXT PRIMARY KEY,event_id TEXT NOT NULL,previous_json TEXT,new_json TEXT NOT NULL,changed_at TEXT NOT NULL,changed_by TEXT NOT NULL DEFAULT 'user');`);
}
function protectedEvent(db,event){
  if(Number(event.manual_override||0)||event.participant_capture_status==='finalized'||event.final_capture_batch_id)return true;
  if(db.prepare('SELECT 1 FROM attendance_records WHERE event_id=? AND manual_override=1 LIMIT 1').get(event.event_id))return true;
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='event_capture_batches'").get()
    &&db.prepare('SELECT 1 FROM event_capture_batches WHERE event_id=? LIMIT 1').get(event.event_id));
}
function queueLifecycleReview(db,event,type,details,stamp){
  const issueId=`RQ_${crypto.createHash('sha1').update(`${type}|${event.event_id}|${JSON.stringify(details)}`).digest('hex').slice(0,20)}`;
  return Number(db.prepare(`INSERT INTO review_queue(issue_id,issue_type,target_id,event_id,occurred_at,details_json,status) VALUES(?,?,?,?,?,?,'pending') ON CONFLICT(issue_id) DO NOTHING`).run(issueId,type,event.event_id,event.event_id,stamp,JSON.stringify(details)).changes);
}
function recordChange(db,previous,action,details,stamp){
  const next=db.prepare('SELECT * FROM events WHERE event_id=?').get(previous.event_id);
  db.prepare('INSERT INTO event_change_history(change_id,event_id,previous_json,new_json,changed_at,changed_by) VALUES(?,?,?,?,?,?)').run(crypto.randomUUID(),previous.event_id,JSON.stringify(previous),JSON.stringify(next),stamp,'system');
  db.prepare('INSERT INTO review_audit(action_at,action_type,target_id,details_json) VALUES(?,?,?,?)').run(stamp,action,previous.event_id,JSON.stringify({...details,records_preserved:true}));
}
function cancelMissingEvents(source,target,collection,events,stamp){
  const result={cancelled:0,reviewed:0},boundary=coverageBoundary(collection,events);
  if(!boundary)return result;
  const visible=new Set(events.map(e=>`WEB_${e.event_id}`));
  const previous=source.prepare('SELECT collection_id,collected_at FROM collections WHERE collected_at<? ORDER BY collected_at DESC LIMIT 1').get(collection.collected_at);
  const gap=previous?boundary.collected-Date.parse(previous.collected_at):0;
  for(const event of target.prepare("SELECT * FROM events WHERE source='somoim_web' AND COALESCE(is_deleted,0)=0 AND web_presence_status='known_not_visible'").all()){
    const start=startTime(event),lastSeen=Date.parse(event.web_last_collected_at||'');
    if(visible.has(event.event_id)||!Number.isFinite(lastSeen)||lastSeen>=boundary.collected||!Number.isFinite(start)||start<=boundary.collected||start>=boundary.last)continue;
    target.prepare('INSERT INTO web_event_absences VALUES(?,?,?) ON CONFLICT(event_id,collection_id) DO NOTHING').run(event.event_id,collection.collection_id,collection.collected_at);
    // Replaying a collection cannot count twice; an invalid or displaced intervening collection breaks confirmation.
    if(!previous||gap<10*60_000||!target.prepare('SELECT 1 FROM web_event_absences WHERE event_id=? AND collection_id=? AND collected_at>?').get(event.event_id,previous.collection_id,event.web_last_collected_at))continue;
    if(protectedEvent(target,event)){
      result.reviewed+=queueLifecycleReview(target,event,'web_event_missing',{message:'시작 전 모임이 노출 범위 안에서 두 번 연속 사라졌습니다. 수동 수정 또는 캡처 기록이 있어 자동 숨김을 보류했습니다. 상세 화면에서 취소 여부를 확인해 주세요.'},stamp);
      continue;
    }
    target.prepare("UPDATE events SET is_deleted=1,web_presence_status='cancelled_before_start',modified_at=? WHERE event_id=?").run(stamp,event.event_id);
    recordChange(target,event,'web_event_cancelled_before_start',{collection_id:collection.collection_id,previous_collection_id:previous.collection_id,reason:'two_confirmed_absences_within_visible_range'},stamp);
    target.prepare("UPDATE review_queue SET status='resolved',resolution_json=?,resolved_at=? WHERE event_id=? AND status='pending'").run(JSON.stringify({action:'web_event_cancelled_before_start',records_preserved:true}),stamp,event.event_id);
    result.cancelled++;
  }
  return result;
}
module.exports={groupHeadingPattern,startTime,assertUniqueSchedules,scheduleCoverage,coverageBoundary,ensureLifecycleSchema,protectedEvent,queueLifecycleReview,recordChange,cancelMissingEvents};

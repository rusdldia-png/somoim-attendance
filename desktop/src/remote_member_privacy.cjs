'use strict';
// Online retention only. Original SQLite members, attendance and photos are never changed.
const fs=require('node:fs'),path=require('node:path');
const roots=new WeakMap(),cache=new WeakMap();
const kstDate=value=>new Date(new Date(value).getTime()+9*3600000).toISOString().slice(0,10);
function addMonths(date,months=3){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Invalid retention date');const[y,m,d]=date.split('-').map(Number),end=new Date(Date.UTC(y,m-1+months+1,0)).getUTCDate();return new Date(Date.UTC(y,m-1+months,Math.min(d,end))).toISOString().slice(0,10)}
function configure(db,root){roots.set(db,path.resolve(root));cache.delete(db)}
function projectRoot(db){if(roots.has(db))return roots.get(db);const file=db.prepare('PRAGMA database_list').all().find(r=>r.name==='main')?.file;return file?path.dirname(path.dirname(file)):null}
function readPolicy(db){const root=projectRoot(db),file=root&&path.join(root,'config','remote_member_privacy.json');if(!file||!fs.existsSync(file))return{enabled:false};const value=JSON.parse(fs.readFileSync(file,'utf8'));return value.enabled===true?value:{enabled:false}}
function deriveDate(member,audits,requests,policy){
 if(policy.legacy_date_basis==='last_active_next_month'&&String(member.status_reason||'').includes('월별 회원 명단에 없음')&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(member.last_active_month||''))return{inactive_since:addMonths(member.last_active_month+'-01',1),date_basis:'user_confirmed_last_active_next_month'};
 if(String(member.status_reason||'').includes('월별 회원 명단에 없음'))return{inactive_since:'',date_basis:'date_confirmation_required'};
 const events=[];for(const a of audits){try{const d=JSON.parse(a.details_json||'{}'),status=d.status||d.decision||d.new_status||d.activity_status||d.new?.activity_status;if(['active','inactive'].includes(status))events.push({at:a.action_at,status})}catch{}}
 for(const r of requests)if(r.request_type==='withdrawal'&&r.status==='completed'&&r.local_processed_at)events.push({at:r.local_processed_at,status:'inactive'});
 events.sort((a,b)=>a.at.localeCompare(b.at));let since=null;for(const e of events)if(e.status==='active')since=null;else if(!since)since=e.at;
 if(since)return{inactive_since:kstDate(since),date_basis:'confirmed_status_history'};
 if(policy.legacy_date_basis==='last_active_next_month'&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(member.last_active_month||''))return{inactive_since:addMonths(member.last_active_month+'-01',1),date_basis:'user_confirmed_last_active_next_month'};
 return{inactive_since:'',date_basis:'date_confirmation_required'};
}
function context(db,at=new Date()){const hit=cache.get(db),now=Date.now();if(hit&&hit.until>now&&hit.day===kstDate(at))return hit.value;const policy=readPolicy(db);if(!policy.enabled)return{enabled:false,records:[],expired:new Set(),policy};
 const members=db.prepare("SELECT * FROM members WHERE merged_into IS NULL").all(),audits=db.prepare("SELECT target_id,action_at,details_json FROM review_audit WHERE action_type IN ('change_activity_status','confirm_member_status_from_queue','monthly_attendance_decision') ORDER BY action_at").all();let requests=[];try{requests=db.prepare("SELECT member_id,request_type,status,local_processed_at FROM web_change_requests_cache WHERE request_type='withdrawal'").all()}catch{}
 const records=members.map(member=>{if(member.activity_status!=='inactive')return{member_id:member.local_member_id,status:member.activity_status,inactive_since:'',erase_after:'',date_basis:'active_or_unknown'};const date=deriveDate(member,audits.filter(r=>r.target_id===member.local_member_id),requests.filter(r=>r.member_id===member.local_member_id),policy);if(!date.inactive_since&&policy.legacy_unknown_expired===true&&(policy.legacy_expired_member_ids||[]).includes(member.local_member_id))return{member_id:member.local_member_id,status:'inactive',inactive_since:'',erase_after:policy.legacy_confirmed_on,date_basis:'user_confirmed_legacy_expired'};return{member_id:member.local_member_id,status:'inactive',...date,erase_after:date.inactive_since?addMonths(date.inactive_since):''}}),day=kstDate(at),expired=new Set(records.filter(r=>r.status==='inactive'&&r.erase_after&&r.erase_after<=day).map(r=>r.member_id)),value={enabled:true,records,expired,policy};cache.set(db,{until:now+1000,day,value});return value;
}
const expired=(db,id)=>context(db).expired.has(id);
function redactMember(row){return{member_id:row.member_id,is_deleted:'1',privacy_deleted:'1'}}
function redactException(row){return{...row,reason_code:'PRIVACY_ERASED',reason_text:'',release_reason:''}}
function redactRow(db,type,row){const id=type==='members'?row.member_id:row.local_member_id||row.member_id;if(!expired(db,id))return row;if(type==='members')return redactMember(row);if(type==='exceptions')return{exception_id:row.exception_id,local_member_id:id,is_deleted:'1',privacy_deleted:'1'};if(type==='attendance')return{event_id:row.event_id,local_member_id:id,is_deleted:'1',privacy_deleted:'1'};return row}
function invalidate(db){cache.delete(db)}
function driveFileDeleted(db,id){const root=projectRoot(db);if(!root)return false;try{return(JSON.parse(fs.readFileSync(path.join(root,'data/processed/remote_privacy_status.json'),'utf8')).deleted_drive_ids||[]).includes(id)}catch{return false}}
module.exports={configure,readPolicy,context,expired,redactRow,redactMember,redactException,addMonths,kstDate,deriveDate,invalidate,driveFileDeleted};

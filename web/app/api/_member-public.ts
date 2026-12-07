import{env}from'cloudflare:workers';
import{sanitizeSnapshot}from'./_remote-privacy';
import{readLatestSnapshotRecord,readSnapshotRecord,upsertSnapshotRecord}from'./_snapshot-store';
import{publicPrivacyMap}from'./_member-privacy';
import{readPublicViewerEvent,readParticipantViewerSnapshot,readLatestProfileSnapshot}from'./_viewer-projection';

type Row=Record<string,string>;
export type PublicParticipant={display_name:string;app_id:string;profile_thumb:string};
export type PublicAttendanceResult={display_name:string;app_id:string;profile_thumb:string;month:string;access_ref?:string;privacy_locked?:boolean;new_member_notice?:string;exception_status?:{label:string;start_date:string;end_date:string};attendance_count?:number;meeting_count?:number;attendance_rate?:number;attended_events?:{date:string;place:string}[]};

const displayName=(member:Row)=>member.real_name||member.app_id||'회원';
const activeRow=(row:Row)=>row.is_deleted!=='1';
const encoder=new TextEncoder();
let profileKeyPromise:Promise<CryptoKey>|null=null,profileTokenIndex:Promise<Map<string,{fileId:string;owners:string[]}>>|null=null,profileTokenIndexUntil=0;
const monthCache=new Map<string,{until:number;body:{sheets?:Record<string,Row[]>}}>();

async function snapshotBody(cacheKey:string){const row=await readSnapshotRecord(cacheKey);if(!row)return null;const body=JSON.parse(row.body_json) as {sheets?:Record<string,Row[]>};return body?.sheets?body:null}
async function materializeMonthBody(month:string){const stored=await readSnapshotRecord('staff-central-v1');if(!stored)return null;const full=JSON.parse(stored.body_json) as {version?:string;synced_at?:string;checked_at?:string;source?:string;sheets?:Record<string,Row[]>};if(!full.sheets)return null;const eventIds=new Set((full.sheets.events||[]).filter(row=>activeRow(row)&&row.event_date?.startsWith(month)).map(row=>row.event_id)),body={...full,source:'server_snapshot_monthly',checked_at:new Date().toISOString(),sheets:{...full.sheets,attendance:(full.sheets.attendance||[]).filter(row=>activeRow(row)&&eventIds.has(row.event_id))}};await upsertSnapshotRecord(`staff-month-v1:${month}`,body,JSON.parse(stored.versions_json||'{}') as Record<string,string>,stored.synced_at||new Date().toISOString());return body}
async function monthBody(month:string,fresh=false):Promise<{sheets?:Record<string,Row[]>}|null>{const hit=monthCache.get(month),now=Date.now();if(!fresh&&hit&&hit.until>now)return sanitizeSnapshot(hit.body);const body=await snapshotBody(`staff-month-v1:${month}`)||await materializeMonthBody(month);if(body){if(monthCache.size>12)monthCache.delete(monthCache.keys().next().value as string);monthCache.set(month,{until:now+30_000,body})}return body}
async function latestMonthBody(){const row=await readLatestSnapshotRecord('staff-month-v1:');if(!row)return null;const body=JSON.parse(row.body_json) as {sheets?:Record<string,Row[]>};return body?.sheets?body:null}

async function profileKey(){
  if(profileKeyPromise)return profileKeyPromise;
  const secret=String((env as unknown as {VOTE_ADMIN_PIN?:string}).VOTE_ADMIN_PIN||'');
  if(!secret)throw new Error('공개 프로필 서명 설정이 없습니다.');
  profileKeyPromise=crypto.subtle.importKey('raw',encoder.encode(`public-profile:${secret}`),{name:'HMAC',hash:'SHA-256'},false,['sign']).catch(error=>{profileKeyPromise=null;throw error});
  return profileKeyPromise;
}
function base64Url(bytes:Uint8Array){let raw='';for(const byte of bytes)raw+=String.fromCharCode(byte);return btoa(raw).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
async function publicProfileToken(fileId:string){return base64Url(new Uint8Array(await crypto.subtle.sign('HMAC',await profileKey(),encoder.encode(fileId))))}
const profileUrl=async(profile?:Row)=>profile?.drive_file_id?`/api/member/profile-thumb/${await publicProfileToken(profile.drive_file_id)}?v=${encodeURIComponent(profile.updated_at||'1')}`:'';

function publicProfile(profiles:Row[],memberId:string){
  return profiles.find(row=>row.member_id===memberId&&row.active==='1'&&row.representative==='1')||profiles.find(row=>row.member_id===memberId&&row.active==='1');
}

export async function publicEventParticipants(eventId:string,sid=''){
  const [privacy,publicEvent]=await Promise.all([publicPrivacyMap(sid),readPublicViewerEvent(eventId)]);if(!publicEvent)return null;
  const month=String(publicEvent.event_date||'').slice(0,7),body=await readParticipantViewerSnapshot(month,eventId)||await monthBody(month);if(!body)throw new Error('월별 참가자 스냅샷이 없습니다.');
  const {events=[],attendance=[],members=[]}=body.sheets!,event=events.find(row=>activeRow(row)&&row.event_id===eventId);if(!event)return null;
  const profiles=(await readLatestProfileSnapshot())?.sheets.profiles||body.sheets!.profiles||[];
  const byId=new Map(members.filter(activeRow).map(member=>[member.member_id,member]));
  const memberIds=[...new Set(attendance.filter(row=>activeRow(row)&&row.event_id===eventId&&row.attendance_status==='attended').map(row=>row.local_member_id).filter(Boolean))];
  const participants=(await Promise.all(memberIds.map(memberId=>byId.get(memberId)).filter((member):member is Row=>Boolean(member)).map(async member=>{const p=privacy.get(member.member_id),appName=(member.app_id||'').trim();return {display_name:p?p.public_alias:appName||displayName(member),app_id:p?'':appName,profile_thumb:p&&!p.unlocked?'':await profileUrl(publicProfile(profiles,member.member_id))}}))).sort((a,b)=>a.display_name.localeCompare(b.display_name,'ko-KR')||a.app_id.localeCompare(b.app_id,'ko-KR'));
  return {event_id:eventId,participants};
}

export async function publicAttendanceSearch(query:string,month:string,sid=''){
  const [privacy,body]=await Promise.all([publicPrivacyMap(sid),monthBody(month,true)]);if(!body)throw new Error('월별 출석 스냅샷이 없습니다.');
  const {events=[],attendance=[],members=[],exceptions=[]}=body.sheets!,needle=query.normalize('NFKC').trim().toLowerCase(),today=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10);
  const profiles=(await readLatestProfileSnapshot())?.sheets.profiles||body.sheets!.profiles||[];
  const monthEvents=events.filter(row=>activeRow(row)&&row.event_date?.startsWith(month)&&row.event_date<=today),eventsById=new Map(monthEvents.map(event=>[event.event_id,event]));
  const matched=members.filter(row=>activeRow(row)&&row.status==='active'&&(privacy.get(row.member_id)?.public_alias||`${row.real_name||''} ${row.app_id||''} ${row.aliases||''}`).normalize('NFKC').toLowerCase().includes(needle)).slice(0,8);
  const value=await Promise.all(matched.map(async member=>{
    const p=privacy.get(member.member_id),identity={display_name:p?p.public_alias:displayName(member),app_id:p?'':member.app_id||'',month,...(p?{access_ref:p.public_ref,privacy_locked:!p.unlocked}:{})};
    if(p&&!p.unlocked)return {...identity,profile_thumb:''} as PublicAttendanceResult;
    const eligible=monthEvents.filter(event=>!member.join_date||member.join_date<=event.event_date),eligibleIds=new Set(eligible.map(event=>event.event_id));
    const attendedIds=[...new Set(attendance.filter(row=>activeRow(row)&&row.local_member_id===member.member_id&&row.attendance_status==='attended'&&eligibleIds.has(row.event_id)).map(row=>row.event_id))];
    const attendedEvents=attendedIds.map(id=>eventsById.get(id)).filter((event):event is Row=>Boolean(event)).sort((a,b)=>a.event_date.localeCompare(b.event_date)||a.event_time.localeCompare(b.event_time)).map(event=>({date:event.event_date,place:event.canonical_place||event.raw_place||'장소 미정'}));
    const attendanceCount=attendedEvents.length,meetingCount=eligible.length;
    const exception=exceptions.find(row=>activeRow(row)&&row.local_member_id===member.member_id&&row.is_active==='1'&&!row.released_on&&row.start_date<=today&&(!row.end_date||row.end_date>=today)),exceptionLabel=exception?({injury:'부상',business_trip:'출장',personal:'예외',new_member:'예외',approved:'예외'} as Record<string,string>)[exception.reason_code]||'예외':'';
    return{...identity,profile_thumb:await profileUrl(publicProfile(profiles,member.member_id)),...(exception?{exception_status:{label:exceptionLabel,start_date:exception.start_date,end_date:exception.end_date||''}}:{}),attendance_count:attendanceCount,meeting_count:meetingCount,attendance_rate:meetingCount?Math.round(attendanceCount/meetingCount*1000)/10:0,attended_events:attendedEvents};
  }));return value;
}

export async function resolvePublicProfileToken(token:string,sid=''){
  const privacy=await publicPrivacyMap(sid);
  const now=Date.now();
  if(!profileTokenIndex||profileTokenIndexUntil<=now){
    profileTokenIndexUntil=now+60_000;
    profileTokenIndex=(async()=>{const body=await readLatestProfileSnapshot();if(!body)throw new Error('프로필 스냅샷이 없습니다.');const active=(body.sheets!.profiles||[]).filter(row=>row.active==='1'&&row.drive_file_id),index=new Map<string,{fileId:string;owners:string[]}>();for(const row of active){const token=await publicProfileToken(row.drive_file_id),entry=index.get(token)||{fileId:row.drive_file_id,owners:[]};entry.owners.push(row.member_id);index.set(token,entry)}return index})().catch(error=>{profileTokenIndex=null;profileTokenIndexUntil=0;throw error});
  }
  const entry=(await profileTokenIndex).get(token);if(!entry||entry.owners.some(id=>{const p=privacy.get(id);return p&&!p.unlocked}))return null;return entry.fileId;
}

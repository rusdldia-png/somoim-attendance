import {VOTE_WEEKS} from '../../vote-weeks';
import {expandGymAlias} from '../../gym-vote-client';
import { env, waitUntil } from 'cloudflare:workers';
import { gymVoteEntryV2Schema, gymVoteOptionV2Schema, gymVoteSyncV2Schema, gymVoteSessionSchema, gymVoteRecommendationSchema, gymVoteStaffPickSchema, operatorAuditLogSchema } from '../../../db/schema';
import {verifyStaffSession} from '../_staff-session';
import {recordAudit} from '../_audit';
import {verifyMemberSession} from '../_member-session';
import {enforceRateLimit} from '../_rate-limit';
import {recordVoteActivity} from '../_vote-activity';

type RuntimeEnv={DB:D1Database;GOOGLE_SHEET_ID?:string;GOOGLE_SERVICE_ACCOUNT_EMAIL?:string;GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?:string;VOTE_ADMIN_PIN?:string};
type MeetingDay='WED'|'SAT';
type OptionRow={option_id:string;vote_id:string;week_start:string;meeting_day:MeetingDay;gym_name:string;sort_order:number;active:number;start_at:string;end_at:string;sheet_sync_status:string;created_at:string;updated_at:string};
type EntryRow={vote_entry_id:string;vote_id:string;option_id:string;voter_id?:string;submitted_at:string;submission_group_id:string;sheet_sync_status:string};
const runtime=()=>env as unknown as RuntimeEnv;
const sessionColumns=['vote_id','meeting_date','meeting_day','week_type','status','start_at','end_at'];
const optionColumns=['vote_id','option_id','canonical_place','display_name','recommended','recommended_by','created_at'];
const voteColumns=['vote_entry_id','vote_id','option_id','submission_group_id','submitted_at'];
const staffPickColumns=['vote_id','staff_key','staff_name','canonical_place','created_at','updated_at'];
const enc=(x:string)=>encodeURIComponent(x);
const kstDateTime=(x:string)=>/(?:Z|[+-]\d\d:\d\d)$/.test(x)?x:`${x.length===16?x+':00':x}+09:00`;
let cachedToken='',tokenExpiresAt=0,tokenPromise:Promise<string>|null=null,googleKeyPromise:Promise<CryptoKey>|null=null;
function addDays(date:string,days:number){const d=new Date(`${date}T00:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)}
function currentWeek(){const now=new Date(),kst=new Date(now.toLocaleString('en-US',{timeZone:'Asia/Seoul'}));kst.setDate(kst.getDate()-kst.getDay());return `${kst.getFullYear()}-${String(kst.getMonth()+1).padStart(2,'0')}-${String(kst.getDate()).padStart(2,'0')}`}
function meetingOffset(day:MeetingDay){return day==='WED'?3:6}
function voteId(week:string,day:MeetingDay){return `VOTE_${week}_${day}`}
function bytes64(bytes:Uint8Array){let b='';for(const x of bytes)b+=String.fromCharCode(x);return btoa(b).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'')}
const text64=(x:string)=>bytes64(new TextEncoder().encode(x));
async function googleToken(){if(cachedToken&&Date.now()<tokenExpiresAt)return cachedToken;if(tokenPromise)return tokenPromise;tokenPromise=(async()=>{const r=runtime(),email=r.GOOGLE_SERVICE_ACCOUNT_EMAIL,pem=r.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g,'\n');if(!email||!pem)throw new Error('Google Sheets 인증정보가 설정되지 않았습니다.');if(!googleKeyPromise){const der=Uint8Array.from(atob(pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'')),c=>c.charCodeAt(0));googleKeyPromise=crypto.subtle.importKey('pkcs8',der,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']).catch(error=>{googleKeyPromise=null;throw error})}const key=await googleKeyPromise,issued=Math.floor(Date.now()/1000),unsigned=`${text64(JSON.stringify({alg:'RS256',typ:'JWT'}))}.${text64(JSON.stringify({iss:email,scope:'https://www.googleapis.com/auth/spreadsheets',aud:'https://oauth2.googleapis.com/token',iat:issued,exp:issued+3600}))}`,signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(unsigned)),response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:`${unsigned}.${bytes64(new Uint8Array(signature))}`})}),data=await response.json() as {access_token?:string;error_description?:string};if(!response.ok||!data.access_token)throw new Error(data.error_description||'Google 인증에 실패했습니다.');cachedToken=data.access_token;tokenExpiresAt=Date.now()+50*60*1000;return cachedToken})().finally(()=>{tokenPromise=null});return tokenPromise}
async function sheet(path:string,init:RequestInit={}){const id=runtime().GOOGLE_SHEET_ID;if(!id)throw new Error('Google Sheet ID가 설정되지 않았습니다.');const response=await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${enc(id)}${path}`,{...init,headers:{authorization:`Bearer ${await googleToken()}`,'content-type':'application/json',...(init.headers||{})}}),data=await response.json().catch(()=>({})) as {error?:{message?:string}};if(!response.ok)throw new Error(data.error?.message||`Google Sheets 오류 (${response.status})`);return data as Record<string,unknown>}
async function ensureSheets(){const meta=await sheet('?fields=sheets.properties'),names=new Set(((meta.sheets||[]) as {properties?:{title?:string}}[]).map(x=>x.properties?.title)),missing=['gym_vote_sessions','gym_vote_options','gym_votes','gym_vote_staff_picks'].filter(x=>!names.has(x));if(missing.length)await sheet(':batchUpdate',{method:'POST',body:JSON.stringify({requests:missing.map(title=>({addSheet:{properties:{title}}}))})});await sheet(`/values/${enc('gym_vote_sessions!A1:G1')}?valueInputOption=RAW`,{method:'PUT',body:JSON.stringify({values:[sessionColumns]})});await sheet(`/values/${enc('gym_vote_options!A1:G1')}?valueInputOption=RAW`,{method:'PUT',body:JSON.stringify({values:[optionColumns]})});await sheet(`/values/${enc('gym_votes!A1:E1')}?valueInputOption=RAW`,{method:'PUT',body:JSON.stringify({values:[voteColumns]})});await sheet(`/values/${enc('gym_vote_staff_picks!A1:F1')}?valueInputOption=RAW`,{method:'PUT',body:JSON.stringify({values:[staffPickColumns]})})}
async function replaceRows(range:string,rows:(string|number)[][]){await sheet(`/values/${enc(range)}:clear`,{method:'POST',body:'{}'});if(rows.length)await sheet(`/values/${enc(range.split('!')[0]+'!A:Z')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,{method:'POST',body:JSON.stringify({values:rows})})}
async function syncAllSheets(db:D1Database){await ensureSheets();const sessions=await db.prepare('SELECT * FROM gym_vote_sessions_v3 ORDER BY meeting_date').all<Record<string,string>>(),options=await db.prepare(`SELECT o.*,r.canonical_place,r.display_name,r.recommended_by FROM gym_vote_options_v2 o LEFT JOIN gym_vote_recommendations_v3 r ON r.vote_id=o.vote_id AND (r.canonical_place=o.gym_name OR r.display_name=o.gym_name) ORDER BY o.vote_id,o.sort_order,o.gym_name`).all<OptionRow&{canonical_place?:string;display_name?:string;recommended_by?:string}>(),entries=await db.prepare('SELECT * FROM gym_vote_entries_v2 ORDER BY submitted_at').all<EntryRow>(),picks=await db.prepare('SELECT * FROM gym_vote_staff_picks_v4 ORDER BY vote_id,staff_name').all<Record<string,string>>();await replaceRows('gym_vote_sessions!A2:G',sessions.results.map(x=>[x.vote_id,x.meeting_date,x.meeting_day,x.week_type,x.status,x.start_at,x.end_at]));await replaceRows('gym_vote_options!A2:G',options.results.map(x=>[x.vote_id,x.option_id,x.canonical_place||x.gym_name,x.display_name||x.gym_name,x.recommended_by?'1':'0',x.recommended_by||'',x.created_at]));await replaceRows('gym_votes!A2:E',entries.results.map(x=>[x.vote_entry_id,x.vote_id,x.option_id,x.submission_group_id,x.submitted_at]));await replaceRows('gym_vote_staff_picks!A2:F',picks.results.map(x=>[x.vote_id,x.staff_key,x.staff_name,x.canonical_place,x.created_at,x.updated_at]));await db.batch([db.prepare("UPDATE gym_vote_options_v2 SET sheet_sync_status='synced'"),db.prepare("UPDATE gym_vote_entries_v2 SET sheet_sync_status='synced'"),db.prepare('UPDATE gym_vote_sync_v2 SET need_full_vote_rewrite=0 WHERE singleton_id=1')])}
async function syncSheetOptions(_rows:OptionRow[]){return}
async function syncSheetEntries(_rows:EntryRow[]){return}
async function rewriteSheetEntries(_rows:EntryRow[]){return}
async function migrateMondayVoteIds(db:D1Database){
 const sunday=currentWeek();
 for(const week of [sunday,addDays(sunday,7),addDays(sunday,14)])for(const day of ['WED','SAT'] as MeetingDay[]){
  const oldId=voteId(addDays(week,1),day),newId=voteId(week,day);
  const [oldSession,newSession]=await Promise.all([
   db.prepare('SELECT vote_id FROM gym_vote_sessions_v3 WHERE vote_id=?').bind(oldId).first<{vote_id:string}>(),
   db.prepare('SELECT vote_id FROM gym_vote_sessions_v3 WHERE vote_id=?').bind(newId).first<{vote_id:string}>()
  ]);
  if(!oldSession||newSession)continue;
  await db.batch([
   db.prepare('UPDATE gym_vote_sessions_v3 SET vote_id=?,week_type=?,updated_at=? WHERE vote_id=?').bind(newId,week===sunday?'this':'next',new Date().toISOString(),oldId),
   db.prepare("UPDATE gym_vote_options_v2 SET vote_id=?,week_start=?,sheet_sync_status='pending',updated_at=? WHERE vote_id=?").bind(newId,week,new Date().toISOString(),oldId),
   db.prepare("UPDATE gym_vote_entries_v2 SET vote_id=?,sheet_sync_status='pending' WHERE vote_id=?").bind(newId,oldId),
   db.prepare('UPDATE gym_vote_recommendations_v3 SET vote_id=? WHERE vote_id=?').bind(newId,oldId),
   db.prepare('UPDATE gym_vote_staff_picks_v4 SET vote_id=?,updated_at=? WHERE vote_id=?').bind(newId,new Date().toISOString(),oldId),
   db.prepare('UPDATE gym_vote_sync_v2 SET need_full_vote_rewrite=1 WHERE singleton_id=1')
  ]);
 }
}
async function database(){const db=runtime().DB;if(!db)throw new Error('투표 저장소가 연결되지 않았습니다.');return db}
const gyms=['더클라임 양재','더클라임 성수','서울숲 영등포','피커스 종로','더클라임 신림'];
const gymAliases=[...gyms];
function gymKey(value:string){return expandGymAlias(value).toLowerCase().replace(/클라이밍짐|클라이밍|짐|센터|지점|점/g,'').replace(/[^0-9a-z가-힣]/g,'')}
function gymLabelScore(value:string){return (value.includes('클라이밍')?20:0)+(value.endsWith('점')?10:0)+value.length}
const preferredGymByKey=new Map<string,string>();
for(const alias of gymAliases){const key=gymKey(alias),current=preferredGymByKey.get(key);if(!current||gymLabelScore(alias)>gymLabelScore(current))preferredGymByKey.set(key,alias)}
preferredGymByKey.set(gymKey('손상원 을지로'),'손상원클라이밍 을지로점');
preferredGymByKey.set(gymKey('손상원클라이밍 을지로점'),'손상원클라이밍 을지로점');
for(const alias of ['손상원 강남','강남 손상원 클라이밍짐','강남손짐','손짐강남','손상원강남점','강남 손상원 클라이밍','손상원클라이밍 강남'])preferredGymByKey.set(gymKey(alias),'손상원클라이밍 강남');
for(const alias of ['양재 더클라임','더클 양재','더클라임양재','더클라임 양재'])preferredGymByKey.set(gymKey(alias),'더클라임 양재');
for(const alias of ['훅클라임','클라이밍 훅','훅 클라이밍'])preferredGymByKey.set(gymKey(alias),'훅클라임');
function canonicalGymName(value:string){const clean=expandGymAlias(value);return preferredGymByKey.get(gymKey(clean))||clean}
function validGymName(value:string){return value.length>=2&&value.length<=80&&!/[\u0000-\u001f<>]/.test(value)}
const knownGyms=new Set(gymAliases.map(canonicalGymName));
async function seedSlot(db:D1Database,week:string,day:MeetingDay){const id=voteId(week,day),base=currentWeek(),stamp=new Date().toISOString(),meetingDate=addDays(week,meetingOffset(day)),start=`${base}T00:00:00+09:00`,end=`${meetingDate}T23:59:59+09:00`,weekType=week===base?'this':week>base?'next':'past';await db.prepare("INSERT INTO gym_vote_sessions_v3(vote_id,meeting_date,meeting_day,week_type,status,start_at,end_at,created_at,updated_at) VALUES(?,?,?,?, 'open',?,?,?,?) ON CONFLICT(vote_id) DO UPDATE SET meeting_date=excluded.meeting_date,meeting_day=excluded.meeting_day,week_type=excluded.week_type,updated_at=excluded.updated_at").bind(id,meetingDate,day,weekType,start,end,stamp,stamp).run();const found=await db.prepare('SELECT COUNT(*) n FROM gym_vote_options_v2 WHERE vote_id=?').bind(id).first<{n:number}>();if(Number(found?.n||0))return;await db.batch(gyms.map((gym,i)=>db.prepare("INSERT INTO gym_vote_options_v2(option_id,vote_id,week_start,meeting_day,gym_name,sort_order,active,start_at,end_at,sheet_sync_status,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?,'pending',?,?)").bind(`${id}_OPT_${i+1}`,id,week,day,gym,i+1,start,end,stamp,stamp)))}
async function syncPending(db:D1Database){try{await syncAllSheets(db);return true}catch(error){console.error('gym vote sheet sync failed',error);return false}}
async function slotResult(db:D1Database,week:string,day:MeetingDay,voterId=''){
 const id=voteId(week,day);
 const [rows,picks,finalized,currentVote]=await Promise.all([
  db.prepare(`SELECT o.*,COUNT(e.vote_entry_id) votes,(SELECT r.recommended_by FROM gym_vote_recommendations_v3 r WHERE r.vote_id=o.vote_id AND r.canonical_place=o.gym_name LIMIT 1) recommended_by,(SELECT s.status FROM gym_vote_sessions_v3 s WHERE s.vote_id=o.vote_id LIMIT 1) session_status,(SELECT s.meeting_date FROM gym_vote_sessions_v3 s WHERE s.vote_id=o.vote_id LIMIT 1) session_date,(SELECT s.start_at FROM gym_vote_sessions_v3 s WHERE s.vote_id=o.vote_id LIMIT 1) session_start,(SELECT s.end_at FROM gym_vote_sessions_v3 s WHERE s.vote_id=o.vote_id LIMIT 1) session_end,(SELECT COUNT(DISTINCT x.submission_group_id) FROM gym_vote_entries_v2 x WHERE x.vote_id=o.vote_id) submissions FROM gym_vote_options_v2 o LEFT JOIN gym_vote_entries_v2 e ON e.option_id=o.option_id WHERE o.vote_id=? GROUP BY o.option_id ORDER BY votes DESC,o.sort_order,o.gym_name`).bind(id).all<OptionRow&{votes:number;recommended_by?:string;session_status?:string;session_date?:string;session_start?:string;session_end?:string;submissions?:number}>(),
  db.prepare('SELECT staff_key,staff_name,canonical_place,updated_at FROM gym_vote_staff_picks_v4 WHERE vote_id=? ORDER BY staff_name').bind(id).all<{staff_key:string;staff_name:string;canonical_place:string;updated_at:string}>(),
  db.prepare('SELECT canonical_place,finalized_by,finalized_at FROM gym_vote_finals_v1 WHERE vote_id=?').bind(id).first<{canonical_place:string;finalized_by:string;finalized_at:string}>(),
  voterId?db.prepare('SELECT o.gym_name FROM gym_vote_entries_v2 e JOIN gym_vote_options_v2 o ON o.option_id=e.option_id WHERE e.vote_id=? AND e.voter_id=? LIMIT 1').bind(id,voterId).first<{gym_name:string}>():Promise.resolve(null)
 ]);
 const merged=new Map<string,OptionRow&{votes:number;recommended_by?:string;session_status?:string;session_date?:string;session_start?:string;session_end?:string;submissions?:number}>();
 for(const row of rows.results){const gym=canonicalGymName(row.gym_name),key=gymKey(gym),current=merged.get(key);if(current){current.votes=Number(current.votes)+Number(row.votes);current.active=Math.max(Number(current.active),Number(row.active));current.recommended_by=current.recommended_by||row.recommended_by;if(gymLabelScore(gym)>gymLabelScore(current.gym_name)){current.gym_name=gym;current.option_id=row.option_id}}else merged.set(key,{...row,gym_name:gym,votes:Number(row.votes)})}
 const mergedRows=[...merged.values()].sort((a,b)=>Number(b.votes)-Number(a.votes)||a.sort_order-b.sort_order||a.gym_name.localeCompare(b.gym_name,'ko-KR')),active=mergedRows.filter(x=>x.active),rankBy=new Map<string,number>();let rank=0,last=-1;
 active.forEach((x,i)=>{const count=Number(x.votes);if(count!==last){rank=i+1;last=count}rankBy.set(x.option_id,rank)});
 const options=mergedRows.map(x=>({...x,canonical_place:x.gym_name,display_name:x.gym_name,recommended:Boolean(x.recommended_by),recommended_by:x.recommended_by||'',votes:Number(x.votes),rank:rankBy.get(x.option_id)||0})).sort((a,b)=>b.votes-a.votes||a.sort_order-b.sort_order),period=active[0],meta=rows.results[0],now=Date.now(),start=meta?.session_start||period?.start_at,end=meta?.session_end||period?.end_at,staffPicks=picks.results.map(x=>({...x,canonical_place:canonicalGymName(x.canonical_place)}));
 return{vote_id:id,week_start:week,meeting_day:day,meeting_date:meta?.session_date||addDays(week,meetingOffset(day)),status:meta?.session_status||'open',options,staff_picks:staffPicks,finalized_gym:finalized?.canonical_place?canonicalGymName(finalized.canonical_place):'',finalized_by:finalized?.finalized_by||'',finalized_at:finalized?.finalized_at||'',current_vote:currentVote?.gym_name?canonicalGymName(currentVote.gym_name):'',total_votes:active.reduce((n,x)=>n+Number(x.votes),0),submissions:Number(meta?.submissions||0),start_at:start||null,end_at:end||null,open:Boolean(meta?.session_status!=='closed'&&period&&start&&end&&now>=Date.parse(start)&&now<=Date.parse(end))}
}
let seededWeek='',seedPromise:Promise<void>|null=null;
async function ensureCurrentSlots(db:D1Database){
 const week=currentWeek();
 if(seededWeek===week)return;
 if(!seedPromise)seedPromise=(async()=>{
  const weeks=VOTE_WEEKS.map(item=>addDays(week,item.offset));
  const ids=weeks.flatMap(value=>(['WED','SAT'] as MeetingDay[]).map(day=>voteId(value,day)));
  const marks=ids.map(()=>'?').join(',');
  const found=await db.prepare(`SELECT COUNT(DISTINCT vote_id) n FROM gym_vote_options_v2 WHERE vote_id IN (${marks})`).bind(...ids).first<{n:number}>();
  if(Number(found?.n||0)<ids.length)await Promise.all(weeks.flatMap(value=>(['WED','SAT'] as MeetingDay[]).map(day=>seedSlot(db,value,day))));
  seededWeek=week;
 })().finally(()=>{seedPromise=null});
 await seedPromise;
}
async function allResults(db:D1Database,staff=false,voterId=''){
 const thisWeek=currentWeek();
 await ensureCurrentSlots(db);
 const weeks=await Promise.all(VOTE_WEEKS.map(async item=>{
  const week=addDays(thisWeek,item.offset);
  return {key:item.key,label:item.label,week_start:week,slots:await Promise.all((['WED','SAT'] as MeetingDay[]).map(day=>slotResult(db,week,day,voterId)))};
 }));
 const protectedStaff=staff?[]:(await db.prepare('SELECT p.member_id,p.public_alias,p.public_ref,a.staff_name FROM member_privacy p JOIN staff_accounts a ON a.member_id=p.member_id WHERE p.enabled=1').all<{member_id:string;public_alias:string;public_ref:string;staff_name:string}>()).results;
 for(const slot of weeks.flatMap(week=>week.slots)){
  for(const person of protectedStaff){
   for(const pick of slot.staff_picks)if(pick.staff_key===person.member_id||pick.staff_name===person.staff_name){pick.staff_name=person.public_alias;pick.staff_key=person.public_ref}
   for(const option of slot.options)if(option.recommended_by===person.staff_name)option.recommended_by=person.public_alias;
   if(slot.finalized_by===person.staff_name)slot.finalized_by=person.public_alias;
  }
 }
 // Public PICK display needs the name, venue and timestamp, never the internal account key.
 const responseWeeks=staff?weeks:weeks.map(week=>({...week,slots:week.slots.map(slot=>({...slot,staff_picks:slot.staff_picks.map(pick=>({staff_name:pick.staff_name,canonical_place:pick.canonical_place,updated_at:pick.updated_at}))}))}));
 return {current_week:thisWeek,weeks:responseWeeks,history:[]};
}
// Vote totals are small, authoritative D1 reads. Browser/CDN/isolate caches can
// otherwise restore pre-vote totals after a successful submission on another worker.
export async function GET(request?:Request){try{const voterId=request?new URL(request.url).searchParams.get('voter_id')||'':'';return Response.json(await allResults(await database(),Boolean(request&&await verifyStaffSession(request)),/^[a-zA-Z0-9-]{16,80}$/.test(voterId)?voterId:''),{headers:{'cache-control':'no-store'}})}catch(error){console.error('gym vote GET failed',error);return Response.json({error:'투표를 불러오지 못했습니다.'},{status:500,headers:{'cache-control':'no-store'}})}}

function sameOrigin(request:Request){return request.headers.get('origin')===new URL(request.url).origin}
async function voteBody(request:Request):Promise<Record<string,unknown>|null>{try{const body=await request.json();return body&&typeof body==='object'&&!Array.isArray(body)?body:null}catch{return null}}
function openSession(session:{status:string;start_at:string;end_at:string}|null,now:number){return Boolean(session&&session.status==='open'&&Number.isFinite(Date.parse(session.start_at))&&Number.isFinite(Date.parse(session.end_at))&&now>=Date.parse(session.start_at)&&now<=Date.parse(session.end_at))}
async function submissionGroup(actor:string,vote:string,key:string){const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${actor}:${vote}:${key}`));return `SUB_${[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')}`}
async function mutationResponse(db:D1Database,extra:Record<string,unknown>={},staff=false,voterId=''){
 // A committed write must not become a 500 just because the following read fails.
 waitUntil(syncPending(db).catch(error=>console.error('gym vote background sync failed',error)));
 try{return Response.json({ok:true,...extra,central_sync:'pending',data:await allResults(db,staff,voterId)},{headers:{'cache-control':'no-store'}})}
 catch(error){console.error('gym vote saved; result refresh failed',error);return Response.json({ok:true,...extra,central_sync:'pending',refresh_pending:true},{headers:{'cache-control':'no-store'}})}
}
export async function POST(request:Request){
 try{
  const member=await verifyMemberSession(request,true),staff=!member?await verifyStaffSession(request):null;
  if(!member&&!staff)return Response.json({error:'웹 세션이 만료되었습니다. 새로고침 후 다시 시도해주세요.'},{status:401});
  if(!sameOrigin(request))return Response.json({error:'허용되지 않은 요청입니다.'},{status:403});
  const body=await voteBody(request);
  if(!body||typeof body.vote_id!=='string'||!body.vote_id||body.vote_id.length>100)return Response.json({error:'투표할 정모를 선택해주세요.'},{status:400});
  for(const key of ['gym_names','option_ids'])if(body[key]!==undefined&&(!Array.isArray(body[key])||(body[key] as unknown[]).length>2||(body[key] as unknown[]).some(x=>typeof x!=='string')))return Response.json({error:'암장을 1곳 또는 2곳 선택해주세요.'},{status:400});
  if(body.submission_key!==undefined&&(typeof body.submission_key!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(body.submission_key)))return Response.json({error:'투표 요청 정보가 올바르지 않습니다.'},{status:400});
  if(typeof body.voter_id!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(body.voter_id))return Response.json({error:'이 기기의 투표 정보를 확인하지 못했습니다. 새로고침 후 다시 시도해주세요.'},{status:400});
  const vote=body.vote_id,names=[...new Set(((body.gym_names||[]) as string[]).map(canonicalGymName).filter(Boolean))];
  let ids=[...new Set(((body.option_ids||[]) as string[]).filter(Boolean))];
  if(names.some(x=>!validGymName(x))||ids.some(x=>x.length>200)||names.length+ids.length!==1)return Response.json({error:'투표할 암장 1곳을 다시 선택해주세요.'},{status:400});
  const voterId=body.voter_id,db=await database(),actor=staff?`staff:${staff.memberId}:${voterId}`:`device:${voterId}`,group=body.submission_key?await submissionGroup(actor,vote,String(body.submission_key)):`SUB_${crypto.randomUUID()}`;
  // Retry keys identify one transport attempt, not a voter. A deliberate revote
  // gets a new key and still adds another vote, as the existing policy allows.
  const replay=await db.prepare('SELECT e.option_id,o.gym_name FROM gym_vote_entries_v2 e JOIN gym_vote_options_v2 o ON o.option_id=e.option_id WHERE e.vote_id=? AND e.submission_group_id=?').bind(vote,group).all<{option_id:string;gym_name:string}>();
  if(replay.results.length){
   const expected=names.length?names.map(gymKey).sort():ids.sort(),actual=names.length?replay.results.map(x=>gymKey(x.gym_name)).sort():replay.results.map(x=>x.option_id).sort();
   if(JSON.stringify(expected)!==JSON.stringify(actual))return Response.json({error:'다른 투표에 사용된 요청입니다. 암장을 다시 선택해주세요.'},{status:409});
   return mutationResponse(db,{submission_group_id:group,selected_count:replay.results.length,replayed:true},Boolean(staff),voterId);
  }
  if(!await enforceRateLimit(db,request,'gym-vote',actor,30,60*60))return Response.json({error:'투표 횟수가 너무 많습니다. 잠시 후 다시 시도해주세요.'},{status:429});
  await ensureCurrentSlots(db);
  const session=await db.prepare('SELECT status,start_at,end_at FROM gym_vote_sessions_v3 WHERE vote_id=?').bind(vote).first<{status:string;start_at:string;end_at:string}>();
  if(!openSession(session,Date.now()))return Response.json({error:'마감되었거나 현재 투표 기간이 아닙니다. 최신 결과를 확인해주세요.'},{status:409});
  if(names.length){
   const period=await db.prepare('SELECT * FROM gym_vote_options_v2 WHERE vote_id=? AND active=1 ORDER BY sort_order LIMIT 1').bind(vote).first<OptionRow>();
   if(!period)return Response.json({error:'투표 후보 정보를 찾지 못했습니다.'},{status:400});
   const existing=await db.prepare('SELECT option_id,gym_name FROM gym_vote_options_v2 WHERE vote_id=? AND active=1').bind(vote).all<{option_id:string;gym_name:string}>();
   ids=[];
   for(const gym of names){
    const found=existing.results.find(option=>gymKey(option.gym_name)===gymKey(gym));if(found){ids.push(found.option_id);continue}
    const order=await db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 n FROM gym_vote_options_v2 WHERE vote_id=?').bind(vote).first<{n:number}>(),option=`${vote}_GYM_${gymKey(gym)}`,stamp=new Date().toISOString();
    await db.prepare("INSERT INTO gym_vote_options_v2(option_id,vote_id,week_start,meeting_day,gym_name,sort_order,active,start_at,end_at,sheet_sync_status,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?,'pending',?,?) ON CONFLICT(option_id) DO NOTHING").bind(option,vote,period.week_start,period.meeting_day,gym,Number(order?.n||1),session!.start_at,session!.end_at,stamp,stamp).run();
    ids.push(option);
   }
  }
  ids=[...new Set(ids)];
  const marks=ids.map(()=>'?').join(','),found=await db.prepare(`SELECT * FROM gym_vote_options_v2 WHERE vote_id=? AND active=1 AND option_id IN (${marks})`).bind(vote,...ids).all<OptionRow>();
  if(found.results.length!==ids.length)return Response.json({error:'선택한 후보 정보를 다시 확인해주세요.'},{status:400});
  const optionId=ids[0],now=new Date().toISOString(),existing=await db.prepare('SELECT vote_entry_id,option_id FROM gym_vote_entries_v2 WHERE vote_id=? AND voter_id=? LIMIT 1').bind(vote,voterId).first<{vote_entry_id:string;option_id:string}>();
  let changed=false,revote=false;
  if(existing){
   if(existing.option_id===optionId)return mutationResponse(db,{submission_group_id:group,selected_count:1,replayed:true},Boolean(staff),voterId);
   const result=await db.prepare(`UPDATE gym_vote_entries_v2 SET option_id=?,submitted_at=?,submission_group_id=?,sheet_sync_status='pending'
    WHERE vote_entry_id=? AND vote_id=? AND voter_id=? AND EXISTS(
      SELECT 1 FROM gym_vote_sessions_v3 s JOIN gym_vote_options_v2 o ON o.vote_id=s.vote_id
      WHERE s.vote_id=? AND o.option_id=? AND o.active=1 AND s.status='open' AND julianday(?) BETWEEN julianday(s.start_at) AND julianday(s.end_at)
    )`).bind(optionId,now,group,existing.vote_entry_id,vote,voterId,vote,optionId,now).run();
   changed=Number(result.meta?.changes||0)===1;revote=changed;
  }else{
   const result=await db.prepare(`INSERT OR IGNORE INTO gym_vote_entries_v2(vote_entry_id,vote_id,option_id,voter_id,submitted_at,submission_group_id,sheet_sync_status)
    SELECT ?,s.vote_id,o.option_id,?,?,?,'pending' FROM gym_vote_sessions_v3 s JOIN gym_vote_options_v2 o ON o.vote_id=s.vote_id
    WHERE s.vote_id=? AND o.option_id=? AND o.active=1 AND s.status='open' AND julianday(?) BETWEEN julianday(s.start_at) AND julianday(s.end_at)`)
    .bind(`ENTRY_${crypto.randomUUID()}`,voterId,now,group,vote,optionId,now).run();
   changed=Number(result.meta?.changes||0)===1;
  }
  const saved=await db.prepare('SELECT option_id FROM gym_vote_entries_v2 WHERE vote_id=? AND voter_id=? LIMIT 1').bind(vote,voterId).first<{option_id:string}>();
  if(!changed&&saved?.option_id!==optionId)return Response.json({error:'투표가 마감되었거나 다른 요청이 먼저 처리되었습니다. 최신 결과를 확인해주세요.'},{status:409});
  recordVoteActivity(db,request,vote,group,actor,now);
  return mutationResponse(db,{submission_group_id:group,selected_count:1,revote},Boolean(staff),voterId);
 }catch(error){console.error('gym vote POST failed',error);return Response.json({error:'투표 저장에 실패했습니다. 결과를 확인한 뒤 다시 시도해주세요.'},{status:500})}
}
export async function PUT(request:Request){
 try{
  const session=await verifyStaffSession(request);if(!session)return Response.json({error:'운영진 접속 권한이 만료되었습니다. 다시 인증해주세요.'},{status:403});
  if(!sameOrigin(request)||request.headers.get('x-staff-request')!=='1')return Response.json({error:'허용되지 않은 요청입니다.'},{status:403});
  const body=await voteBody(request);if(!body)return Response.json({error:'요청 내용을 확인해주세요.'},{status:400});
  const db=await database(),action=String(body.action||''),id=String(body.vote_id||''),stamp=new Date().toISOString(),operator=session.name,operatorId=session.memberId;
  const audit=(type:string,target:string,before:string,after:string)=>{waitUntil(recordAudit(db,{id:operatorId,name:operator},{action:type,target,before,after,status:'completed',at:stamp}).catch(error=>console.error('gym vote audit failed',error)))};
  if(!['save_option','deactivate','activate'].includes(action)&&(!id||!await db.prepare('SELECT vote_id FROM gym_vote_sessions_v3 WHERE vote_id=?').bind(id).first()))return Response.json({error:'투표를 찾지 못했습니다.'},{status:404});
  if(action==='set_staff_pick'||action==='remove_staff_pick'){
   const staffKey=operatorId,staffName=operator,gym=canonicalGymName(String(body.gym_name||''));
   if(!id||!staffKey||!staffName)return Response.json({error:'운영진 이름과 투표 슬롯을 확인해주세요.'},{status:400});
   if(action==='set_staff_pick'){
    if(!validGymName(gym))return Response.json({error:'암장 이름을 다시 확인해주세요.'},{status:400});
    await db.prepare(`INSERT INTO gym_vote_staff_picks_v4(vote_id,staff_key,staff_name,canonical_place,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(vote_id,staff_key) DO UPDATE SET staff_name=excluded.staff_name,canonical_place=excluded.canonical_place,updated_at=excluded.updated_at`).bind(id,staffKey,staffName,gym,stamp,stamp).run();
   }else await db.prepare('DELETE FROM gym_vote_staff_picks_v4 WHERE vote_id=? AND staff_key=?').bind(id,staffKey).run();
   await audit(action==='set_staff_pick'?'운영진 PICK 등록':'운영진 PICK 취소',id,'',gym||staffName);
  }else if(action==='save_option'){
   const gym=canonicalGymName(String(body.gym_name||'')),day=String(body.meeting_day||'') as MeetingDay,week=String(body.week_start||'');
   if(!gym||!week||!['WED','SAT'].includes(day))return Response.json({error:'투표 주차·요일·암장명을 확인해주세요.'},{status:400});
   const target=id||voteId(week,day),option=String(body.option_id||`${target}_OPT_${crypto.randomUUID()}`);
   await db.prepare(`INSERT INTO gym_vote_options_v2(option_id,vote_id,week_start,meeting_day,gym_name,sort_order,active,start_at,end_at,sheet_sync_status,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?,'pending',?,?) ON CONFLICT(option_id) DO UPDATE SET gym_name=excluded.gym_name,sort_order=excluded.sort_order,active=1,start_at=excluded.start_at,end_at=excluded.end_at,sheet_sync_status='pending',updated_at=excluded.updated_at`).bind(option,target,week,day,gym,Number(body.sort_order||0),kstDateTime(String(body.start_at)),kstDateTime(String(body.end_at)),stamp,stamp).run();
   await audit('암장 후보 저장',target,'',gym);
  }else if(action==='deactivate'||action==='activate'){
   await db.prepare("UPDATE gym_vote_options_v2 SET active=?,sheet_sync_status='pending',updated_at=? WHERE option_id=?").bind(action==='activate'?1:0,stamp,String(body.option_id||'')).run();
   await audit('암장 후보 상태 변경',String(body.option_id||''),'',action);
  }else if(action==='recommend'||action==='unrecommend'){
   const gym=canonicalGymName(String(body.gym_name||''));
   if(!id||!gym)return Response.json({error:'추천할 투표와 암장을 확인해주세요.'},{status:400});
   if(!validGymName(gym))return Response.json({error:'암장 이름을 다시 확인해주세요.'},{status:400});
   if(action==='recommend'){
    const session=await db.prepare('SELECT * FROM gym_vote_sessions_v3 WHERE vote_id=?').bind(id).first<{meeting_date:string;meeting_day:MeetingDay;start_at:string;end_at:string}>();
    if(!session)return Response.json({error:'추천할 투표 슬롯을 찾지 못했습니다.'},{status:404});
    const existing=await db.prepare('SELECT option_id FROM gym_vote_options_v2 WHERE vote_id=? AND gym_name=?').bind(id,gym).first<{option_id:string}>();
    if(!existing){const order=await db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 n FROM gym_vote_options_v2 WHERE vote_id=?').bind(id).first<{n:number}>(),week=addDays(session.meeting_date,session.meeting_day==='WED'?-3:-6);await db.prepare("INSERT INTO gym_vote_options_v2(option_id,vote_id,week_start,meeting_day,gym_name,sort_order,active,start_at,end_at,sheet_sync_status,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?,'pending',?,?)").bind(`${id}_OPT_${crypto.randomUUID()}`,id,week,session.meeting_day,gym,Number(order?.n||1),session.start_at,session.end_at,stamp,stamp).run()}else await db.prepare("UPDATE gym_vote_options_v2 SET active=1,sheet_sync_status='pending',updated_at=? WHERE option_id=?").bind(stamp,existing.option_id).run();
    await db.prepare('INSERT INTO gym_vote_recommendations_v3(vote_id,canonical_place,display_name,recommended_by,created_at) VALUES(?,?,?,?,?) ON CONFLICT(vote_id,canonical_place) DO UPDATE SET display_name=excluded.display_name,recommended_by=excluded.recommended_by').bind(id,gym,gym,operator,stamp).run();
   }else await db.prepare('DELETE FROM gym_vote_recommendations_v3 WHERE vote_id=? AND canonical_place=?').bind(id,gym).run();
   await audit(action==='recommend'?'운영진 암장 추천':'암장 추천 해제',id,'',gym);
  }else if(action==='finalize_vote'){
   const gym=canonicalGymName(String(body.gym_name||''));
   if(!id||!validGymName(gym))return Response.json({error:'확정할 암장을 검색해 선택해주세요.'},{status:400});
   await db.batch([db.prepare(`INSERT INTO gym_vote_finals_v1(vote_id,canonical_place,finalized_by,finalized_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(vote_id) DO UPDATE SET canonical_place=excluded.canonical_place,finalized_by=excluded.finalized_by,finalized_at=excluded.finalized_at,updated_at=excluded.updated_at`).bind(id,gym,operator,stamp,stamp),db.prepare("UPDATE gym_vote_sessions_v3 SET status='closed',updated_at=? WHERE vote_id=?").bind(stamp,id)]);
   await audit('암장 확정 및 투표 마감',id,'',gym);
  }else if(action==='set_status'){
   const status=String(body.status||'');if(!['open','closed'].includes(status))return Response.json({error:'투표 상태를 확인해주세요.'},{status:400});const statements=[db.prepare('UPDATE gym_vote_sessions_v3 SET status=?,updated_at=? WHERE vote_id=?').bind(status,stamp,id)];if(status==='open')statements.push(db.prepare('DELETE FROM gym_vote_finals_v1 WHERE vote_id=?').bind(id));await db.batch(statements);await audit('투표 시작/종료',id,'',status);
  }else if(action==='reset_votes'){
   const before=await db.prepare('SELECT COUNT(*) n FROM gym_vote_entries_v2 WHERE vote_id=?').bind(id).first<{n:number}>();await db.batch([db.prepare('DELETE FROM gym_vote_entries_v2 WHERE vote_id=?').bind(id),db.prepare('DELETE FROM gym_vote_finals_v1 WHERE vote_id=?').bind(id),db.prepare("UPDATE gym_vote_sessions_v3 SET status='open',updated_at=? WHERE vote_id=?").bind(stamp,id),db.prepare('UPDATE gym_vote_sync_v2 SET need_full_vote_rewrite=1 WHERE singleton_id=1')]);await audit('투표 결과 초기화',id,String(before?.n||0),'0');
  }else return Response.json({error:'지원하지 않는 관리 작업입니다.'},{status:400});
  return mutationResponse(db,{},true);
 }catch(error){console.error('gym vote PUT failed',error);return Response.json({error:'투표 관리 작업에 실패했습니다.'},{status:500})}
}

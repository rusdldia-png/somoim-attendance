import {env,waitUntil} from 'cloudflare:workers';
import {verifyStaffSession} from '../../_staff-session';
import {activityConfigured,activityDays,summarizeActivity,visitorNetwork,type ActivityRow} from '../../_vote-activity';
import {enforceSubjectRateLimit} from '../../_rate-limit';
import {recordAudit} from '../../_audit';

const headers={'cache-control':'private, no-store','vary':'Cookie','x-content-type-options':'nosniff'};
export async function GET(request:Request){
 try{
  const staff=await verifyStaffSession(request);
  if(!staff)return Response.json({error:'운영진 인증이 필요합니다.'},{status:401,headers});
  const vote=new URL(request.url).searchParams.get('vote_id')||'';
  if(!/^VOTE_\d{4}-\d{2}-\d{2}_(WED|SAT)$/.test(vote))return Response.json({error:'조회할 투표를 선택해주세요.'},{status:400,headers});
  if(!activityConfigured())return Response.json({error:'반복 투표 확인을 사용할 수 없습니다. 투표 기능은 정상 이용할 수 있습니다.'},{status:503,headers});
  const db=(env as unknown as {DB:D1Database}).DB;
  if(!await enforceSubjectRateLimit(db,'vote-activity-read',staff.memberId,60,60))return Response.json({error:'잠시 후 다시 확인해주세요.'},{status:429,headers});
  const session=await db.prepare('SELECT meeting_date FROM gym_vote_sessions_v3 WHERE vote_id=?').bind(vote).first<{meeting_date:string}>();
  if(!session)return Response.json({error:'투표를 찾지 못했습니다.'},{status:404,headers});
  const since=new Date(Date.now()-activityDays*86400000).toISOString();
  // Bounded indexed reads, only on explicit staff inspection. No Google calls.
  // Joining current entries excludes reset/deleted votes and transport retries.
  const [observations,total]=await Promise.all([
   db.prepare(`WITH recent AS (SELECT * FROM gym_vote_activity_v1 WHERE vote_id=? AND submitted_at>=? ORDER BY submitted_at DESC LIMIT 2001)
    SELECT a.submission_group_id,a.network_tag,a.actor_tag,a.submitted_at,o.gym_name FROM recent a
    JOIN gym_vote_entries_v2 e ON e.submission_group_id=a.submission_group_id AND e.vote_id=a.vote_id
    JOIN gym_vote_options_v2 o ON o.option_id=e.option_id AND o.active=1 ORDER BY a.submitted_at DESC`).bind(vote,since).all<ActivityRow>(),
   db.prepare(`SELECT COUNT(DISTINCT e.submission_group_id) n FROM gym_vote_entries_v2 e JOIN gym_vote_options_v2 o ON o.option_id=e.option_id AND o.active=1 WHERE e.vote_id=?`).bind(vote).first<{n:number}>()
  ]);
  const summary=summarizeActivity(observations.results);
  waitUntil(recordAudit(db,{id:staff.memberId,name:staff.name},{action:'반복 투표 집계 조회',target:vote,status:'completed'}).catch(()=>console.error('vote activity audit unavailable')));
  return Response.json({vote_id:vote,meeting_date:session.meeting_date,checked_at:new Date().toISOString(),since,retention_days:activityDays,current_network_available:Boolean(visitorNetwork(request)),total_submissions:Number(total?.n||0),...summary,unobserved_submissions:Math.max(0,Number(total?.n||0)-summary.recorded_submissions),limited:summary.recorded_submissions>=2001}, {headers});
 }catch{console.error('vote activity query unavailable');return Response.json({error:'반복 투표 확인을 불러오지 못했습니다. 투표 기능은 계속 이용할 수 있습니다.'},{status:503,headers})}
}

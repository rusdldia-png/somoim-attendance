import {env} from 'cloudflare:workers';
import {verifyMemberSession} from '../../../../_member-session';
import {enforceRateLimit} from '../../../../_rate-limit';
import {publicEventParticipants} from '../../../../_member-public';

export async function GET(request:Request,{params}:{params:Promise<{event_id:string}>}){
  const session=await verifyMemberSession(request);if(!session)return Response.json({error:'일반회원 세션이 필요합니다.'},{status:401,headers:{'cache-control':'no-store'}});
  const {event_id:eventId}=await params;if(!/^[A-Za-z0-9._:-]{1,200}$/.test(eventId))return Response.json({error:'모임 정보가 올바르지 않습니다.'},{status:400});
  if(!await enforceRateLimit((env as unknown as {DB:D1Database}).DB,request,'member-event-participants',session.sid,120,600))return Response.json({error:'조회 요청이 너무 많습니다.'},{status:429});
  try{const result=await publicEventParticipants(eventId,session.sid);if(!result)return Response.json({error:'모임을 찾지 못했습니다.'},{status:404});return Response.json(result,{headers:{'cache-control':'private, no-store','vary':'Cookie','x-content-scope':'public-event-participants'}})}
  catch{return Response.json({error:'참가자 정보를 불러오지 못했습니다.'},{status:503,headers:{'cache-control':'no-store'}})}
}

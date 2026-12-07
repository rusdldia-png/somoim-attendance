import {env} from 'cloudflare:workers';
import {verifyMemberSession} from '../../_member-session';
import {enforceRateLimit} from '../../_rate-limit';
import {publicAttendanceSearch} from '../../_member-public';

export async function GET(request:Request){
  const session=await verifyMemberSession(request);if(!session)return Response.json({error:'일반회원 세션이 필요합니다.'},{status:401,headers:{'cache-control':'no-store'}});
  const url=new URL(request.url),query=(url.searchParams.get('q')||'').trim(),month=url.searchParams.get('month')||'';
  if(query.length<2||query.length>50)return Response.json({error:'이름 또는 아이디를 2~50자로 입력해주세요.'},{status:400});
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return Response.json({error:'조회 월이 올바르지 않습니다.'},{status:400});
  if(!await enforceRateLimit((env as unknown as {DB:D1Database}).DB,request,'member-attendance-search',session.sid,60,300))return Response.json({error:'검색 요청이 너무 많습니다.'},{status:429});
  try{return Response.json({query,month,results:await publicAttendanceSearch(query,month,session.sid)},{headers:{'cache-control':'private, no-store','vary':'Cookie','x-content-scope':'public-attendance-search'}})}
  catch{return Response.json({error:'출석 정보를 불러오지 못했습니다.'},{status:503,headers:{'cache-control':'no-store'}})}
}

import {env} from 'cloudflare:workers';
import {verifyStaffSession} from '../../_staff-session';
import {visibleSuggestionGroups} from '../../_suggestions';

export async function GET(request:Request){
  const session=await verifyStaffSession(request);
  if(!session)return Response.json({error:'운영진 인증이 필요합니다.'},{status:401,headers:{'cache-control':'no-store'}});
  try{
    const db=(env as unknown as {DB:D1Database}).DB;
    const [requests,suggestions,board]=await Promise.all([
      db.prepare("SELECT COUNT(DISTINCT COALESCE(NULLIF(r.request_group_id,''),r.id)) count FROM change_requests r LEFT JOIN change_request_view_states s ON s.request_id=r.id WHERE r.status='pending' AND COALESCE(s.hidden,0)=0").first<{count:number}>(),
      visibleSuggestionGroups(db),
      db.prepare("SELECT COUNT(*) count FROM suggestion_board_posts p JOIN anonymous_suggestions a ON a.suggestion_id=p.suggestion_id WHERE a.hidden=0 AND a.status='new'").first<{count:number}>()
    ]);
    return Response.json({requests:Number(requests?.count||0),suggestions:suggestions.filter(row=>row.status==='new').length+Number(board?.count||0)},{headers:{'cache-control':'private, max-age=5','x-content-scope':'staff-alert-counts'}});
  }catch(error){console.error('staff alert counts failed',error);return Response.json({error:'알림 수를 불러오지 못했습니다.'},{status:503,headers:{'cache-control':'no-store'}})}
}

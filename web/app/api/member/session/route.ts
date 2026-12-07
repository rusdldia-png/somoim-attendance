import {createMemberSession,memberSessionCookie,verifyMemberSession} from '../../_member-session';

export async function GET(request:Request){
  const existing=await verifyMemberSession(request);
  if(existing)return Response.json({ok:true,csrf:existing.csrf},{headers:{'cache-control':'no-store'}});
  const {payload,token}=await createMemberSession();
  return Response.json({ok:true,csrf:payload.csrf},{headers:{'set-cookie':memberSessionCookie(token),'cache-control':'no-store'}});
}

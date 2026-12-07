import {verifyMemberSession} from '../../_member-session';
import {lockPrivacy,privacyFailure,privacyInput,unlockPrivacy} from '../../_member-privacy';
const headers={'cache-control':'no-store','vary':'Cookie'};
export async function POST(request:Request){
 const session=await verifyMemberSession(request,true);if(!session)return Response.json({error:'유효한 일반회원 세션이 필요합니다.'},{status:401,headers});
 try{return Response.json(await unlockPrivacy(request,session.sid,await privacyInput(request)),{headers})}catch(error){return privacyFailure(error)}
}
export async function DELETE(request:Request){
 const session=await verifyMemberSession(request,true);if(!session)return Response.json({error:'유효한 일반회원 세션이 필요합니다.'},{status:401,headers});
 try{const body=await privacyInput(request);return Response.json(await lockPrivacy(session.sid,String(body.access_ref||'')),{headers})}catch(error){return privacyFailure(error)}
}

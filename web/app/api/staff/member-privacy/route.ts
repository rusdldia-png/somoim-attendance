import {verifyStaffSession} from '../../_staff-session';
import {privacyFailure,privacyInput,readPrivacySetting,savePrivacySetting} from '../../_member-privacy';
const headers={'cache-control':'no-store','vary':'Cookie'};
export async function GET(request:Request){
 if(!await verifyStaffSession(request))return Response.json({error:'운영진 인증이 필요합니다.'},{status:401,headers});
 try{return Response.json(await readPrivacySetting(new URL(request.url).searchParams.get('member_id')||''),{headers})}catch(error){return privacyFailure(error)}
}
export async function PUT(request:Request){
 const actor=await verifyStaffSession(request);if(!actor)return Response.json({error:'운영진 인증이 필요합니다.'},{status:401,headers});
 if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('x-staff-request')!=='1')return Response.json({error:'요청 출처를 확인하지 못했습니다.'},{status:403,headers});
 try{return Response.json(await savePrivacySetting(actor,await privacyInput(request)),{headers})}catch(error){return privacyFailure(error)}
}

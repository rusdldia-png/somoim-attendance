import {verifyStaffSession} from '../_staff-session';
import {verifyMemberSession} from '../_member-session';
import {BoardError,boardDb,boardInput,listBoard,readBoard,createBoard,unlockBoard,replyBoard,postId} from '../_suggestion-board';

const headers={'cache-control':'no-store, private','x-content-type-options':'nosniff'};
const json=(data:unknown,status=200)=>Response.json(data,{status,headers});
function failure(error:unknown){if(error instanceof BoardError)return json({error:error.message},error.status);console.error('suggestion board operation failed');return json({error:'건의함을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'},503)}
export async function GET(request:Request){try{
 const params=new URL(request.url).searchParams,scope=params.get('scope')||'public';
 if(!['staff','public'].includes(scope))throw new BoardError('조회 범위를 확인해 주세요.');
 const staff=scope==='staff';if(staff&&!await verifyStaffSession(request))return json({error:'운영진 인증이 필요합니다.'},401);
 const db=boardDb(),id=params.get('id');
 return json(id?await readBoard(db,postId(id),staff):await listBoard(db,staff,params.get('cursor')));
}catch(error){return failure(error)}}
export async function POST(request:Request){try{
 // Determine the actor before reading a body; clients cannot claim a role/name.
 const staff=await verifyStaffSession(request),member=await verifyMemberSession(request,true);
 if(!staff&&!member)return json({error:'웹 세션이 만료되었습니다. 새로고침 후 다시 시도해 주세요.'},401);
 const input=await boardInput(request),db=boardDb();
 if(input.action==='reply'){if(!staff)return json({error:'운영진 인증이 필요합니다.'},403);if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('x-staff-request')!=='1')return json({error:'허용되지 않은 요청입니다.'},403);return json(await replyBoard(db,request,staff,input))}
 // Anonymous member sessions are not logins. Staff board only offers authenticated replies.
 if(!member)return json({error:'일반회원 건의함에서 작성해 주세요.'},403);
 if(input.action==='create')return json(await createBoard(db,request,member.sid,input));
 if(input.action==='unlock')return json(await unlockBoard(db,request,member.sid,input));
 throw new BoardError('요청을 확인해 주세요.');
}catch(error){return failure(error)}}

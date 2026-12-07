import {verifyStaffSession} from '../_staff-session';
import {findNotice,listNotices,noticeDatabase,saveNotice} from '../_notices';
import {noticeFields,noticeIdValid,type Notice} from '../../notice-domain';

const headers={'cache-control':'no-store'};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers});
export async function GET(request:Request){
 try{const data=await listNotices(noticeDatabase(),new URL(request.url).searchParams.get('cursor'));return data?reply(data):reply({error:'목록 위치를 확인해주세요.'},400)}
 catch{console.error('notice list unavailable');return reply({error:'공지를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.'},503)}
}
async function write(request:Request,editing:boolean){
 try{
  const session=await verifyStaffSession(request);
  if(!session)return reply({error:'운영진 인증 후 공지를 작성·수정할 수 있습니다.'},401);
  if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('x-staff-request')!=='1')return reply({error:'허용되지 않은 요청입니다.'},403);
  const body=await request.json().catch(()=>null) as {id?:unknown;revision?:unknown}|null,fields=noticeFields(body);
  if(!fields||!noticeIdValid(body?.id))return reply({error:'제목은 1~100자, 내용은 1~5,000자로 입력해주세요.'},400);
  if(editing&&(!Number.isSafeInteger(body?.revision)||Number(body?.revision)<1))return reply({error:'수정할 공지 정보를 확인해주세요.'},400);
  const db=noticeDatabase(),before=await findNotice(db,body.id);
  if(editing&&!before)return reply({error:'공지를 찾지 못했습니다.'},404);
  if(!editing&&before){if(before.title===fields.title&&before.content===fields.content)return reply({ok:true,row:before});return reply({error:'이미 저장된 공지입니다. 목록에서 수정해주세요.'},409)}
  if(editing&&before?.revision!==body.revision){
   if(before?.revision===Number(body.revision)+1&&before.title===fields.title&&before.content===fields.content)return reply({ok:true,row:before});
   return reply({error:'다른 운영진이 공지를 수정했습니다. 목록을 새로고침한 뒤 다시 수정해주세요.'},409);
  }
  const now=new Date().toISOString(),next:Notice={id:body.id,...fields,created_at:before?.created_at||now,updated_at:now,revision:(before?.revision||0)+1};
  if(!await saveNotice(db,session,next,editing?before:null))return reply({error:'공지가 변경되었습니다. 목록을 새로고침한 뒤 다시 시도해주세요.'},409);
  return reply({ok:true,row:next});
 }catch{console.error('notice save unavailable');return reply({error:'공지를 저장하지 못했습니다. 작성한 내용은 유지됩니다. 다시 시도해주세요.'},503)}
}
export async function POST(request:Request){return write(request,false)}
export async function PUT(request:Request){return write(request,true)}

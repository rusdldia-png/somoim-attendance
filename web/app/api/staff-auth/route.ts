import {env} from 'cloudflare:workers';
import{disposedMemberIds}from'../_remote-privacy';
import {operatorAuditLogSchema,staffLoginSecuritySchema} from '../../../db/schema';
import {recordAudit,requestFingerprint} from '../_audit';
import {enforceRateLimit,enforceSubjectRateLimit} from '../_rate-limit';
import {authenticateStaff,clearStaffSessionCookie,createStaffSession,findStaffAccount,revokeStaffSession,staffSessionCookie,verifyStaffSession} from '../_staff-session';

function sameOrigin(request:Request){return request.headers.get('origin')===new URL(request.url).origin&&request.headers.get('sec-fetch-site')!=='cross-site'}
function invalidOrigin(){return Response.json({error:'현재 사이트에서 다시 시도해주세요.'},{status:403,headers:{'cache-control':'no-store'}})}

export async function GET(request:Request){try{const session=await verifyStaffSession(request,true);return Response.json(session?{ok:true,name:session.name}:{ok:false},{status:session?200:401,headers:{'cache-control':'no-store'}})}catch{return Response.json({error:'접속 확인이 잠시 지연되고 있습니다. 다시 시도해주세요.'},{status:503,headers:{'cache-control':'no-store','retry-after':'3'}})}}
export async function POST(request:Request){
  if(!sameOrigin(request))return invalidOrigin();
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return Response.json({error:'올바른 로그인 요청 형식이 아닙니다.'},{status:415,headers:{'cache-control':'no-store'}});
  const body=await request.json().catch(()=>({})) as {name?:string;pin?:string;remember?:boolean},name=String(body.name||'').trim().slice(0,120);
  if(!name)return Response.json({error:'등록된 운영진 이름을 입력해주세요.'},{status:400,headers:{'cache-control':'no-store'}});
  const db=(env as unknown as {DB:D1Database}).DB,now=Date.now(),stamp=new Date(now).toISOString();
  await db.batch([db.prepare(operatorAuditLogSchema),db.prepare(staffLoginSecuritySchema)]);
  const found=await findStaffAccount(name),account=found&&!(await disposedMemberIds()).has(found.member_id)?found:null,actor=account?{id:account.member_id,name:account.staff_name}:{id:'',name:'미확인 운영진'},fingerprint=await requestFingerprint(request);
  const [pairAllowed,ipAllowed,accountAllowed]=await Promise.all([
    enforceRateLimit(db,request,'staff-login-pair',name,6,5*60),
    enforceRateLimit(db,request,'staff-login-ip','all',30,5*60),
    enforceSubjectRateLimit(db,'staff-login-account',name,12,5*60)
  ]);
  const state=account?await db.prepare('SELECT failed_count,locked_until FROM staff_login_security WHERE member_id=?').bind(account.member_id).first<{failed_count:number;locked_until:number}>():null;
  if(!pairAllowed||!ipAllowed||!accountAllowed||Number(state?.locked_until||0)>now){
    await recordAudit(db,actor,{action:'운영진 로그인 실패',target:`staff-auth:${fingerprint}`,after:'blocked',content:'rate_or_account_lock',status:'blocked',at:stamp});
    return Response.json({error:'로그인 시도가 너무 많습니다. 5분 후 다시 시도해주세요.'},{status:429,headers:{'cache-control':'no-store','retry-after':'300'}});
  }
  const authenticated=account&&!(await disposedMemberIds()).has(account.member_id)&&await authenticateStaff(account,String(body.pin||''));
  if(!authenticated){
    if(account&&Number(account.active)===1){const previous=Number(state?.failed_count||0),expired=Number(state?.locked_until||0)>0&&Number(state?.locked_until||0)<=now,count=expired?1:previous+1,locked=count>=5?now+5*60*1000:0;await db.prepare(`INSERT INTO staff_login_security(member_id,failed_count,locked_until,last_failed_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(member_id) DO UPDATE SET failed_count=excluded.failed_count,locked_until=excluded.locked_until,last_failed_at=excluded.last_failed_at,updated_at=excluded.updated_at`).bind(account.member_id,count,locked,stamp,stamp).run()}
    await recordAudit(db,actor,{action:'운영진 로그인 실패',target:`staff-auth:${fingerprint}`,after:account&&Number(account.active)!==1?'inactive':'invalid',content:'credentials_rejected',status:'failed',at:stamp});
    return Response.json({error:'운영진 이름 또는 비밀번호가 올바르지 않습니다.'},{status:403,headers:{'cache-control':'no-store'}});
  }
  await db.prepare(`INSERT INTO staff_login_security(member_id,failed_count,locked_until,last_success_at,updated_at) VALUES(?,0,0,?,?) ON CONFLICT(member_id) DO UPDATE SET failed_count=0,locked_until=0,last_success_at=excluded.last_success_at,updated_at=excluded.updated_at`).bind(authenticated.member_id,stamp,stamp).run();
  await recordAudit(db,{id:authenticated.member_id,name:authenticated.staff_name},{action:'운영진 로그인 성공',target:`staff-auth:${fingerprint}`,after:'authenticated',status:'completed',at:stamp});
  const token=await createStaffSession(authenticated,body.remember===true);
  return Response.json({ok:true,name:authenticated.staff_name,remembered:body.remember===true},{headers:{'set-cookie':staffSessionCookie(token,body.remember===true),'cache-control':'no-store'}});
}
export async function DELETE(request:Request){
  if(!sameOrigin(request))return invalidOrigin();
  try{await revokeStaffSession(request);return Response.json({ok:true},{headers:{'set-cookie':clearStaffSessionCookie(),'cache-control':'no-store'}})}
  catch{return Response.json({error:'로그아웃 처리가 지연되고 있습니다. 다시 시도해주세요.'},{status:503,headers:{'cache-control':'no-store','retry-after':'3'}})}
}

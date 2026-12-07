import {env} from 'cloudflare:workers';
import {operatorAuditLogSchema} from '../../../../db/schema';
import {authenticateStaff,clearStaffSessionCookie,verifyStaffSession,type StaffAccount} from '../../_staff-session';
import {enforceAtomicSubjectRateLimit} from '../../_rate-limit';
import {createStaffPin,nextStaffVersion,staffPinFingerprint} from '../../_staff-pin';

const headers={'cache-control':'no-store, private','vary':'Cookie'};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers});
async function input(request:Request){
 const reader=request.body?.getReader();if(!reader)return null;
 const decoder=new TextDecoder();let text='',size=0;
 while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>4096){await reader.cancel();return null}text+=decoder.decode(chunk.value,{stream:true})}
 text+=decoder.decode();try{const value=JSON.parse(text);return value&&typeof value==='object'&&!Array.isArray(value)?value:null}catch{return null}
}
export async function POST(request:Request){
 if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('x-staff-request')!=='1')return reply({error:'현재 사이트에서 다시 시도해주세요.'},403);
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return reply({error:'올바른 요청 형식이 아닙니다.'},415);
 try{
  const session=await verifyStaffSession(request,true);if(!session)return reply({error:'운영진 로그인이 필요합니다.'},401);
  const body=await input(request);
  if(!body||Object.keys(body).some(key=>!['current_pin','new_pin','confirm_pin'].includes(key))||!['current_pin','new_pin','confirm_pin'].every(key=>typeof body[key]==='string'&&body[key].length<=128)||body.current_pin.length<1||body.new_pin.length<4||body.confirm_pin.length<4)return reply({error:'현재 비밀번호와 4~128자의 새 비밀번호를 입력해주세요.'},400);
  if(body.new_pin!==body.confirm_pin)return reply({error:'새 비밀번호 확인이 일치하지 않습니다.'},400);
  if(body.current_pin===body.new_pin)return reply({error:'현재 비밀번호와 다른 새 비밀번호를 입력해주세요.'},400);
  const db=(env as unknown as {DB:D1Database}).DB;
  const allowed=await Promise.all([
   enforceAtomicSubjectRateLimit(db,'staff-pin-account',session.memberId,5,900),
   enforceAtomicSubjectRateLimit(db,'staff-pin-ip',request.headers.get('cf-connecting-ip')||'unknown',20,900)
  ]);
  if(allowed.some(value=>!value))return Response.json({error:'확인 시도가 너무 많습니다. 15분 후 다시 시도해주세요.'},{status:429,headers:{...headers,'retry-after':'900'}});
  const account=await db.prepare('SELECT * FROM staff_accounts WHERE member_id=? AND active=1').bind(session.memberId).first<StaffAccount&{sync_pin_fingerprint:string}>();
  if(!account||account.updated_at!==session.accountVersion)return reply({error:'운영진 계정이 변경되었습니다. 다시 로그인해주세요.'},401);
  if(!await authenticateStaff(account,body.current_pin))return reply({error:'현재 비밀번호가 올바르지 않습니다.'},403);
  const pin=await createStaffPin(body.new_pin),stamp=nextStaffVersion(account.updated_at),base=account.sync_pin_fingerprint||await staffPinFingerprint(account.pin_salt,account.pin_hash,Number(account.pin_iterations));
  await db.prepare(operatorAuditLogSchema).run();
  const results=await db.batch([
   db.prepare(`UPDATE staff_accounts SET pin_salt=?,pin_hash=?,pin_iterations=?,updated_at=?,sync_pin_fingerprint=CASE WHEN sync_pin_fingerprint='' THEN ? ELSE sync_pin_fingerprint END WHERE member_id=? AND active=1 AND updated_at=? AND pin_hash=?`)
    .bind(pin.salt,pin.hash,pin.iterations,stamp,base,session.memberId,account.updated_at,account.pin_hash),
   db.prepare(`INSERT INTO operator_audit_logs(log_id,action_at,operator_id,operator_name,action_type,target,before_value,after_value,request_content,status)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM staff_accounts WHERE member_id=? AND updated_at=? AND pin_hash=?)`)
    .bind(`LOG_${crypto.randomUUID()}`,stamp,session.memberId,session.name,'운영진 비밀번호 변경',session.memberId,'','본인 비밀번호 변경','현재 비밀번호 확인 후 변경','completed',session.memberId,stamp,pin.hash)
  ]);
  if(!results[0].meta.changes)return reply({error:'다른 요청에서 계정이 변경되었습니다. 새로 로그인해 확인해주세요.'},409);
  return Response.json({ok:true},{headers:{...headers,'set-cookie':clearStaffSessionCookie()}});
 }catch{return reply({error:'비밀번호 변경을 완료하지 못했습니다. 잠시 후 다시 시도해주세요.'},503)}
}

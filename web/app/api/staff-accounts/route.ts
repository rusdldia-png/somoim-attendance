import {env} from 'cloudflare:workers';
import{disposedMemberIds}from'../_remote-privacy';
import {staffAccountSchema} from '../../../db/schema';
import {mainProgramActor,recordAudit} from '../_audit';
import {verifyMainSyncToken,verifyStaffSession} from '../_staff-session';
import {nextStaffVersion,staffPinFingerprint} from '../_staff-pin';

const database=()=> (env as unknown as {DB:D1Database}).DB;

export async function GET(request:Request){
  if(request.headers.has('x-main-sync-token')){
    if(!await verifyMainSyncToken(request.headers.get('x-main-sync-token')||''))return Response.json({error:'기본 프로그램 인증에 실패했습니다.'},{status:403,headers:{'cache-control':'no-store'}});
    const memberId=new URL(request.url).searchParams.get('member_id');if(!memberId)return Response.json({error:'대상 회원을 확인해주세요.'},{status:400});
    const row=await database().prepare('SELECT updated_at FROM staff_accounts WHERE member_id=?').bind(memberId).first<{updated_at:string}>();
    return Response.json({account_version:row?.updated_at||''},{headers:{'cache-control':'no-store'}});
  }
  const session=await verifyStaffSession(request);if(!session)return Response.json({error:'운영진 인증이 필요합니다.'},{status:401,headers:{'cache-control':'no-store'}});
  const db=database();await db.prepare(staffAccountSchema).run();const rows=await db.prepare('SELECT member_id,staff_name,active,updated_at FROM staff_accounts ORDER BY staff_name').all();return Response.json({rows:rows.results||[]},{headers:{'cache-control':'no-store'}});
}

export async function PUT(request:Request){
  if(!await verifyMainSyncToken(request.headers.get('x-main-sync-token')||''))return Response.json({error:'기본 프로그램 인증에 실패했습니다.'},{status:403});
  const body=await request.json() as {member_id?:string;staff_name?:string;pin_salt?:string;pin_hash?:string;pin_iterations?:number;active?:boolean;pin_reset_base_version?:string};
  if(!body.member_id||!body.staff_name||!body.pin_salt||!body.pin_hash)return Response.json({error:'운영진 계정 정보를 확인해주세요.'},{status:400});
  if((await disposedMemberIds()).has(body.member_id))return Response.json({error:'개인정보가 폐기된 회원입니다.'},{status:410});
  const reset=Object.hasOwn(body,'pin_reset_base_version');
  if(reset&&(typeof body.pin_reset_base_version!=='string'||body.pin_reset_base_version.length>120))return Response.json({error:'비밀번호 변경 버전을 확인해주세요.'},{status:400});
  const db=database(),stamp=new Date().toISOString();await db.prepare(staffAccountSchema).run();
  const iterations=Number(body.pin_iterations||100000);
  if(!Number.isInteger(iterations)||iterations<1||iterations>100000)return Response.json({error:'운영진 PIN 암호화 설정을 확인해주세요.'},{status:400});
  const before=await db.prepare('SELECT member_id,staff_name,pin_salt,pin_hash,pin_iterations,active,updated_at,sync_pin_fingerprint FROM staff_accounts WHERE member_id=?').bind(body.member_id).first<Record<string,string|number>>(),active=body.active===false?0:1;
  const incoming=await staffPinFingerprint(body.pin_salt,body.pin_hash,iterations),actual=before?await staffPinFingerprint(String(before.pin_salt),String(before.pin_hash),Number(before.pin_iterations)):'';
  // An automatic resend is not password-reset intent. Only an explicit reset
  // based on the current server revision may replace an existing credential.
  // Lost-response retries are idempotent when the credential already matches.
  if(reset&&((before&&body.pin_reset_base_version!==String(before.updated_at)&&incoming!==actual)||(!before&&body.pin_reset_base_version!=='')))return Response.json({error:'웹에서 계정이 변경되었습니다. PC에서 새 비밀번호를 다시 저장해주세요.'},{status:409,headers:{'cache-control':'no-store'}});
  const keepWebPin=Boolean(before&&!reset),salt=keepWebPin?String(before!.pin_salt):body.pin_salt,hash=keepWebPin?String(before!.pin_hash):body.pin_hash,pinIterations=keepWebPin?Number(before!.pin_iterations):iterations,syncFingerprint=keepWebPin?(String(before!.sync_pin_fingerprint||'')||actual):incoming;
  const changed=!before||before.staff_name!==body.staff_name||before.pin_salt!==salt||before.pin_hash!==hash||Number(before.pin_iterations)!==pinIterations||Number(before.active)!==active,version=changed?nextStaffVersion(String(before?.updated_at||'')):String(before!.updated_at);
  const result=await db.prepare(`INSERT INTO staff_accounts(member_id,staff_name,pin_salt,pin_hash,pin_iterations,active,updated_at,sync_pin_fingerprint) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(member_id) DO UPDATE SET staff_name=excluded.staff_name,pin_salt=excluded.pin_salt,pin_hash=excluded.pin_hash,pin_iterations=excluded.pin_iterations,active=excluded.active,updated_at=excluded.updated_at,sync_pin_fingerprint=excluded.sync_pin_fingerprint WHERE staff_accounts.updated_at=? AND staff_accounts.pin_hash=? AND staff_accounts.sync_pin_fingerprint=?`)
    .bind(body.member_id,body.staff_name,salt,hash,pinIterations,active,version,syncFingerprint,String(before?.updated_at||''),String(before?.pin_hash||''),String(before?.sync_pin_fingerprint||'')).run();
  if(!result.meta.changes)return Response.json({error:'운영진 계정이 변경되었습니다. 다시 동기화해주세요.'},{status:409,headers:{'cache-control':'no-store'}});
  const auditAction=!before||(!Number(before.active)&&active)
    ?'운영진 계정 활성'
    :Number(before.active)&&!active
      ?'운영진 계정 비활성'
      :'운영진 계정 정보 변경';
  if(changed)await recordAudit(db,mainProgramActor,{action:auditAction,target:body.member_id,before:before?JSON.stringify({staff_name:before.staff_name,active:Number(before.active)}):'',after:JSON.stringify({staff_name:body.staff_name,active}),status:'completed',at:stamp});
  return Response.json({ok:true,account_version:version,credential_status:keepWebPin?'preserved':'updated'});
}

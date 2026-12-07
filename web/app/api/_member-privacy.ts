import {env} from 'cloudflare:workers';
import {readLatestSnapshotRecord,readSnapshotRecord} from './_snapshot-store';
import type {StaffSession} from './_staff-session';

type PrivacyRow={member_id:string;enabled:number;public_alias:string;alias_key:string;public_ref:string;password_salt:string;password_hash:string;revision:string;updated_at:string};
export type PublicPrivacy={member_id:string;public_alias:string;public_ref:string;unlocked:number};
const encoder=new TextEncoder();
const normal=(value:string)=>value.normalize('NFKC').trim().toLowerCase();
export class PrivacyError extends Error{constructor(message:string,public status=400){super(message)}}
export function privacyDb(){const db=(env as unknown as {DB:D1Database}).DB;return db.withSession('first-primary')}
const hex=(bytes:ArrayBuffer)=>[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
async function sessionHash(sid:string){return hex(await crypto.subtle.digest('SHA-256',encoder.encode(`privacy-session:${sid}`)))}
async function hashPassword(password:string,salt:string){const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:100000,salt:encoder.encode(salt)},key,256))}
function equalHash(a:string,b:string){let mismatch=a.length^b.length;for(let i=0;i<a.length;i++)mismatch|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return mismatch===0}

// Read fresh access policy, never the sensitive hashes, for each public response.
// Source attendance snapshots remain cached; Google is not involved in access checks.
export async function publicPrivacyMap(sid=''){
 const rows=await privacyDb().prepare(`SELECT p.member_id,p.public_alias,p.public_ref,
 CASE WHEN g.revision=p.revision AND g.expires_at>? THEN 1 ELSE 0 END unlocked
 FROM member_privacy p LEFT JOIN member_privacy_grants g ON g.member_id=p.member_id AND g.session_hash=? WHERE p.enabled=1`)
 .bind(Date.now(),await sessionHash(sid)).all<PublicPrivacy>();
 return new Map(rows.results.map(row=>[row.member_id,row]));
}
export async function privacyMember(memberId:string){
 if(!/^[A-Za-z0-9._:-]{1,200}$/.test(memberId))throw new PrivacyError('회원 정보가 올바르지 않습니다.');
 const snapshot=await readLatestSnapshotRecord('staff-month-v1:')||await readSnapshotRecord('staff-central-v1');
 const members=snapshot?JSON.parse(snapshot.body_json)?.sheets?.members||[]:[];
 const member=members.find((row:Record<string,string>)=>row.member_id===memberId&&row.is_deleted!=='1');
 if(!member)throw new PrivacyError('회원을 찾지 못했습니다.',404);
 return member as Record<string,string>;
}
export async function readPrivacySetting(memberId:string){
 await privacyMember(memberId);
 const row=await privacyDb().prepare('SELECT enabled,public_alias,revision,password_hash FROM member_privacy WHERE member_id=?').bind(memberId).first<PrivacyRow>();
 return {enabled:row?.enabled===1,public_alias:row?.public_alias||'',revision:row?.revision||'',has_password:Boolean(row?.password_hash)};
}
export async function savePrivacySetting(actor:StaffSession,input:Record<string,unknown>){
 const memberId=typeof input.member_id==='string'?input.member_id:'',member=await privacyMember(memberId);
 if(typeof input.enabled!=='boolean'||typeof input.public_alias!=='string'||typeof input.password!=='string'||typeof input.revision!=='string')throw new PrivacyError('설정값이 올바르지 않습니다.');
 const alias=input.public_alias.normalize('NFKC').trim(),password=input.password,enabled=input.enabled;
 if(alias.length>30||/[<>\u0000-\u001f\u007f]/.test(alias)||enabled&&alias.length<2)throw new PrivacyError('공개 별명은 특수 태그 없이 2~30자로 입력해 주세요.');
 const realName=normal(member.real_name||member.app_id||'');
 if(enabled&&realName.length>1&&normal(alias).includes(realName))throw new PrivacyError('실명과 다른 공개 별명을 입력해 주세요.');
 if(password&&(password.length<4||password.length>8))throw new PrivacyError('비밀번호는 4~8자로 입력해 주세요.');
 const db=privacyDb(),old=await db.prepare('SELECT * FROM member_privacy WHERE member_id=?').bind(memberId).first<PrivacyRow>();
 if((old?.revision||'')!==input.revision)throw new PrivacyError('다른 운영진이 설정을 변경했습니다. 다시 열어 확인해 주세요.',409);
 if(enabled&&!password&&!old?.password_hash)throw new PrivacyError('보호를 켜려면 비밀번호를 입력해 주세요.');
 const salt=password?crypto.randomUUID():old?.password_salt||'',hash=password?await hashPassword(password,salt):old?.password_hash||'';
 const revision=crypto.randomUUID(),stamp=new Date().toISOString();
 // Compare-and-swap and audit in one transaction. A lost reply can be safely retried;
 // it cannot overwrite a newer setting. No password material enters the audit log.
 const result=await db.batch([
 db.prepare(`INSERT INTO member_privacy(member_id,enabled,public_alias,alias_key,public_ref,password_salt,password_hash,revision,updated_at)
 SELECT ?,?,?,?,?,?,?,?,? WHERE ?='' OR EXISTS(SELECT 1 FROM member_privacy WHERE member_id=? AND revision=?)
 ON CONFLICT(member_id) DO UPDATE SET enabled=excluded.enabled,public_alias=excluded.public_alias,alias_key=excluded.alias_key,password_salt=excluded.password_salt,password_hash=excluded.password_hash,revision=excluded.revision,updated_at=excluded.updated_at WHERE member_privacy.revision=?`)
 .bind(memberId,enabled?1:0,alias,normal(alias),old?.public_ref||crypto.randomUUID(),salt,hash,revision,stamp,input.revision,memberId,input.revision,input.revision),
 db.prepare(`INSERT INTO operator_audit_logs(log_id,action_at,operator_id,operator_name,action_type,target,before_value,after_value,request_content,status)
 SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM member_privacy WHERE member_id=? AND revision=?)`)
 .bind(`LOG_${crypto.randomUUID()}`,stamp,actor.memberId,actor.name,'회원 프라이버시 변경',memberId,old?.enabled?'보호 ON':'보호 OFF',enabled?'보호 ON':'보호 OFF',password?'비밀번호 새로 설정':'공개 별명/보호 설정 변경','completed',memberId,revision)
 ]);
 if(!result[0].meta.changes)throw new PrivacyError('설정이 이미 변경되었습니다. 다시 열어 확인해 주세요.',409);
 return {enabled,public_alias:alias,revision,has_password:Boolean(hash)};
}
async function attempt(db:ReturnType<typeof privacyDb>,subject:string,limit:number){
 const secret=String((env as unknown as {VOTE_ADMIN_PIN?:string}).VOTE_ADMIN_PIN||'');
 if(!secret)throw new Error('Privacy authentication unavailable');
 const bucket=hex(await crypto.subtle.digest('SHA-256',encoder.encode(`privacy-attempt:${secret}:${subject}`))),now=Date.now(),cutoff=now-15*60_000;
 const row=await db.prepare(`INSERT INTO member_privacy_attempts(bucket,started_at,request_count) VALUES(?,?,1)
 ON CONFLICT(bucket) DO UPDATE SET started_at=CASE WHEN started_at<? THEN excluded.started_at ELSE started_at END,
 request_count=CASE WHEN started_at<? THEN 1 ELSE request_count+1 END RETURNING request_count`).bind(bucket,now,cutoff,cutoff).first<{request_count:number}>();
 return Boolean(row&&row.request_count<=limit);
}
export async function unlockPrivacy(request:Request,sid:string,input:Record<string,unknown>){
 const ref=input.access_ref,password=input.password;
 if(typeof ref!=='string'||!/^[a-f0-9-]{36}$/.test(ref)||typeof password!=='string'||password.length>128||!password)throw new PrivacyError('비밀번호를 확인해 주세요.',403);
 const db=privacyDb(),ip=request.headers.get('cf-connecting-ip')||'unknown';
 const allowed=await Promise.all([attempt(db,`ip:${ip}`,40),attempt(db,`session:${sid}`,12),attempt(db,`target:${ref}`,30)]);
 if(allowed.some(value=>!value))throw new PrivacyError('확인 시도가 너무 많습니다. 15분 후 다시 시도해 주세요.',429);
 const row=await db.prepare('SELECT * FROM member_privacy WHERE public_ref=? AND enabled=1').bind(ref).first<PrivacyRow>();
 const actual=await hashPassword(password,row?.password_salt||'unknown-private-profile');
 if(!row||!equalHash(actual,row.password_hash))throw new PrivacyError('비밀번호를 확인해 주세요.',403);
 const expires=Date.now()+30*60_000;
 const result=await db.prepare(`INSERT INTO member_privacy_grants(session_hash,member_id,revision,expires_at)
 SELECT ?,member_id,revision,? FROM member_privacy WHERE member_id=? AND enabled=1 AND revision=?
 ON CONFLICT(session_hash,member_id) DO UPDATE SET revision=excluded.revision,expires_at=excluded.expires_at`)
 .bind(await sessionHash(sid),expires,row.member_id,row.revision).run();
 if(!result.meta.changes)throw new PrivacyError('설정이 변경되었습니다. 다시 검색해 주세요.',409);
 await db.prepare('DELETE FROM member_privacy_grants WHERE expires_at<?').bind(Date.now()).run();
 await db.prepare('DELETE FROM member_privacy_attempts WHERE started_at<?').bind(Date.now()-86_400_000).run();
 return {ok:true,expires_at:expires};
}
export async function lockPrivacy(sid:string,ref:string){
 await privacyDb().prepare('DELETE FROM member_privacy_grants WHERE session_hash=? AND member_id IN (SELECT member_id FROM member_privacy WHERE public_ref=?)').bind(await sessionHash(sid),ref).run();
 return {ok:true};
}
export async function privacyInput(request:Request){
 // Bound the actual body, including requests without Content-Length.
 const reader=request.body?.getReader();if(!reader)throw new PrivacyError('입력값을 확인해 주세요.');
 const decoder=new TextDecoder();let text='',size=0;
 while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>4096){await reader.cancel();throw new PrivacyError('입력값이 너무 큽니다.',413)}text+=decoder.decode(chunk.value,{stream:true})}
 text+=decoder.decode();let value;try{value=JSON.parse(text)}catch{throw new PrivacyError('입력값을 확인해 주세요.')}
 if(!value||typeof value!=='object'||Array.isArray(value))throw new PrivacyError('입력값을 확인해 주세요.');return value as Record<string,unknown>;
}
export function privacyFailure(error:unknown){
 if(error instanceof PrivacyError)return Response.json({error:error.message},{status:error.status,headers:{'cache-control':'no-store'}});
 // Unique aliases must not silently select a different member.
 if(error&&typeof error==='object'&&'message' in error&&/UNIQUE constraint failed: member_privacy.alias_key/.test(String(error.message)))return Response.json({error:'이미 사용 중인 공개 별명입니다.'},{status:409,headers:{'cache-control':'no-store'}});
 return Response.json({error:'프라이버시 설정을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'},{status:503,headers:{'cache-control':'no-store'}});
}

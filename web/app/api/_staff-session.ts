import {env} from 'cloudflare:workers';
import{disposedMemberIds}from'./_remote-privacy';
import {staffAccountSchema} from '../../db/schema';

type RuntimeEnv={VOTE_ADMIN_PIN?:string;GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?:string};
export type StaffSession={memberId:string;name:string;accountVersion:string;exp:number;sid?:string};
export type StaffAccount={member_id:string;staff_name:string;pin_salt:string;pin_hash:string;pin_iterations:number;active:number;updated_at:string};
const encoder=new TextEncoder();
const sessionCache=new Map<string,{session:StaffSession;until:number}>();
let signingKeyPromise:Promise<CryptoKey>|null=null,mainSyncTokenPromise:Promise<string>|null=null;
const sessionCacheTtl=60_000,sessionCacheLimit=512;

function encode(value:Uint8Array){let raw='';for(const byte of value)raw+=String.fromCharCode(byte);return btoa(raw).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function decode(value:string){const normalized=value.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(value.length/4)*4,'=');return Uint8Array.from(atob(normalized),character=>character.charCodeAt(0))}
async function signingKey(){
  if(signingKeyPromise)return signingKeyPromise;
  const secret=String((env as unknown as RuntimeEnv).VOTE_ADMIN_PIN||'');
  if(!secret)throw new Error('운영진 인증 설정이 없습니다.');
  signingKeyPromise=crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']).catch(error=>{signingKeyPromise=null;throw error});
  return signingKeyPromise;
}
function remember(token:string,session:StaffSession){
  if(sessionCache.size>=sessionCacheLimit)sessionCache.delete(sessionCache.keys().next().value as string);
  sessionCache.set(token,{session,until:Math.min(session.exp,Date.now()+sessionCacheTtl)});
}

export async function createStaffSession(account:StaffAccount,remember=false){const lifetime=remember?7*24*60*60*1000:12*60*60*1000,payload:StaffSession={memberId:account.member_id,name:account.staff_name.trim(),accountVersion:account.updated_at,exp:Date.now()+lifetime,sid:crypto.randomUUID()},encoded=encode(encoder.encode(JSON.stringify(payload))),signature=encode(new Uint8Array(await crypto.subtle.sign('HMAC',await signingKey(),encoder.encode(encoded))));return `${encoded}.${signature}`}
class StaffSessionUnavailable extends Error {}
function sessionToken(request:Request){const cookie=request.headers.get('cookie')||'',value=cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('ddoraiming_staff_session='))?.slice('ddoraiming_staff_session='.length)||'';return decodeURIComponent(value)}
// Hash the signed payload so alternate base64 encodings of the signature cannot bypass revocation.
async function tokenHash(token:string){return hex(await crypto.subtle.digest('SHA-256',encoder.encode(token.split('.')[0])))}
function revocationStore(){
  const database=(env as unknown as {DB:D1Database}).DB;
  if(!database)throw new Error('Missing database');
  // Migration 0018 creates the table. Never share request-bound D1 initialization
  // promises across Workers requests: a canceled request can strand later auth.
  return database;
}
async function activeAccount(payload:StaffSession,token:string){try{const database=await revocationStore();return await database.prepare('SELECT member_id,staff_name,updated_at FROM staff_accounts WHERE member_id=? AND active=1 AND NOT EXISTS (SELECT 1 FROM staff_session_revocations WHERE token_hash=? AND expires_at>?)').bind(payload.memberId,await tokenHash(token),Date.now()).first<{member_id:string;staff_name:string;updated_at:string}>()}catch{throw new StaffSessionUnavailable('운영진 인증 확인이 잠시 지연되고 있습니다.')}}
export async function verifyStaffSession(request:Request,reportUnavailable=false){try{const token=sessionToken(request);if(!token)return null;const now=Date.now(),cached=sessionCache.get(token);let payload:StaffSession;if(cached&&cached.until>now&&cached.session.exp>now)payload=cached.session;else{if(cached)sessionCache.delete(token);const parts=token.split('.');if(parts.length!==2)return null;const valid=await crypto.subtle.verify('HMAC',await signingKey(),decode(parts[1]),encoder.encode(parts[0]));if(!valid)return null;payload=JSON.parse(new TextDecoder().decode(decode(parts[0]))) as StaffSession;if(!payload.memberId||!payload.name||!payload.accountVersion||!payload.exp||payload.exp<=now)return null;remember(token,payload)}const account=await activeAccount(payload,token);if(!account||(await disposedMemberIds()).has(payload.memberId)||account.staff_name!==payload.name||account.updated_at!==payload.accountVersion){sessionCache.delete(token);return null}return payload}catch(error){if(reportUnavailable&&error instanceof StaffSessionUnavailable)throw error;return null}}
export async function revokeStaffSession(request:Request){
  const session=await verifyStaffSession(request,true);
  if(!session)return;
  const token=sessionToken(request),database=await revocationStore();
  await database.prepare('INSERT INTO staff_session_revocations(token_hash,expires_at,revoked_at) VALUES(?,?,?) ON CONFLICT(token_hash) DO NOTHING').bind(await tokenHash(token),session.exp,Date.now()).run();
  sessionCache.delete(token);
}
export function staffSessionCookie(token:string,remember=true){const age=remember?7*24*60*60:12*60*60;return `ddoraiming_staff_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`}
export function clearStaffSessionCookie(){return 'ddoraiming_staff_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0'}
function hex(bytes:ArrayBuffer){return [...new Uint8Array(bytes)].map(value=>value.toString(16).padStart(2,'0')).join('')}
export async function findStaffAccount(name:string){
  const database=(env as unknown as {DB:D1Database}).DB;if(!database)return null;
  await database.prepare(staffAccountSchema).run();
  return database.prepare('SELECT * FROM staff_accounts WHERE staff_name=?').bind(name.trim()).first<StaffAccount>();
}
export async function authenticateStaff(account:StaffAccount|null,pin:string){
  if(!account||Number(account.active)!==1||typeof pin!=='string'||pin.length<1||pin.length>128)return null;
  const key=await crypto.subtle.importKey('raw',encoder.encode(pin),'PBKDF2',false,['deriveBits']);
  const iterations=Number(account.pin_iterations||100000);
  if(!Number.isInteger(iterations)||iterations<1||iterations>100000)return null;
  const derived=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode(account.pin_salt),iterations},key,256);
  const actual=hex(derived),expected=String(account.pin_hash||'');if(actual.length!==expected.length)return null;let mismatch=0;for(let i=0;i<actual.length;i++)mismatch|=actual.charCodeAt(i)^expected.charCodeAt(i);return mismatch===0?account:null;
}
export async function verifyMainSyncToken(token:string){
  if(!token)return false;
  if(!mainSyncTokenPromise)mainSyncTokenPromise=(async()=>{const secret=String((env as unknown as RuntimeEnv).GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY||'').replace(/\\n/g,'\n');if(!secret)return '';const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(secret)));return[...digest].map(value=>value.toString(16).padStart(2,'0')).join('')})().catch(error=>{mainSyncTokenPromise=null;throw error});
  const expected=await mainSyncTokenPromise;if(!expected||token.length!==expected.length)return false;
  let mismatch=0;for(let i=0;i<expected.length;i++)mismatch|=token.charCodeAt(i)^expected.charCodeAt(i);
  return mismatch===0;
}

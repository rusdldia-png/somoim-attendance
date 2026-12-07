import {env} from 'cloudflare:workers';

type RuntimeEnv={VOTE_ADMIN_PIN?:string};
type MemberSession={role:'member';sid:string;csrf:string;exp:number};
const encoder=new TextEncoder(),cookieName='ddoraiming_member_session';
const sessionCache=new Map<string,{session:MemberSession;until:number}>();
let keyPromise:Promise<CryptoKey>|null=null;
const sessionCacheTtl=60_000,sessionCacheLimit=1024;
function encode(value:Uint8Array){let raw='';for(const byte of value)raw+=String.fromCharCode(byte);return btoa(raw).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function decode(value:string){const normalized=value.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(value.length/4)*4,'=');return Uint8Array.from(atob(normalized),character=>character.charCodeAt(0))}
async function key(){if(keyPromise)return keyPromise;const secret=String((env as unknown as RuntimeEnv).VOTE_ADMIN_PIN||'');if(!secret)throw new Error('웹 세션 인증 설정이 없습니다.');keyPromise=crypto.subtle.importKey('raw',encoder.encode(`member-session:${secret}`),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']).catch(error=>{keyPromise=null;throw error});return keyPromise}
function cookie(request:Request){const raw=request.headers.get('cookie')||'',value=raw.split(';').map(x=>x.trim()).find(x=>x.startsWith(`${cookieName}=`))?.slice(cookieName.length+1)||'';return decodeURIComponent(value)}
function sameOrigin(request:Request){const origin=request.headers.get('origin');return Boolean(origin&&origin===new URL(request.url).origin)}
export async function createMemberSession(){const payload:MemberSession={role:'member',sid:crypto.randomUUID(),csrf:crypto.randomUUID(),exp:Date.now()+7*24*60*60*1000},encoded=encode(encoder.encode(JSON.stringify(payload))),signature=encode(new Uint8Array(await crypto.subtle.sign('HMAC',await key(),encoder.encode(encoded))));return{payload,token:`${encoded}.${signature}`}}
export function memberSessionCookie(token:string){return `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${7*24*60*60}`}
export async function verifyMemberSession(request:Request,write=false){try{const token=cookie(request);if(!token)return null;const now=Date.now(),cached=sessionCache.get(token);let payload:MemberSession;if(cached&&cached.until>now&&cached.session.exp>now)payload=cached.session;else{if(cached)sessionCache.delete(token);const parts=token.split('.');if(parts.length!==2)return null;const valid=await crypto.subtle.verify('HMAC',await key(),decode(parts[1]),encoder.encode(parts[0]));if(!valid)return null;payload=JSON.parse(new TextDecoder().decode(decode(parts[0]))) as MemberSession;if(payload.role!=='member'||!payload.sid||!payload.csrf||payload.exp<now)return null;if(sessionCache.size>=sessionCacheLimit)sessionCache.delete(sessionCache.keys().next().value as string);sessionCache.set(token,{session:payload,until:Math.min(payload.exp,now+sessionCacheTtl)})}if(write&&(!sameOrigin(request)||request.headers.get('x-member-csrf')!==payload.csrf))return null;return payload}catch{return null}}

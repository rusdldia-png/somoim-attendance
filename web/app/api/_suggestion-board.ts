import {env,waitUntil} from 'cloudflare:workers';
import {suggestionIdentity} from './_suggestions';
import {scheduleSuggestionSync} from './_suggestion-sync';
import type {StaffSession} from './_staff-session';

export class BoardError extends Error{constructor(message:string,public status=400){super(message)}}
export const boardDb=()=> (env as unknown as {DB:D1Database}).DB.withSession('first-primary');
type DB=ReturnType<typeof boardDb>;
type Post={suggestion_id:string;public_id:string;title:string;visibility:string;content:string;status:string;created_at:string;reply_count:number};
const encoder=new TextEncoder();
const hex=(bytes:ArrayBuffer)=>[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
const digest=async(value:string)=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const passwordHash=async(password:string,salt:string)=>{
 const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:100000,salt:encoder.encode(salt)},key,256));
};
function equal(a:string,b:string){let diff=a.length^b.length;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return diff===0}
export function postId(value:unknown){if(typeof value!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value))throw new BoardError('건의를 찾을 수 없습니다.',404);return value}
function text(value:unknown,min:number,max:number){if(typeof value!=='string')throw new BoardError('입력 내용을 확인해 주세요.');const result=value.replace(/\r\n?/g,'\n').trim();if(result.length<min||result.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result))throw new BoardError(`내용은 ${min}~${max.toLocaleString('ko-KR')}자로 입력해 주세요.`);return result}
function submissionKey(value:unknown){if(typeof value!=='string'||!/^[-a-zA-Z0-9_]{16,100}$/.test(value))throw new BoardError('전송 정보를 확인해 주세요.');return value}
export async function boardInput(request:Request){
 const reader=request.body?.getReader();if(!reader)throw new BoardError('입력 내용을 확인해 주세요.');let size=0,raw='';const decoder=new TextDecoder();
 while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>16384){await reader.cancel();throw new BoardError('입력 내용이 너무 큽니다.',413)}raw+=decoder.decode(part.value,{stream:true})}
 raw+=decoder.decode();let input;try{input=JSON.parse(raw)}catch{throw new BoardError('입력 내용을 확인해 주세요.')}
 if(!input||typeof input!=='object'||Array.isArray(input))throw new BoardError('입력 내용을 확인해 주세요.');return input as Record<string,unknown>;
}
async function attempt(db:DB,subject:string,limit:number,windowMs:number){
 const secret=String((env as unknown as {VOTE_ADMIN_PIN?:string}).VOTE_ADMIN_PIN||'');if(!secret)throw Error('Board limiter unavailable');
 const bucket=await digest(`board:${secret}:${subject}`),now=Date.now(),cutoff=now-windowMs;
 const result=await db.prepare(`INSERT INTO suggestion_board_attempts(bucket,started_at,request_count) VALUES(?,?,1)
 ON CONFLICT(bucket) DO UPDATE SET started_at=CASE WHEN started_at<? THEN excluded.started_at ELSE started_at END,
 request_count=CASE WHEN started_at<? THEN 1 ELSE request_count+1 END RETURNING request_count`).bind(bucket,now,cutoff,cutoff).first<{request_count:number}>();
 return Boolean(result&&result.request_count<=limit);
}
async function limits(db:DB,subjects:[string,number][],windowMs:number){
 const allowed=await Promise.all(subjects.map(([subject,limit])=>attempt(db,subject,limit,windowMs)));
 if(allowed.some(value=>!value))throw new BoardError(`시도가 너무 많습니다. ${Math.ceil(windowMs/60000)}분 후 다시 시도해 주세요.`,429);
 // Bound retention; no raw IP/session identifiers are stored.
 try{waitUntil(db.prepare('DELETE FROM suggestion_board_attempts WHERE started_at<?').bind(Date.now()-86_400_000).run().catch(()=>undefined))}catch{}
}
const fields=`p.suggestion_id,p.public_id,p.title,p.visibility,p.created_at,a.content,a.status,
 (SELECT COUNT(*) FROM suggestion_board_replies r WHERE r.suggestion_id=p.suggestion_id) reply_count`;
const summary=(row:Post,staff=false)=>({id:row.public_id,title:row.visibility==='public'?row.title:'비공개',visibility:row.visibility,status:row.status,created_at:row.created_at,reply_count:Number(row.reply_count),...(staff?{suggestion_id:row.suggestion_id}:{})});
export async function listBoard(db:DB,staff:boolean,cursor:string|null){
 let stamp='',id='';if(cursor){if(cursor.length>100)throw new BoardError('목록 위치를 확인해 주세요.');[stamp,id]=cursor.split('|');postId(id);if(!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(stamp))throw new BoardError('목록 위치를 확인해 주세요.')}
 // No private titles/content/passwords in any list, including staff. Read originals only in authorized detail requests.
 const rows=await db.prepare(`SELECT p.suggestion_id,p.public_id,p.visibility,p.created_at,a.status,
 CASE WHEN p.visibility='public' THEN p.title ELSE '비공개' END title,
 (SELECT COUNT(*) FROM suggestion_board_replies r WHERE r.suggestion_id=p.suggestion_id) reply_count
 FROM suggestion_board_posts p INDEXED BY suggestion_board_page CROSS JOIN anonymous_suggestions a ON a.suggestion_id=p.suggestion_id
 WHERE a.hidden=0 ${cursor?'AND (p.created_at,p.public_id)<(?,?)':''} ORDER BY p.created_at DESC,p.public_id DESC LIMIT 21`)
 .bind(...(cursor?[stamp,id]:[])).all<Post>();
 const page=rows.results.slice(0,20),last=page.at(-1);
 return {rows:page.map(row=>summary(row,staff)),next_cursor:rows.results.length>20&&last?`${last.created_at}|${last.public_id}`:null};
}
async function findPost(db:DB,id:string){const row=await db.prepare(`SELECT ${fields} FROM suggestion_board_posts p JOIN anonymous_suggestions a ON a.suggestion_id=p.suggestion_id WHERE p.public_id=? AND a.hidden=0`).bind(id).first<Post>();if(!row)throw new BoardError('건의를 찾을 수 없습니다.',404);return row}
async function detail(db:DB,row:Post,staff:boolean){
 const replies=await db.prepare('SELECT reply_id,content,created_at FROM suggestion_board_replies WHERE suggestion_id=? ORDER BY created_at,reply_id LIMIT 101').bind(row.suggestion_id).all<{reply_id:string;content:string;created_at:string}>();
 return {...summary(row,staff),title:row.title,content:row.content,replies:replies.results.map(reply=>({id:reply.reply_id,content:reply.content,created_at:reply.created_at,author:'운영진'}))};
}
export async function readBoard(db:DB,id:string,staff:boolean){const row=await findPost(db,id);if(!staff&&row.visibility!=='public')throw new BoardError('비공개 건의입니다. 비밀번호를 입력해 주세요.',403);return detail(db,row,staff)}
export async function unlockBoard(db:DB,request:Request,sid:string,input:Record<string,unknown>){
 const id=postId(input.id),password=typeof input.password==='string'?input.password:'';
 if(!password||password.length>64)throw new BoardError('비밀번호를 확인해 주세요.',403);
 const ip=request.headers.get('cf-connecting-ip')||'unknown';
 await limits(db,[[`unlock:ip:${ip}`,40],[`unlock:sid:${sid}`,12],[`unlock:post:${id}`,30]],15*60_000);
 const row=await findPost(db,id);
 if(row.visibility!=='private')return detail(db,row,false);
 const secret=await db.prepare('SELECT password_salt,password_hash FROM suggestion_board_posts WHERE public_id=?').bind(id).first<{password_salt:string;password_hash:string}>();
 if(!secret||!equal(await passwordHash(password,secret.password_salt),secret.password_hash))throw new BoardError('비밀번호를 확인해 주세요.',403);
 return detail(db,row,false);
}
export async function createBoard(db:DB,request:Request,sid:string,input:Record<string,unknown>){
 const title=text(input.title,2,80),content=text(input.content,2,2000),key=submissionKey(input.submission_key),visibility=input.visibility;
 if(visibility!=='public'&&visibility!=='private')throw new BoardError('공개 여부를 선택해 주세요.');
 const password=typeof input.password==='string'?input.password:'';
 if(visibility==='private'&&(password.length<4||password.length>32))throw new BoardError('비공개 비밀번호는 4~32자로 입력해 주세요.');
 const now=new Date().toISOString(),since=new Date(Date.now()-10*60_000).toISOString(),identity=await suggestionIdentity(sid,JSON.stringify([title,content,visibility]),key);
 const existing=()=>db.prepare(`SELECT p.public_id FROM suggestion_board_posts p JOIN anonymous_suggestions a ON a.suggestion_id=p.suggestion_id
 WHERE p.suggestion_id=? OR (p.suggestion_id>=? AND p.suggestion_id<? AND a.created_at>=?) ORDER BY a.created_at DESC LIMIT 1`).bind(identity.id,identity.lower,identity.upper,since).first<{public_id:string}>();
 const found=await existing();if(found)return {ok:true,id:found.public_id,duplicate:true};
 const ip=request.headers.get('cf-connecting-ip')||'unknown';await limits(db,[[`create:sid:${sid}`,5],[`create:ip:${ip}`,30]],60*60_000);
 const salt=visibility==='private'?crypto.randomUUID():'',hash=salt?await passwordHash(password,salt):'',id=crypto.randomUUID();
 // Atomic content + policy insertion; retries never change visibility/password or create duplicate threads.
 const results=await db.batch([
 db.prepare(`INSERT INTO anonymous_suggestions(suggestion_id,content,status,hidden,created_at,updated_at)
 SELECT ?,?,'new',0,?,? WHERE NOT EXISTS(SELECT 1 FROM anonymous_suggestions WHERE suggestion_id>=? AND suggestion_id<? AND created_at>=?) ON CONFLICT(suggestion_id) DO NOTHING`).bind(identity.id,content,now,now,identity.lower,identity.upper,since),
 db.prepare(`INSERT INTO suggestion_board_posts(suggestion_id,public_id,title,visibility,password_salt,password_hash,created_at)
 SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM anonymous_suggestions WHERE suggestion_id=?) ON CONFLICT(suggestion_id) DO NOTHING`).bind(identity.id,id,title,visibility,salt,hash,now,identity.id)
 ]);
 const saved=await existing();if(!saved)throw Error('Board transaction unavailable');if(results[0].meta.changes)scheduleSuggestionSync(db);
 return {ok:true,id:saved.public_id,duplicate:!results[0].meta.changes};
}
export async function replyBoard(db:DB,request:Request,actor:StaffSession,input:Record<string,unknown>){
 const id=postId(input.id),content=text(input.content,2,2000),key=submissionKey(input.submission_key),row=await findPost(db,id);
 const replyId=await digest(JSON.stringify(['reply',id,actor.memberId,key]));
 if(await db.prepare('SELECT reply_id FROM suggestion_board_replies WHERE reply_id=?').bind(replyId).first())return {ok:true,duplicate:true};
 if(Number(row.reply_count)>=100)throw new BoardError('답변은 글당 최대 100개까지 등록할 수 있습니다.');
 await limits(db,[[`reply:actor:${actor.memberId}`,60]],60*60_000);
 const now=new Date().toISOString();
 const result=await db.batch([
 db.prepare(`INSERT INTO suggestion_board_replies(reply_id,suggestion_id,content,operator_id,operator_name,created_at)
 SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM anonymous_suggestions WHERE suggestion_id=? AND hidden=0)
 AND (SELECT COUNT(*) FROM suggestion_board_replies WHERE suggestion_id=?)<100 ON CONFLICT(reply_id) DO NOTHING`).bind(replyId,row.suggestion_id,content,actor.memberId,actor.name,now,row.suggestion_id,row.suggestion_id),
 db.prepare(`INSERT INTO operator_audit_logs(log_id,action_at,operator_id,operator_name,action_type,target,before_value,after_value,request_content,status)
 SELECT ?,?,?,?,?,?,'','답변 등록','비밀번호와 비공개 본문은 기록하지 않음','completed' WHERE EXISTS(SELECT 1 FROM suggestion_board_replies WHERE reply_id=?) ON CONFLICT(log_id) DO NOTHING`).bind(`BOARD_REPLY_${replyId}`,now,actor.memberId,actor.name,'건의 게시판 답변',row.suggestion_id,replyId),
 db.prepare(`UPDATE anonymous_suggestions SET status='completed',updated_at=? WHERE suggestion_id=? AND hidden=0 AND EXISTS(SELECT 1 FROM suggestion_board_replies WHERE reply_id=?)`).bind(now,row.suggestion_id,replyId)
 ]);
 if(!result[0].meta.changes&&!await db.prepare('SELECT reply_id FROM suggestion_board_replies WHERE reply_id=?').bind(replyId).first())throw new BoardError('글이 변경되었습니다. 다시 열어 확인해 주세요.',409);
 if(result[0].meta.changes)scheduleSuggestionSync(db);
 return {ok:true,duplicate:!result[0].meta.changes};
}

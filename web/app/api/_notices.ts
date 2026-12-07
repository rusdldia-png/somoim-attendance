import {env} from 'cloudflare:workers';
import {noticeIdValid,type Notice} from '../notice-domain';
import type {StaffSession} from './_staff-session';

export function noticeDatabase(){const db=(env as unknown as {DB:D1Database}).DB;if(!db)throw new Error('공지 저장소가 연결되지 않았습니다.');return db;}
export const findNotice=(db:D1Database,id:string)=>db.prepare('SELECT id,title,content,created_at,updated_at,revision FROM notices WHERE id=?').bind(id).first<Notice>();
export async function listNotices(db:D1Database,cursor:string|null){
 let after:{created_at:string;id:string}|null=null;
 if(cursor){if(cursor.length>160)return null;try{after=JSON.parse(cursor)}catch{return null}
  if(!after||typeof after.created_at!=='string'||!/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(after.created_at)||!noticeIdValid(after.id))return null;
 }
 const query=db.prepare(`SELECT id,title,content,created_at,updated_at,revision FROM notices ${after?'WHERE created_at<? OR (created_at=? AND id<?)':''} ORDER BY created_at DESC,id DESC LIMIT 21`);
 const result=await (after?query.bind(after.created_at,after.created_at,after.id):query).all<Notice>(),rows=result.results.slice(0,20),last=rows.at(-1);
 return{rows,next_cursor:result.results.length>20&&last?JSON.stringify({created_at:last.created_at,id:last.id}):null};
}
export async function saveNotice(db:D1Database,session:StaffSession,next:Notice,before:Notice|null){
 const mutation=before
  ?db.prepare('UPDATE notices SET title=?,content=?,updated_at=?,revision=revision+1 WHERE id=? AND revision=?').bind(next.title,next.content,next.updated_at,next.id,before.revision)
  :db.prepare('INSERT INTO notices(id,title,content,created_at,updated_at,revision) VALUES(?,?,?,?,?,1) ON CONFLICT(id) DO NOTHING').bind(next.id,next.title,next.content,next.created_at,next.updated_at);
 // D1 batch is transactional: the notice and its complete edit record commit together.
 // changes() refers to the immediately preceding mutation, so retries/conflicts add no log.
 const audit=db.prepare(`INSERT INTO operator_audit_logs(log_id,action_at,operator_id,operator_name,action_type,target,before_value,after_value,request_content,status)
  SELECT ?,?,?,?,?,?,?,?,?,'completed' WHERE changes()=1`).bind(`LOG_${crypto.randomUUID()}`,next.updated_at,session.memberId,session.name,before?'공지사항 수정':'공지사항 등록',next.id,before?JSON.stringify({title:before.title,content:before.content}):'',JSON.stringify({title:next.title,content:next.content}),next.title);
 const result=await db.batch([mutation,audit]);
 return Number(result[0].meta.changes)===1;
}

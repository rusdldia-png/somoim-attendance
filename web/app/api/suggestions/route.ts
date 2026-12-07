import {env,waitUntil} from 'cloudflare:workers';
import {anonymousSuggestionSchema,operatorAuditLogSchema,operatorAuditLogStateSchema} from '../../../db/schema';
import {replaceSheet} from '../_central-sheet';
import {verifyStaffSession} from '../_staff-session';
import {verifyMemberSession} from '../_member-session';
import {enforceRateLimit} from '../_rate-limit';
import {recordAudit} from '../_audit';
import {normalizeSuggestion} from '../../suggestion-domain';
import {insertSuggestionOnce,recentSuggestionExists,suggestionIdentity,visibleSuggestionGroups} from '../_suggestions';

type Runtime={DB:D1Database};
const runtime=()=>env as unknown as Runtime;
let schemaReady:Promise<void>|null=null;

async function database(){
  const db=runtime().DB;
  if(!db)throw new Error('건의 저장소가 연결되지 않았습니다.');
  if(!schemaReady)schemaReady=db.batch([db.prepare(anonymousSuggestionSchema),db.prepare(operatorAuditLogSchema),db.prepare(operatorAuditLogStateSchema)]).then(()=>undefined).catch(error=>{schemaReady=null;throw error});
  await schemaReady;
  return db;
}

async function sync(db:D1Database){
  const [suggestions,logs]=await Promise.all([
    db.prepare('SELECT * FROM anonymous_suggestions ORDER BY created_at').all<Record<string,string|number>>(),
    db.prepare(`SELECT l.*,COALESCE(s.review_status,'new') review_status,COALESCE(s.deleted,0) deleted,s.updated_by,s.updated_at review_updated_at
      FROM operator_audit_logs l LEFT JOIN operator_audit_log_states s ON s.log_id=l.log_id ORDER BY l.action_at`).all<Record<string,string|number>>()
  ]);
  await replaceSheet('anonymous_suggestions',['suggestion_id','content','status','hidden','created_at','updated_at'],suggestions.results.map(x=>[String(x.suggestion_id),String(x.content),String(x.status),Number(x.hidden),String(x.created_at),String(x.updated_at)]));
  await replaceSheet('operator_audit_logs',['log_id','action_at','operator_id','operator_name','action_type','target','before_value','after_value','request_content','status','review_status','deleted','reviewed_by','reviewed_at'],logs.results.map(x=>[String(x.log_id),String(x.action_at),String(x.operator_id||''),String(x.operator_name),String(x.action_type),String(x.target||''),String(x.before_value||''),String(x.after_value||''),String(x.request_content||''),String(x.status),String(x.review_status),Number(x.deleted||0),String(x.updated_by||''),String(x.review_updated_at||'')]));
}

export async function GET(request:Request){
  try{
    const session=await verifyStaffSession(request);
    if(!session)return Response.json({error:'운영진 인증이 필요합니다.',rows:[]},{status:401,headers:{'cache-control':'no-store'}});
    const rows=await visibleSuggestionGroups(await database());
    return Response.json({rows},{headers:{'cache-control':'no-store'}});
  }catch{return Response.json({error:'익명 건의를 불러오지 못했습니다.',rows:[]},{status:503})}
}

export async function POST(request:Request){
  try{
    const member=await verifyMemberSession(request,true);
    if(!member)return Response.json({error:'웹 세션이 만료되었습니다. 새로고침 후 다시 시도해주세요.'},{status:401});
    const body=await request.json().catch(()=>null) as {content?:unknown;submission_key?:unknown}|null;
    if(!body||typeof body.content!=='string'||(body.submission_key!==undefined&&(typeof body.submission_key!=='string'||!/^[-a-zA-Z0-9_]{16,100}$/.test(body.submission_key))))return Response.json({error:'건의 내용을 확인해주세요.'},{status:400});
    const content=normalizeSuggestion(body.content);
    if(content.length<2||content.length>2000)return Response.json({error:'건의 내용은 2자 이상 2,000자 이하로 입력해주세요.'},{status:400});
    const db=await database(),now=new Date().toISOString(),since=new Date(Date.now()-10*60_000).toISOString(),identity=await suggestionIdentity(member.sid,content,typeof body.submission_key==='string'?body.submission_key:crypto.randomUUID());
    const success=(duplicate:boolean)=>Response.json({ok:true,duplicate},{headers:{'cache-control':'no-store'}});
    if(await recentSuggestionExists(db,identity,since))return success(true);
    if(!await enforceRateLimit(db,request,'suggestion',member.sid,5,60*60)){
      // Another concurrent request may have committed since the first lookup.
      if(await recentSuggestionExists(db,identity,since))return success(true);
      return Response.json({error:'건의 등록 횟수가 너무 많습니다. 잠시 후 다시 시도해주세요.'},{status:429});
    }
    const created=await insertSuggestionOnce(db,identity,content,now,since);
    // A mirror/scheduling failure after commit must not tell the user to submit again.
    if(created)try{waitUntil(sync(db).catch(()=>console.error('suggestion sheet sync failed')))}catch{console.error('suggestion sync scheduling failed')}
    return success(!created);
  }catch{return Response.json({error:'건의를 저장하지 못했습니다.'},{status:503})}
}

export async function PUT(request:Request){
  try{
    const session=await verifyStaffSession(request);
    if(!session)return Response.json({error:'운영진 접속 권한이 만료되었습니다. 다시 인증해주세요.'},{status:401});
    if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('x-staff-request')!=='1')return Response.json({error:'허용되지 않은 요청입니다.'},{status:403});
    const body=await request.json().catch(()=>null) as {suggestion_id?:unknown;suggestion_ids?:unknown;status?:unknown}|null;
    if(!body||typeof body.status!=='string'||(body.suggestion_ids!==undefined&&(!Array.isArray(body.suggestion_ids)||body.suggestion_ids.some(id=>typeof id!=='string'||!/^[-_a-zA-Z0-9]{1,180}$/.test(id))))||(body.suggestion_id!==undefined&&(typeof body.suggestion_id!=='string'||!/^[-_a-zA-Z0-9]{1,180}$/.test(body.suggestion_id))))return Response.json({error:'처리할 건의를 확인해주세요.'},{status:400});
    const status=body.status,ids=Array.isArray(body.suggestion_ids)?[...new Set(body.suggestion_ids as string[])]:typeof body.suggestion_id==='string'?[body.suggestion_id]:[];
    if(!['reviewing','completed','hidden'].includes(status))return Response.json({error:'처리 상태를 확인해주세요.'},{status:400});
    if(!ids.length||ids.length>300)return Response.json({error:'처리할 건의를 선택해주세요.'},{status:400});
    const db=await database(),placeholders=ids.map(()=>'?').join(','),found=await db.prepare(`SELECT * FROM anonymous_suggestions WHERE suggestion_id IN (${placeholders})`).bind(...ids).all<Record<string,string>>();
    if(!found.results.length)return Response.json({error:'건의를 찾지 못했습니다.'},{status:404});
    const now=new Date().toISOString(),hidden=status==='hidden'?1:0;
    await db.batch(found.results.map(before=>db.prepare('UPDATE anonymous_suggestions SET status=?,hidden=?,updated_at=? WHERE suggestion_id=?').bind(status==='hidden'?before.status:status,hidden,now,before.suggestion_id)));
    for(const before of found.results)await recordAudit(db,{id:session.memberId,name:session.name},{action:'익명 건의 처리',target:before.suggestion_id,before:before.status,after:status,content:before.content,status:'completed',at:now});
    waitUntil(sync(db).catch(error=>console.error('suggestion sheet sync failed',error)));
    return Response.json({ok:true,count:found.results.length});
  }catch{return Response.json({error:'건의 상태를 변경하지 못했습니다.'},{status:503})}
}

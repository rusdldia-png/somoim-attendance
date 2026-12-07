import {env,waitUntil} from 'cloudflare:workers';
import {queueRetentionSweep} from '../_remote-privacy';
import {operatorAuditLogSchema,operatorAuditLogStateSchema} from '../../../db/schema';
import {replaceSheet} from '../_central-sheet';
import {verifyStaffSession} from '../_staff-session';
import {attachRequestDetails} from './request-details';
import {staffHistoryCutoff,visibleStaffOperation} from '../../staff-history';

type Runtime={DB:D1Database};
const runtime=()=>env as unknown as Runtime;
let schemaReady:Promise<void>|null=null;

async function database(){
  const db=runtime().DB;
  if(!db)throw new Error('변경 기록 저장소가 연결되지 않았습니다.');
  if(!schemaReady)schemaReady=db.batch([db.prepare(operatorAuditLogSchema),db.prepare(operatorAuditLogStateSchema),db.prepare('CREATE INDEX IF NOT EXISTS idx_operator_audit_log_states_deleted ON operator_audit_log_states(deleted,review_status)')]).then(()=>undefined).catch(error=>{schemaReady=null;throw error});
  await schemaReady;
  return db;
}

async function syncLogs(db:D1Database){
  const logs=await db.prepare(`SELECT l.*,COALESCE(s.review_status,'new') review_status,COALESCE(s.deleted,0) deleted,s.updated_by,s.updated_at review_updated_at
    FROM operator_audit_logs l LEFT JOIN operator_audit_log_states s ON s.log_id=l.log_id ORDER BY l.action_at`).all<Record<string,string|number>>();
  await replaceSheet('operator_audit_logs',['log_id','action_at','operator_id','operator_name','action_type','target','before_value','after_value','request_content','status','review_status','deleted','reviewed_by','reviewed_at'],logs.results.map(x=>[String(x.log_id),String(x.action_at),String(x.operator_id||''),String(x.operator_name),String(x.action_type),String(x.target||''),String(x.before_value||''),String(x.after_value||''),String(x.request_content||''),String(x.status),String(x.review_status),Number(x.deleted||0),String(x.updated_by||''),String(x.review_updated_at||'')]));
}

export async function GET(request:Request){
  try{
    const session=await verifyStaffSession(request);
    if(!session)return Response.json({error:'운영진 인증이 필요합니다.'},{status:401,headers:{'cache-control':'no-store'}});
    queueRetentionSweep();
    const db=await database(),params=new URL(request.url).searchParams,month=String(params.get('month')||'');
    const validMonth=/^\d{4}-\d{2}$/.test(month);
    const rows=validMonth
      ? await db.prepare(`SELECT l.*,COALESCE(s.review_status,'new') review_status,COALESCE(s.deleted,0) deleted,s.updated_by,s.updated_at review_updated_at
          FROM operator_audit_logs l LEFT JOIN operator_audit_log_states s ON s.log_id=l.log_id
          WHERE substr(l.action_at,1,7)=? AND COALESCE(s.deleted,0)=0 ORDER BY l.action_at DESC LIMIT 500`).bind(month).all()
      : await db.prepare(`SELECT l.*,COALESCE(s.review_status,'new') review_status,COALESCE(s.deleted,0) deleted,s.updated_by,s.updated_at review_updated_at
          FROM operator_audit_logs l LEFT JOIN operator_audit_log_states s ON s.log_id=l.log_id
          WHERE COALESCE(s.deleted,0)=0 ORDER BY l.action_at DESC LIMIT 500`).all();
    const months=await db.prepare(`SELECT DISTINCT substr(action_at,1,7) month FROM operator_audit_logs
      WHERE length(action_at)>=7 ORDER BY month DESC`).all<{month:string}>();
    const cutoff=staffHistoryCutoff(),linked=await attachRequestDetails(db,rows.results||[]);
    return Response.json({rows:linked.filter(row=>visibleStaffOperation(row as unknown as Parameters<typeof visibleStaffOperation>[0],cutoff)),months:months.results.map(x=>x.month).filter(Boolean)},{headers:{'cache-control':'no-store'}});
  }catch(error){
    console.error('operator operations GET failed',error);
    return Response.json({error:'운영진 변경 기록을 불러오지 못했습니다.',rows:[],months:[]},{status:503});
  }
}

export async function PUT(request:Request){
  try{
    const session=await verifyStaffSession(request);
    if(!session)return Response.json({error:'운영진 접속 권한이 만료되었습니다. 다시 인증해주세요.'},{status:401});
    const body=await request.json() as {log_id?:string;log_ids?:string[];action?:string},ids=Array.isArray(body.log_ids)?[...new Set(body.log_ids.filter(Boolean))]:body.log_id?[body.log_id]:[],action=String(body.action||'');
    if(!ids.length||ids.length>500||!['checked','read','delete'].includes(action))return Response.json({error:'처리할 기록과 상태를 확인해주세요.'},{status:400});
    const db=await database();
    const now=new Date().toISOString(),reviewStatus=action==='delete'?'read':action,deleted=action==='delete'?1:0;
    await db.batch(ids.map(id=>db.prepare(`INSERT INTO operator_audit_log_states(log_id,review_status,deleted,updated_by,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(log_id) DO UPDATE SET review_status=excluded.review_status,deleted=excluded.deleted,updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
      .bind(id,reviewStatus,deleted,session.name,now)));
    waitUntil(syncLogs(db).catch(error=>console.error('operator audit sheet sync failed',error)));
    return Response.json({ok:true,review_status:reviewStatus,deleted,count:ids.length});
  }catch(error){
    console.error('operator operations PUT failed',error);
    return Response.json({error:'변경 기록 상태를 저장하지 못했습니다.'},{status:503});
  }
}

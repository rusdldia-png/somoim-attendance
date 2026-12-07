import {operatorAuditLogSchema} from '../../db/schema';

export type AuditActor={id:string;name:string};
export type AuditEntry={action:string;target?:string;before?:string;after?:string;content?:string;status?:string;at?:string};
let schemaReady:Promise<void>|null=null;

async function ensureSchema(db:D1Database){
  if(!schemaReady)schemaReady=db.prepare(operatorAuditLogSchema).run().then(()=>undefined).catch(error=>{schemaReady=null;throw error});
  await schemaReady;
}
const safe=(value:unknown,max=1000)=>String(value??'').slice(0,max);

export async function recordAudit(db:D1Database,actor:AuditActor,entry:AuditEntry){
  await ensureSchema(db);
  await db.prepare(`INSERT INTO operator_audit_logs
    (log_id,action_at,operator_id,operator_name,action_type,target,before_value,after_value,request_content,status)
    VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .bind(`LOG_${crypto.randomUUID()}`,entry.at||new Date().toISOString(),safe(actor.id,200)||null,safe(actor.name,120)||'확인된 서버 작업',safe(entry.action,160),safe(entry.target,300),safe(entry.before),safe(entry.after),safe(entry.content,2000),safe(entry.status,40)||'completed').run();
}

export async function requestFingerprint(request:Request){
  const encoder=new TextEncoder(),ip=request.headers.get('cf-connecting-ip')||request.headers.get('x-real-ip')||'unknown',ua=request.headers.get('user-agent')||'unknown';
  const digest=await crypto.subtle.digest('SHA-256',encoder.encode(`${ip}\n${ua}`));
  return [...new Uint8Array(digest)].slice(0,10).map(x=>x.toString(16).padStart(2,'0')).join('');
}

export const mainProgramActor:AuditActor={id:'main-program',name:'메인 프로그램'};

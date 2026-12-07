import { env } from 'cloudflare:workers';
import{disposedMemberIds,queueRetentionSweep}from'../_remote-privacy';
import {changeRequestViewStateSchema,operatorAuditLogSchema} from '../../../db/schema';
import {replaceSheet} from '../_central-sheet';
import {verifyMainSyncToken,verifyStaffSession} from '../_staff-session';
import {verifyMemberSession} from '../_member-session';
import {mainProgramActor,recordAudit} from '../_audit';
import {staffHistoryCutoff} from '../../staff-history';

type DBEnv = { DB: D1Database; VOTE_ADMIN_PIN?:string };
const schema = `CREATE TABLE IF NOT EXISTS change_requests (
  id TEXT PRIMARY KEY, requester_key TEXT NOT NULL, requester_name TEXT NOT NULL,
  request_type TEXT NOT NULL, member_id TEXT NOT NULL, event_id TEXT,
  current_value TEXT, requested_value TEXT, reason TEXT NOT NULL,
  start_date TEXT, end_date TEXT, memo TEXT, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  staff_verified INTEGER NOT NULL DEFAULT 0
)`;
let schemaReady:Promise<void>|null=null;

async function ensureRequestColumns(database:D1Database) {
  const columns=await database.prepare('PRAGMA table_info(change_requests)').all<{name:string}>();
  if(!columns.results.some(column=>column.name==='request_group_id'))
    await database.prepare('ALTER TABLE change_requests ADD COLUMN request_group_id TEXT').run();
  if(!columns.results.some(column=>column.name==='staff_verified'))
    await database.prepare('ALTER TABLE change_requests ADD COLUMN staff_verified INTEGER NOT NULL DEFAULT 0').run();
}

async function db() {
  const database = (env as unknown as DBEnv).DB;
  if (!database) throw new Error('요청 저장소가 연결되지 않았습니다.');
  if(!schemaReady)schemaReady=(async()=>{await database.prepare(schema).run();await ensureRequestColumns(database);await database.prepare(operatorAuditLogSchema).run();await database.batch([database.prepare(changeRequestViewStateSchema),database.prepare('CREATE INDEX IF NOT EXISTS idx_change_request_view_states_hidden ON change_request_view_states(hidden)')])})().catch(error=>{schemaReady=null;throw error});
  await schemaReady;
  return database;
}

async function syncRequests(database:D1Database) {
  try {
    const result=await database.prepare('SELECT * FROM change_requests ORDER BY created_at').all<Record<string,string>>();
    await replaceSheet('change_requests',['id','request_group_id','requester_key','requester_name','request_type','member_id','event_id','current_value','requested_value','reason','start_date','end_date','memo','status','created_at','updated_at','staff_verified'],result.results.map(row=>[row.id,row.request_group_id||'',row.requester_key,row.requester_name,row.request_type,row.member_id,row.event_id||'',row.current_value||'',row.requested_value||'',row.reason||'',row.start_date||'',row.end_date||'',row.memo||'',row.status,row.created_at,row.updated_at,Number(row.staff_verified||0)]));
    return true;
  } catch(error) { console.error('change_requests sheet sync failed',error); return false; }
}

function groupStaffRequestRows(rows:Record<string,unknown>[]) {
  const grouped=new Map<string,Record<string,unknown>[]>();
  for(const row of rows){const key=String(row.request_group_id||row.id||'');if(!grouped.has(key))grouped.set(key,[]);grouped.get(key)!.push(row)}
  return [...grouped.entries()].map(([key,items])=>{const first=items[0],statuses=items.map(item=>String(item.status||'')),status=statuses.every(value=>value==='completed')?'completed':statuses.every(value=>value==='rejected')?'rejected':statuses.some(value=>value==='pending')?'pending':'conflict';return{...first,id:key,request_group_id:first.request_group_id||'',status,group_count:items.length,group_ids:items.map(item=>String(item.id||'')).filter(Boolean),group_member_ids:[...new Set(items.map(item=>String(item.member_id||'')).filter(Boolean))],group_event_ids:[...new Set(items.map(item=>String(item.event_id||'')).filter(Boolean))],group_requested_values:items.map(item=>String(item.requested_value||''))}})
}

export async function GET(request: Request) {
  try {
    const params=new URL(request.url).searchParams,key=params.get('requester_key')?.trim(),scope=params.get('scope'),eventId=params.get('event_id')?.trim(),pending=params.get('pending')==='1';
    const staff=await verifyStaffSession(request);
    const member=!staff?await verifyMemberSession(request):null;
    if((scope==='staff'||scope==='event')&&!staff)return Response.json({error:'운영진 인증이 필요합니다.',rows:[]},{status:401,headers:{'cache-control':'no-store'}});
    if(!scope&&!member&&!staff)return Response.json({error:'웹 세션이 만료되었습니다.',rows:[]},{status:401,headers:{'cache-control':'no-store'}});
    queueRetentionSweep();const database = await db();
    const result=scope==='staff'
      ? await database.prepare(`SELECT r.* FROM change_requests r LEFT JOIN change_request_view_states s ON s.request_id=r.id
          WHERE COALESCE(s.hidden,0)=0 AND (r.status NOT IN ('completed','rejected') OR r.created_at>=?)
          ${pending?"AND r.status NOT IN ('completed','rejected')":''} ORDER BY r.created_at DESC LIMIT 300`).bind(staffHistoryCutoff()).all()
      : scope==='event'&&eventId
        ? await database.prepare("SELECT * FROM change_requests WHERE event_id=? AND request_type='participant_add' AND status='pending' ORDER BY created_at DESC").bind(eventId).all()
        : member||staff
          ? await database.prepare('SELECT * FROM change_requests WHERE requester_key = ? ORDER BY created_at DESC LIMIT 100').bind(member?.sid||key||'').all()
          : {results:[]};
    const rows=Array.isArray(result.results)?result.results:[];
    return Response.json({ rows: scope==='staff'?groupStaffRequestRows(rows as Record<string,unknown>[]):rows },{headers:{'cache-control':'no-store'}});
  } catch (error) {
    console.error('change_requests GET failed', error);
    return Response.json({ error: '요청 내역을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.', rows: [] }, { status: 503 });
  }
}

export async function POST(request: Request) {
  try {
    const staffRequest=request.headers.get('x-staff-request')==='1';
    const verifiedStaff=staffRequest?await verifyStaffSession(request):null;
    if(!verifiedStaff)return Response.json({error:staffRequest?'운영진 접속 권한이 만료되었습니다. 다시 인증해주세요.':'운영진만 변경 요청을 등록할 수 있습니다.'},{status:staffRequest?401:403});
    const incoming = await request.json() as Record<string, string>&{requests?:Record<string,string>[]};
    const erased=await disposedMemberIds();if([incoming.member_id,...(incoming.requests||[]).map(r=>r.member_id)].some(id=>id&&erased.has(id)))return Response.json({error:'개인정보가 폐기된 회원입니다. PC에서 복귀 처리 후 요청해주세요.'},{status:410});
    if(Array.isArray(incoming.requests)) {
      const requests=incoming.requests;
      if(!incoming.reason||!requests.length||requests.length>200)
        return Response.json({error:'일괄 요청의 필수값을 확인해주세요.'},{status:400});
      if(requests.some(item=>!item.member_id||!item.event_id||!['attended','absent','unknown','excluded'].includes(item.requested_value)))
        return Response.json({error:'일괄 출석 요청 항목을 다시 확인해주세요.'},{status:400});
      const database=await db(),now=new Date().toISOString(),group=incoming.request_group_id||`REQGROUP_${crypto.randomUUID()}`;
      await database.batch(requests.map(item=>database.prepare(`INSERT INTO change_requests
        (id,request_group_id,requester_key,requester_name,request_type,member_id,event_id,current_value,requested_value,reason,memo,status,created_at,updated_at,staff_verified)
        VALUES(?,?,?,?,? ,?,?,?,?,?,?,'pending',?,?,?)`)
        .bind(`REQ_${crypto.randomUUID()}`,group,`staff:${verifiedStaff.memberId}`,verifiedStaff.name,'attendance',item.member_id,item.event_id,item.current_value||'unknown',item.requested_value,incoming.reason,incoming.memo||`일괄 출석 수정 ${requests.length}건`,now,now,1)));
      await recordAudit(database,{id:verifiedStaff.memberId,name:verifiedStaff.name},{action:'출석 변경 요청',target:group,before:'batch',after:`${requests.length}건`,content:incoming.reason,status:'pending',at:now});
      const synced=await syncRequests(database);
      return Response.json({ok:true,request_group_id:group,count:requests.length,central_sync:synced?'synced':'pending'});
    }
    const body = incoming;
    const type = body.request_type;
    if (!['attendance', 'exception', 'exception_release', 'withdrawal', 'participant_add','member_update','event_delete','event_add'].includes(type)) return Response.json({ error: '요청 종류가 올바르지 않습니다.' }, { status: 400 });
    if(type==='participant_add'&&!body.reason?.trim())body.reason='추가 참가 요청';
    if (!body.reason || (!['event_delete','event_add'].includes(type)&&!body.member_id)) return Response.json({ error: '필수 입력값을 확인해주세요.' }, { status: 400 });
    if (type === 'attendance' && (!body.event_id || !['attended', 'absent','unknown','excluded'].includes(body.requested_value))) return Response.json({ error: '모임과 요청 출석값을 확인해주세요.' }, { status: 400 });
    if (type === 'participant_add' && !body.event_id) return Response.json({ error: '추가할 모임을 확인해주세요.' }, { status: 400 });
    if (type === 'event_delete' && !body.event_id) return Response.json({ error: '삭제 요청할 모임을 확인해주세요.' }, { status: 400 });
    if(type==='event_add'){
      let value:Record<string,string>;try{value=JSON.parse(body.requested_value||'{}')}catch{return Response.json({error:'모임 정보를 확인해주세요.'},{status:400})}
      const date=String(value.event_date||''),time=String(value.event_time||''),place=String(value.place||'').trim();
      const parsed=new Date(date+'T00:00:00Z');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date||!place||place.length>200||(time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))||String(value.title||'').length>200||String(value.notes||'').length>5000)return Response.json({error:'날짜·시간·장소와 입력 길이를 확인해주세요.'},{status:400});
      body.event_id='STAFF_'+crypto.randomUUID();body.requested_value=JSON.stringify({event_date:date,event_time:time,place,title:String(value.title||'').trim(),notes:String(value.notes||'').trim()});
    }
    const database = await db();
    if(type==='participant_add'){
      const duplicate=await database.prepare("SELECT id FROM change_requests WHERE request_type='participant_add' AND event_id=? AND member_id=? AND status='pending' LIMIT 1").bind(body.event_id,body.member_id).first<{id:string}>();
      if(duplicate)return Response.json({error:'같은 모임과 회원의 추가 참가 요청이 이미 대기 중입니다.',id:duplicate.id},{status:409});
    }
    if(type==='event_delete'){
      const duplicate=await database.prepare("SELECT id FROM change_requests WHERE request_type='event_delete' AND event_id=? AND status='pending' LIMIT 1").bind(body.event_id).first<{id:string}>();
      if(duplicate)return Response.json({error:'이 모임의 삭제 요청이 이미 대기 중입니다.',id:duplicate.id},{status:409});
    }
    const now = new Date().toISOString(), id = `REQ_${crypto.randomUUID()}`;
    await database.prepare(`INSERT INTO change_requests
      (id, request_group_id, requester_key, requester_name, request_type, member_id, event_id, current_value, requested_value, reason, start_date, end_date, memo, status, created_at, updated_at, staff_verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`)
      .bind(id, body.request_group_id||null,`staff:${verifiedStaff.memberId}`,verifiedStaff.name, type, body.member_id||'', body.event_id || null, body.current_value || null, body.requested_value || null, body.reason, body.start_date || null, body.end_date || null, body.memo || null, now, now,1).run();
    const actionLabel=type==='attendance'?'출석 수정 요청':type==='exception'?'부상/예외 요청':type==='exception_release'?'부상/예외 해제 신청':type==='withdrawal'?'회원 탈퇴 요청':type==='member_update'?'회원 정보 수정 요청':type==='event_add'?'모임 추가 요청':type==='event_delete'?'모임 삭제 요청':'추가 참가 요청';
    await recordAudit(database,{id:verifiedStaff.memberId,name:verifiedStaff.name},{action:actionLabel,target:['event_delete','event_add'].includes(type)?body.event_id:body.member_id,before:body.current_value||'',after:body.requested_value||'',content:body.reason,status:'pending',at:now});
    const synced=await syncRequests(database);
    return Response.json({ ok: true, id, central_sync:synced?'synced':'pending' });
  } catch (error) {
    console.error('change_requests POST failed', error);
    return Response.json({ error: '요청을 저장하지 못했습니다. 잠시 후 다시 시도해주세요.' }, { status: 503 });
  }
}

export async function PUT(request:Request) {
  try {
    const runtime=env as unknown as DBEnv,session=await verifyStaffSession(request),main=await verifyMainSyncToken(request.headers.get('x-main-sync-token')||'');
    if(!session&&!main)return Response.json({error:'운영진 접속 권한이 만료되었습니다.'},{status:403});
    const body=await request.json() as Record<string,string>&{ids?:string[]},status=body.status,action=body.action;
    const ids=Array.isArray(body.ids)?[...new Set(body.ids.filter(Boolean))]:body.id?[body.id]:[];
    if(action==='delete'){
      if(!session)return Response.json({error:'운영진 접속 권한이 만료되었습니다.'},{status:403});
      if(!ids.length||ids.length>300)return Response.json({error:'삭제할 요청을 선택해주세요.'},{status:400});
      const database=await db(),now=new Date().toISOString();
      await database.batch(ids.map(id=>database.prepare(`INSERT INTO change_request_view_states(request_id,hidden,updated_by,updated_at) VALUES(?,1,?,?)
        ON CONFLICT(request_id) DO UPDATE SET hidden=1,updated_by=excluded.updated_by,updated_at=excluded.updated_at`).bind(id,session.name,now)));
      await recordAudit(database,{id:session.memberId,name:session.name},{action:'요청 내역 숨김',target:ids.join(','),after:`${ids.length}건`,status:'completed',at:now});
      return Response.json({ok:true,count:ids.length});
    }
    if(!['completed','rejected'].includes(status))return Response.json({error:'처리 상태를 확인해주세요.'},{status:400});
    if(!main)return Response.json({error:'승인과 반려는 메인 관리자 프로그램에서만 처리할 수 있습니다.'},{status:403});
    const database=await db(),now=new Date().toISOString();
    if(!ids.length)return Response.json({error:'처리할 요청을 선택해주세요.'},{status:400});
    const rows=await database.prepare(`SELECT id,request_group_id,request_type,status FROM change_requests WHERE id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all<{id:string;request_group_id?:string;request_type:string;status:string}>();
    await database.batch(ids.map(id=>database.prepare('UPDATE change_requests SET status=?,updated_at=? WHERE id=?').bind(status,now,id)));
    if(rows.results.length>1){const group=rows.results.find(row=>row.request_group_id)?.request_group_id||`batch:${ids[0]}`;await recordAudit(database,mainProgramActor,{action:status==='completed'?'요청 일괄 승인':'요청 일괄 반려',target:group,before:'pending',after:status,content:`${rows.results.length}건 · ${[...new Set(rows.results.map(row=>row.request_type))].join(',')}`,status:'completed',at:now})}else if(rows.results[0]){const row=rows.results[0];await recordAudit(database,mainProgramActor,{action:status==='completed'?'요청 승인':'요청 반려',target:row.id,before:row.status,after:status,content:row.request_type,status:'completed',at:now})}
    const synced=await syncRequests(database);
    return Response.json({ok:true,central_sync:synced?'synced':'pending'});
  } catch(error) {
    console.error('change_requests PUT failed',error);
    return Response.json({error:'요청 상태를 저장하지 못했습니다.'},{status:503});
  }
}

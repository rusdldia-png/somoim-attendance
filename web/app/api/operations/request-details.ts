import type {OperationRequest} from '../../operation-display';

// Read the original requests without changing either the requests or the audit log.
export async function attachRequestDetails(db:D1Database,rows:Record<string,unknown>[]){
 if(!rows.length)return rows;
 const columns=await db.prepare('PRAGMA table_info(change_requests)').all<{name:string}>();
 if(!columns.results.length)return rows;
 const hasGroups=columns.results.some(column=>column.name==='request_group_id');
 const linked=await db.prepare(`SELECT l.log_id,r.id,r.request_type,r.member_id,r.event_id,r.current_value,r.requested_value,r.reason,r.start_date,r.end_date,r.status,r.created_at
  FROM operator_audit_logs l JOIN change_requests r ON
    r.id=l.target
    ${hasGroups?`OR (r.request_group_id=l.target AND (
      (l.action_type='출석 변경 요청' AND r.created_at=l.action_at)
      OR (l.action_type IN ('요청 일괄 승인','요청 일괄 반려') AND r.updated_at=l.action_at)))`:''}
    OR (r.created_at=l.action_at AND r.requester_key='staff:'||l.operator_id
      AND (CASE WHEN r.request_type IN ('event_delete','event_add') THEN r.event_id ELSE r.member_id END)=l.target
      AND l.action_type=CASE r.request_type
        WHEN 'attendance' THEN '출석 수정 요청' WHEN 'exception' THEN '부상/예외 요청'
        WHEN 'exception_release' THEN '부상/예외 해제 신청' WHEN 'withdrawal' THEN '회원 탈퇴 요청'
        WHEN 'member_update' THEN '회원 정보 수정 요청' WHEN 'event_delete' THEN '모임 삭제 요청' WHEN 'event_add' THEN '모임 추가 요청'
        WHEN 'participant_add' THEN '추가 참가 요청' END)
  WHERE l.log_id IN (SELECT value FROM json_each(?)) ORDER BY r.created_at,r.id`)
  .bind(JSON.stringify(rows.map(row=>row.log_id))).all<OperationRequest&{log_id:string}>();
 const grouped=new Map<string,OperationRequest[]>();
 for(const {log_id,...request} of linked.results){const items=grouped.get(log_id)||[];items.push(request);grouped.set(log_id,items)}
 return rows.map(row=>{
  let requests=grouped.get(String(row.log_id))||[];
  const batch=String(row.action_type)==='출석 변경 요청'||/^요청 일괄 (승인|반려)$/.test(String(row.action_type));
  const expected=batch?Number(String(row.action_type)==='출석 변경 요청'?String(row.after_value).match(/^(\d+)건/)?.[1]:String(row.request_content).match(/^(\d+)건/)?.[1]):1;
  // Do not present an ambiguous match or a partly overwritten group as the original change.
  if(requests.length!==expected)requests=[];
  return {...row,requests};
 });
}

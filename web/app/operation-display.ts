export type OperationRequest={id:string;request_type:string;member_id:string;event_id?:string;current_value?:string;requested_value?:string;reason?:string;start_date?:string;end_date?:string;status?:string;created_at?:string};
export type Operation={log_id:string;action_at:string;operator_id?:string;operator_name:string;action_type:string;target:string;before_value:string;after_value:string;request_content:string;status:string;review_status:'new'|'checked'|'read';updated_by?:string;review_updated_at?:string;requests?:OperationRequest[]};

const values:Record<string,string>={attended:'출석',absent:'불참',unknown:'확인 필요',no_record:'확인 필요',excluded:'예외',not_applicable:'예외',exception:'예외',pending:'대기',completed:'처리 완료',rejected:'반려',active:'활동',inactive:'탈퇴',batch:'일괄 변경'};
export const operationValue=(value?:string)=>value?values[value]||value:'미기록';
export function operationRequestChange(row:OperationRequest){
 switch(row.request_type){
  case 'attendance':return `${operationValue(row.current_value)} → ${operationValue(row.requested_value)}`;
  case 'participant_add':return '해당 모임 참가자로 추가';
  case 'event_delete':return '모임 숨김 처리 · 참가자/출석/캡처 이력 보존';
  case 'event_add':{try{const event=JSON.parse(row.requested_value||'{}');return `모임 추가 · ${[event.event_date,event.event_time,event.place].filter(Boolean).join(' · ')}`}catch{return '모임 추가'}}
  case 'withdrawal':return '현재 회원 → 탈퇴 회원';
  case 'exception_release':return '적용 중 예외 해제';
  case 'exception':return `${row.reason||'예외'} · ${row.start_date||'시작일 미기록'} ~ ${row.end_date||'상시'}`;
  case 'member_update':{
   try{
    const changed=JSON.parse(row.requested_value||'{}');
    if(!changed||typeof changed!=='object'||Array.isArray(changed))return '변경 내용을 확인할 수 없습니다.';
    const labels:Record<string,string>={real_name:'실명',app_id:'아이디',aliases:'별칭',birthday:'생일',join_date:'가입일',phone_number:'전화번호',memo:'메모'};
    return Object.entries(changed).map(([key,value])=>`${labels[key]||key}: ${key==='phone_number'&&value?`***-${String(value).replace(/\D/g,'').slice(-4)}`:String(value??'')||'(비움)'}`).join(' · ')||'변경 항목 없음';
   }catch{return '변경 내용을 확인할 수 없습니다.'}
  }
  default:return [row.current_value,row.requested_value].some(Boolean)?`${operationValue(row.current_value)} → ${operationValue(row.requested_value)}`:'변경 내용 미기록';
 }
}
export function operationChange(row:Operation){
 if(row.requests?.length===1)return operationRequestChange(row.requests[0]);
 if(row.requests?.length){
  const counts=new Map<string,number>();
  for(const request of row.requests){const text=operationRequestChange(request);counts.set(text,(counts.get(text)||0)+1)}
  return [...counts].map(([text,count])=>`${text} ${count}건`).join(' · ');
 }
 return row.before_value||row.after_value?`${operationValue(row.before_value)} → ${operationValue(row.after_value)}`:'';
}

export function operationSummary(row:Operation){
 const compact=(text:string)=>{const line=text.replace(/\s+/g,' ').trim(),letters=Array.from(line);return letters.length>80?letters.slice(0,79).join('')+'…':line};
 if(/^공지사항 (등록|수정)$/.test(row.action_type)){
  const notice=(value:string):{title?:string;content?:string}=>{try{const parsed=JSON.parse(value);return parsed&&typeof parsed==='object'?parsed:{}}catch{return{}}};
  const before=notice(row.before_value),after=notice(row.after_value),title=after.title||row.request_content||before.title||'공지사항';
  const fields=[before.title!==undefined&&before.title!==after.title?'제목':'',before.content!==undefined&&before.content!==after.content?'본문':''].filter(Boolean);
  return compact(`${title} · ${row.action_type==='공지사항 등록'?'공지 등록':fields.length?fields.join('·')+' 수정':'공지 수정'}`);
 }
 const requests=row.requests||[],reason=requests.length?[...new Set(requests.map(r=>r.reason).filter(Boolean))].join(' · '):row.request_content;
 return compact([operationChange(row),reason].filter(Boolean).join(' · '))||'-';
}

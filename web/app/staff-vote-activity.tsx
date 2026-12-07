'use client';
import {useEffect,useState} from 'react';
import type {VoteWeek} from './viewer-domain';
type Report={checked_at:string;current_network_available:boolean;total_submissions:number;recorded_submissions:number;network_known_submissions:number;unobserved_submissions:number;flagged_network_count:number;limited:boolean;networks:{network_label:string;submissions:number;votes:number;session_count:number;max_session_submissions:number;peak_10min:number;first_at:string;last_at:string;reasons:string[];gyms:{name:string;votes:number}[]}[]};
const time=(value:string)=>new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
export default function StaffVoteActivity({weeks}:{weeks:VoteWeek[]}){
 const slots=weeks.flatMap(w=>w.slots),[vote,setVote]=useState(slots[0]?.vote_id||''),[refresh,setRefresh]=useState(0),[report,setReport]=useState<Report|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  if(!vote)return;
  const controller=new AbortController();setLoading(true);setError('');setReport(null);
  fetch(`/api/staff/vote-activity?vote_id=${encodeURIComponent(vote)}`,{credentials:'same-origin',cache:'no-store',headers:{'x-staff-request':'1'},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10_000)])}).then(async r=>{const body=await r.json();if(!r.ok)throw new Error(body.error||'확인 내역을 불러오지 못했습니다.');if(!controller.signal.aborted)setReport(body)}).catch(e=>{if(!controller.signal.aborted)setError(e.name==='TimeoutError'?'조회가 지연되고 있습니다. 다시 확인해주세요.':e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
  return()=>controller.abort();
 },[vote,refresh]);
 return <div className="vote-activity-content">
  <p>같은 와이파이·통신망을 여러 사람이 쓸 수 있습니다. 아래 표시는 도배 확정이 아닌 참고용이며, 표를 자동 차감하거나 차단하지 않습니다.</p>
  <div className="vote-activity-controls"><label>확인할 모임<select value={vote} onChange={e=>setVote(e.target.value)}>{slots.map(s=><option key={s.vote_id} value={s.vote_id}>{s.meeting_date} · {s.meeting_day==='WED'?'수요일':'토요일'}</option>)}</select></label><button type="button" disabled={loading||!vote} onClick={()=>setRefresh(x=>x+1)}>다시 확인</button></div>
  {loading&&<p role="status">반복 투표 내역 확인 중…</p>}{error&&<p role="alert" className="inline-error">{error}</p>}
  {report&&<><p className="vote-activity-coverage">{time(report.checked_at)} 기준 · 전체 {report.total_submissions}회 중 접속망 확인 {report.network_known_submissions}회</p>
   {!report.current_network_available&&<p className="vote-activity-warning">현재 연결에서는 신뢰할 수 있는 접속망 정보가 전달되지 않습니다. 이런 연결의 IP별 반복 투표는 확인할 수 없습니다.</p>}
   {(report.unobserved_submissions>0||report.recorded_submissions>report.network_known_submissions)&&<p className="vote-activity-warning">{report.total_submissions-report.network_known_submissions}회는 확인 불가입니다. 도입 전 투표, 기록 지연·누락, 30일 경과 또는 접속망 정보가 없는 경우입니다.</p>}
   {report.limited&&<p className="vote-activity-warning">내역이 많아 최근 약 2,000회만 확인했습니다. 표시 수치는 일부일 수 있습니다.</p>}
   {report.networks.length?<><p>반복 패턴 {report.flagged_network_count}개 접속망{report.flagged_network_count>20?' · 상위 20개 표시':''}</p><div className="vote-activity-list">{report.networks.map(n=><article key={n.network_label}>
    <div className="vote-activity-heading"><b>{n.network_label}</b><strong>{n.submissions}회 · {n.votes}표</strong></div><p>{n.reasons.join(' · ')}</p>
    <p>웹 세션 {n.session_count}개 · 한 세션 최대 {n.max_session_submissions}회 · 10분 내 최대 {n.peak_10min}회</p>
    <ul>{n.gyms.map(g=><li key={g.name}><span>{g.name}</span><b>{g.votes}표</b></li>)}</ul><small>{time(n.first_at)} ~ {time(n.last_at)}</small>
   </article>)}</div></>:<p className="vote-activity-empty">확인 가능한 기록에서 기준을 넘는 반복 패턴이 없습니다.</p>}</>}
  <p className="vote-activity-help">확인 기준: 같은 모임에서 접속망당 10분 내 5회, 누적 10회 또는 같은 웹 세션 5회 이상. 세션 수는 인원수가 아닙니다. IP 원문·회원 이름은 표시하지 않으며, 식별값은 모임별로 다르고 기록은 최대 30일 범위에서 조회합니다. 이 영역을 열거나 ‘다시 확인’을 누를 때만 조회합니다.</p>
 </div>;
}

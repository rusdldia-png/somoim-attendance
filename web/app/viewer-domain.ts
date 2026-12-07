import {CREW} from './crew-config.ts';
export type Member={member_id:string;real_name:string;app_id:string;aliases:string;status:string;birthday:string;join_date:string;memo:string;first14_status?:string;phone_number?:string};
export type Event={event_id:string;event_date:string;event_time:string;title:string;raw_place:string;canonical_place:string;source:string;participant_capture_status:string;is_deleted:string;applicant_count?:string;confirmed_count?:string;unresolved_count?:string;visible_profile_count?:string;web_unexposed_count?:string;participant_count_updated_at?:string};
export type Att={event_id:string;local_member_id:string;attendance_status:string;source:string;is_deleted:string};
export type Ex={exception_id:string;local_member_id:string;reason_code:string;reason_text:string;start_date:string;end_date:string;is_active:string;is_deleted:string;released_on?:string;release_reason?:string};
export type Profile={member_id:string;drive_file_id:string;representative:string;active:string;updated_at?:string};
export type PublicPerson={display_name:string;app_id:string;profile_thumb:string};
export type PublicAttendanceResult=PublicPerson&{month:string;access_ref?:string;privacy_locked?:boolean;new_member_notice?:string;exception_status?:{label:string;start_date:string;end_date:string};attendance_count?:number;meeting_count?:number;attendance_rate?:number;attended_events?:{date:string;place:string}[]};
export type RequestRow={id:string;request_group_id?:string;requester_name?:string;request_type:string;member_id:string;event_id?:string;current_value?:string;requested_value?:string;reason:string;status:string;created_at:string;staff_verified?:number|string;group_count?:number;group_ids?:string[];group_member_ids?:string[];group_event_ids?:string[];group_requested_values?:string[]};
export type RequestTarget={type:'attendance'|'exception'|'exception_release'|'withdrawal'|'participant_add'|'member_update'|'event_delete';m:Member;e?:Event;current?:string};
export type StaffSession={name:string};
export type VoteOption={option_id:string;vote_id:string;week_start:string;meeting_day:'WED'|'SAT';gym_name:string;canonical_place?:string;display_name?:string;recommended?:boolean;recommended_by?:string;sort_order:number;active:number;start_at:string;end_at:string;votes:number;rank:number};
export type StaffPick={staff_key?:string;staff_name:string;canonical_place:string;updated_at:string};
export type VoteSlot={vote_id:string;week_start:string;meeting_day:'WED'|'SAT';meeting_date:string;status?:string;options:VoteOption[];staff_picks?:StaffPick[];finalized_gym?:string;finalized_by?:string;finalized_at?:string;current_vote?:string;total_votes:number;submissions:number;start_at:string|null;end_at:string|null;open:boolean};
export type VoteWeek={key:'this'|'next'|'third'|'fourth';label:string;week_start:string;slots:VoteSlot[]};
export type VoteData={current_week:string;weeks:VoteWeek[];history?:VoteSlot[];error?:string};
export type ViewerMode='staff'|'member';
export type View='dashboard'|'vote'|'attendance'|'schedule'|'members'|'monthly'|'stats'|'targets'|'requests'|'self'|'suggestions'|'operations'|'notices';
export type CentralPayload={version?:string;synced_at?:string;checked_at?:string;statistics?:import('./overall-statistics').OverallStatistics;sheets:{members:Member[];events:Event[];attendance:Att[];exceptions:Ex[];profiles:Profile[]}};

export const seoulToday=()=>new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10);
export const memberName=(member?:Member)=>!member?'알 수 없음':member.real_name&&member.app_id&&member.real_name!==member.app_id?`${member.real_name} (${member.app_id})`:(member.real_name||member.app_id||member.member_id);
export const eventPlace=(event:Event)=>event.canonical_place||event.raw_place||'장소 미정';
export const attendanceMark=(status?:string)=>status==='attended'?'O':status==='absent'?'X':status==='excluded'?'-':'X';
export const attendanceStatusText=(status?:string)=>status==='attended'?'출석':status==='absent'?'불참':status==='excluded'?'예외':'확인 필요';
export const attendanceSourceText=(source:string)=>({legacy_excel:'기존 Excel',somoim_web:'소모임 웹수집',web_profile_match:'웹 프로필 자동 확인',final_screenshot:'최종 참가자 캡처',manual:'관리자 수동 입력',manual_override:'관리자 수동 수정',past_roster_resolution:'과거 명단 확인'} as Record<string,string>)[source]||'기타';
export const exceptionReasonText=(reason:string)=>({injury:'부상',business_trip:'출장',personal:'개인사정',new_member:'신규 유예',approved:'운영진 승인'} as Record<string,string>)[reason]||'기타 예외';
export const monthRange=(month:string)=>{const [year,monthNumber]=month.split('-').map(Number);return{start:`${month}-01`,end:new Date(Date.UTC(year,monthNumber,0)).toISOString().slice(0,10)}};
// Match the selected month's exception period without changing attendance totals.
export function injuryMemberIdsForMonth(rows:readonly Ex[],month:string){
 const {start,end}=monthRange(month);
 return new Set(rows.filter(row=>row.reason_code==='injury'&&row.is_active==='1'&&row.is_deleted!=='1'&&!row.released_on&&row.start_date<=end&&(!row.end_date||row.end_date>=start)).map(row=>row.local_member_id));
}
export const requiredAttendance=(month:string)=>month>=CREW.effectiveMonth?CREW.monthlyRequired:0;
export const compactPlaceLabel=(value:string)=>value
 .replace(/서울숲\s*클라이밍\s*(잠실|종로)/g,'서울숲 $1')
 .replace(/손상원\s*클라이밍\s*강남(?:점)?/g,'손짐강남')
 .replace(/클라이밍파크/g,'클팍').replace(/더클라임/g,'더클').replace(/클라이밍/g,'').replace(/\s+/g,' ').trim()||'장소 미정';
export function participantMemberCompare(a:Member,b:Member){const aJoin=(a.join_date||'').trim(),bJoin=(b.join_date||'').trim();if(Boolean(aJoin)!==Boolean(bJoin))return aJoin?-1:1;if(aJoin!==bJoin)return bJoin.localeCompare(aJoin);return (a.real_name||a.app_id||'').localeCompare(b.real_name||b.app_id||'','ko-KR')||a.member_id.localeCompare(b.member_id)}
export function eventChronologicalCompare(a:Event,b:Event){return(a.event_date||'').localeCompare(b.event_date||'')||(a.event_time||'').localeCompare(b.event_time||'')||(a.event_id||'').localeCompare(b.event_id||'')}

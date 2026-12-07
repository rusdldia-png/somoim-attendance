'use strict';

const crew=require('./crew_settings.cjs').load(require('./handover_bootstrap.cjs').projectRoot);
const SEOUL_TIME_ZONE='Asia/Seoul';
const exceptionReasonLabels={injury:'부상',business_trip:'출장',personal:'개인사정',admin_approval:'운영진 승인',other:'기타',legacy:'기존 예외'};

function now(){return new Date().toISOString()}
function seoulDate(){return new Date().toLocaleDateString('sv-SE',{timeZone:SEOUL_TIME_ZONE})}
function ymNow(){return seoulDate().slice(0,7)}
function monthBounds(yearMonth){
  if(!/^\d{4}-\d{2}$/.test(yearMonth))throw new Error('월 형식이 올바르지 않습니다.');
  const[year,month]=yearMonth.split('-').map(Number);
  if(month<1||month>12)throw new Error('월 형식이 올바르지 않습니다.');
  return{start:`${yearMonth}-01`,end:new Date(Date.UTC(year,month,0)).toISOString().slice(0,10)};
}
function requiredAttendance(yearMonth){return yearMonth>=crew.effective_month?crew.monthly_required:0}
function graceEnd(joinDate){if(!joinDate)return null;const date=new Date(`${joinDate}T00:00:00Z`);date.setUTCDate(date.getUTCDate()+13);return date.toISOString().slice(0,10)}
function isFinalMonth(yearMonth){return yearMonth<ymNow()||(yearMonth===ymNow()&&seoulDate()===monthBounds(yearMonth).end)}
function exceptionReasonLabel(row){const text=String(row?.reason_text||'').trim(),code=String(row?.reason_code||'other');return code==='other'&&text?text:(exceptionReasonLabels[code]||text||code||'기타')}
function exceptionEffectiveEnd(row){return String(row?.released_on||row?.end_date||'').trim()||null}
function exceptionDisplayState(row,today=seoulDate()){if(row.released_on)return'released';if(row.end_date&&row.end_date<today)return'ended';return'active'}

module.exports={SEOUL_TIME_ZONE,now,seoulDate,ymNow,monthBounds,requiredAttendance,graceEnd,isFinalMonth,exceptionReasonLabel,exceptionEffectiveEnd,exceptionDisplayState};

import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { createWorkbook } = require('./xlsx_writer.cjs');
const { monthlyRows } = require('./stage3_features.cjs');

const arg = name => { const i=process.argv.indexOf(name); return i>=0?process.argv[i+1]:null; };
const root=path.resolve(arg('--project-root')||path.join(import.meta.dirname,'..'));
const output=path.resolve(arg('--output')||path.join(root,'output','exports','크루_출석관리.xlsx'));
const db=new DatabaseSync(path.join(root,'data','attendance_stage3.sqlite'),{readOnly:true});
const sheets=[];
// 시트 정의만 모아 두고 마지막에 한 번에 .xlsx로 씁니다.
function addSheet(name,headers,rows,widths=[],decimalColumns=[],percentColumns=[]){sheets.push({name,headers,rows,widths,decimalColumns,percentColumns});}

const nameOf=m=>m.canonical_name||m.real_name||m.display_name||m.name||'이름 미확인';
const birthday=m=>m.birthday_month&&m.birthday_day?`${m.birthday_year?String(m.birthday_year).padStart(4,'0')+'-':''}${String(m.birthday_month).padStart(2,'0')}-${String(m.birthday_day).padStart(2,'0')}`:'';

const members=db.prepare(`SELECT m.*,
  (SELECT MAX(e.event_date) FROM attendance_records a JOIN events e ON e.event_id=a.event_id WHERE a.local_member_id=m.local_member_id AND a.attendance_status='attended') recent_attendance,
  (SELECT COUNT(DISTINCT a.event_id) FROM attendance_records a WHERE a.local_member_id=m.local_member_id AND a.attendance_status='attended') attended,
  (SELECT COUNT(DISTINCT a.event_id) FROM attendance_records a WHERE a.local_member_id=m.local_member_id AND a.attendance_status='absent') absent
  FROM members m WHERE merged_into IS NULL ORDER BY COALESCE(canonical_name,real_name,display_name,name)`).all();
addSheet('회원목록',['이름','실명','표시명','별칭','생일','가입일','상태','최근출석','전체출석횟수','전체출석률','출석미달 상시제외','메모'],members.map(m=>{const aliases=db.prepare('SELECT alias FROM member_aliases WHERE local_member_id=? ORDER BY alias').all(m.local_member_id).map(x=>x.alias).join(', '),den=Number(m.attended||0)+Number(m.absent||0);return[nameOf(m),m.real_name||'',m.display_name||'',aliases,birthday(m),m.join_date||'',m.activity_status,m.recent_attendance||'',Number(m.attended||0),den?Number(m.attended||0)/den:null,m.risk_warning_excluded?'예':'아니오',m.notes||''];}),[16,16,16,32,13,13,12,13,14,13,18,28],[],[9]);

const attendance=db.prepare(`SELECT e.event_date,COALESCE(e.canonical_place,e.raw_place,'') place,COALESCE(e.title,'') title,m.canonical_name,m.name,a.attendance_status,a.manual_override,a.source,a.modified_at,a.imported_at FROM attendance_records a JOIN events e ON e.event_id=a.event_id JOIN members m ON m.local_member_id=a.local_member_id WHERE m.merged_into IS NULL ORDER BY e.event_date,m.canonical_name`).all();
addSheet('출석현황',['날짜','장소','모임명','회원','출석상태','판정방식','수정시각'],attendance.map(a=>[a.event_date,a.place,a.title,a.canonical_name||a.name,{attended:'출석',absent:'불참',no_record:'확인 필요',excluded:'대상 제외'}[a.attendance_status]||a.attendance_status,a.manual_override?'수동확인':a.source==='legacy_excel'?'기존Excel':'자동',a.modified_at||a.imported_at]),[13,22,25,16,13,13,22]);

const events=db.prepare(`SELECT e.*,SUM(CASE WHEN a.attendance_status='attended' THEN 1 ELSE 0 END) participants FROM events e LEFT JOIN attendance_records a ON a.event_id=e.event_id GROUP BY e.event_id ORDER BY e.event_date`).all();
addSheet('모임목록',['날짜','시간','장소','모임명','참가자수','출처'],events.map(e=>[e.event_date,e.event_time||'',e.canonical_place||e.raw_place||'',e.title||'',Number(e.participants||0),e.source]),[13,10,22,28,12,15]);

const months=db.prepare("SELECT DISTINCT substr(event_date,1,7) ym FROM events ORDER BY ym").all().map(x=>x.ym);
const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'}),currentYm=today.slice(0,7);
const monthly=months.map(ym=>{const start=ym+'-01',[y,m]=ym.split('-').map(Number),end=new Date(Date.UTC(y,m,0)).toISOString().slice(0,10),rows=monthlyRows(db,ym),eligible=rows.filter(r=>!r.excluded),isFinal=ym<currentYm||(ym===currentYm&&today===end);const ev=Number(db.prepare('SELECT COUNT(*) n FROM events WHERE event_date BETWEEN ? AND ?').get(start,end).n),participants=Number(db.prepare(`SELECT COUNT(DISTINCT a.event_id||'|'||a.local_member_id) n FROM attendance_records a JOIN events e ON e.event_id=a.event_id WHERE e.event_date BETWEEN ? AND ? AND a.attendance_status='attended'`).get(start,end).n),r0=eligible.filter(r=>r.attended===0).length,r1=eligible.filter(r=>r.attended===1).length,normal=eligible.filter(r=>r.attended>=2).length,shortfall=isFinal?rows.filter(r=>r.risk&&!r.decision).length:'미확정',grace=rows.filter(r=>r.grace).length,exceptions=rows.filter(r=>r.decision?.decision==='exception').length,active=rows.filter(r=>r.activity_status==='active').length;return[ym,active,ev,participants,ev?participants/ev:0,r0,r1,normal,grace,shortfall,exceptions];});
addSheet('월간요약',['월','해당월활동회원','모임횟수','누적참여건수','모임당평균참가자','출석0회','출석1회','출석2회이상','신규회원유예','출석미달후보','예외처리'],monthly,[11,16,12,14,17,11,11,14,15,15,12],[4]);

const places=db.prepare(`SELECT COALESCE(canonical_place,raw_place,'미확인') place,COUNT(*) visits,SUM((SELECT COUNT(*) FROM attendance_records a WHERE a.event_id=e.event_id AND a.attendance_status='attended')) participants FROM events e GROUP BY COALESCE(canonical_place,raw_place,'미확인') ORDER BY visits DESC`).all();
addSheet('암장통계',['암장','방문횟수','누적참가자'],places.map(p=>[p.place,Number(p.visits),Number(p.participants||0)]),[24,13,14]);

const risks=db.prepare(`SELECT r.year_month,m.canonical_name,m.real_name,r.attended_count,r.result_status,r.reason,r.finalized_at,d.decision,d.exception_reason,d.decided_at FROM monthly_risk_snapshots r JOIN members m ON m.local_member_id=r.local_member_id LEFT JOIN monthly_attendance_decisions d ON d.year_month=r.year_month AND d.local_member_id=r.local_member_id WHERE m.merged_into IS NULL ORDER BY r.year_month,m.canonical_name`).all();
addSheet('출석미달',['월','이름','실명','출석횟수','결과','제외·예외 사유','사용자결정','결정일시','확정시각'],risks.map(r=>[r.year_month,r.canonical_name||'',r.real_name||'',r.attended_count,{risk:'출석 미달',shortfall:'출석 미달',normal:'정상',excluded:'판정 제외'}[r.result_status]||r.result_status,r.reason||r.exception_reason||'',{maintain:'유지',inactive:'탈퇴 처리',exception:'예외 처리'}[r.decision]||'',r.decided_at||'',r.finalized_at]),[11,16,16,11,13,28,13,22,22]);

const queue=db.prepare(`SELECT issue_type,target_id,event_id,occurred_at,details_json,status,resolved_at,resolution_json FROM review_queue ORDER BY occurred_at DESC`).all();
addSheet('확인필요',['문제종류','대상','모임','발생시각','내용','상태','처리시각','처리내용'],queue.map(r=>[r.issue_type,r.target_id||'',r.event_id||'',r.occurred_at,r.details_json||'',r.status,r.resolved_at||'',r.resolution_json||'']),[24,18,20,22,45,12,22,35]);

db.close();
await fs.mkdir(path.dirname(output),{recursive:true});
await fs.writeFile(output,createWorkbook(sheets));
console.log(JSON.stringify({output,sheets:7,members:members.length,attendance:attendance.length,events:events.length}));

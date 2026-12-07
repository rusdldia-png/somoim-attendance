import assert from'node:assert/strict';
import{attendanceMark,attendanceStatusText,compactPlaceLabel,eventChronologicalCompare,memberName,monthRange,requiredAttendance}from'../app/viewer-domain.ts';
import{addOptimisticVote,canonicalGymLabel,finalGymDisplay,gymDisplayKey,uniqueGymLabels}from'../app/gym-vote-client.ts';
import{affectedDeltaMonths,buildMonthSnapshot,mergeMonthSnapshot,mergeStaffSnapshot}from'../app/central-delta-domain.ts';

assert.deepEqual(monthRange('2028-02'),{start:'2028-02-01',end:'2028-02-29'});
const {CREW}=await import('../app/crew-config.ts');
assert.equal(requiredAttendance(CREW.effectiveMonth),CREW.monthlyRequired);
const [crewYear,crewMonth]=CREW.effectiveMonth.split('-').map(Number);
assert.equal(requiredAttendance(new Date(Date.UTC(crewYear,crewMonth-2,1)).toISOString().slice(0,7)),0);
assert.equal(attendanceMark('attended'),'O');
assert.equal(attendanceMark('absent'),'X');
assert.equal(attendanceMark('no_record'),'X');
assert.equal(attendanceStatusText('excluded'),'예외');
assert.equal(memberName({member_id:'M1',real_name:'이전담당자',app_id:'wooni'}),'이전담당자 (wooni)');
assert.equal(compactPlaceLabel('클라이밍파크 강남점'),'클팍 강남점');
assert.equal(canonicalGymLabel('손상원 을지로'),'손상원클라이밍 을지로점');
assert.equal(finalGymDisplay('손상원클라이밍 을지로점'),'손상원클라이밍 을지로');
assert.equal(gymDisplayKey('손상원클라이밍 을지로점'),gymDisplayKey('손상원 을지로'));
assert.deepEqual(uniqueGymLabels(['손상원 을지로','손상원클라이밍 을지로점']),['손상원클라이밍 을지로점']);
assert.equal(eventChronologicalCompare({event_id:'B',event_date:'2026-09-02',event_time:'19:00'},{event_id:'A',event_date:'2026-09-02',event_time:'18:00'}),1);

const vote={current_week:'2026-08-30',weeks:[{key:'this',label:'이번주',week_start:'2026-08-30',slots:[{vote_id:'V1',week_start:'2026-08-30',meeting_day:'WED',meeting_date:'2026-09-02',options:[],total_votes:0,submissions:0,start_at:null,end_at:null,open:true}]}]};
const updated=addOptimisticVote(vote,'V1','더클라임 강남');
assert.equal(updated.weeks[0].slots[0].options[0].votes,1);
assert.equal(updated.weeks[0].slots[0].options[0].rank,1);
assert.equal(updated.weeks[0].slots[0].total_votes,1);
assert.equal(vote.weeks[0].slots[0].total_votes,0);

const emptySnapshot={version:'1',synced_at:'',checked_at:'',source:'test',sheets:{members:[],events:[],attendance:[],exceptions:[],profiles:[]}};
const attendanceOnly=mergeStaffSnapshot(emptySnapshot,{members:[],events:[],attendance:[{event_id:'E1',local_member_id:'M1',attendance_status:'attended',is_deleted:'0'}],exceptions:[]},'2','2026-09-09T00:00:00Z');
assert.equal(buildMonthSnapshot(attendanceOnly,'2026-09','2','').sheets.attendance.length,0);
const eventAfterAttendance=mergeStaffSnapshot(attendanceOnly,{members:[],events:[{event_id:'E1',event_date:'2026-09-09',is_deleted:'0'}],attendance:[],exceptions:[]},'3','2026-09-09T00:00:01Z');
assert.equal(buildMonthSnapshot(eventAfterAttendance,'2026-09','3','').sheets.attendance[0].local_member_id,'M1');
assert.deepEqual([...affectedDeltaMonths(attendanceOnly,eventAfterAttendance,{members:[],events:[{event_id:'E1',event_date:'2026-09-09',is_deleted:'0'}],attendance:[],exceptions:[]})],['2026-09']);
assert.equal(buildMonthSnapshot(eventAfterAttendance,'2026-08','3','').sheets.attendance.length,0);
const memberBackfill=mergeStaffSnapshot(eventAfterAttendance,{members:[{member_id:'M1',real_name:'신규회원',status:'active',join_date:'2026-09-08'}],events:[],attendance:[],exceptions:[]},'4','2026-09-09T00:00:02Z');
assert.equal(buildMonthSnapshot(memberBackfill,'2026-09','4','').sheets.members[0].member_id,'M1');
const monthlyBackfill=mergeMonthSnapshot(emptySnapshot,'2026-09',{members:[{member_id:'M1',real_name:'신규회원',status:'active',join_date:'2026-09-08'}],events:[{event_id:'E1',event_date:'2026-09-09',is_deleted:'0'}],attendance:[{event_id:'E1',local_member_id:'M1',attendance_status:'attended',is_deleted:'0'}],exceptions:[]},'5','2026-09-09T00:00:03Z');
assert.equal(monthlyBackfill.sheets.members[0].member_id,'M1');
assert.equal(monthlyBackfill.sheets.attendance[0].attendance_status,'attended');

const withProfiles=mergeMonthSnapshot(monthlyBackfill,'2026-09',{profiles:[{profile_id:'P1',member_id:'M1',drive_file_id:'D1',representative:'1',active:'1'},{profile_id:'P2',member_id:'M2',drive_file_id:'D2',representative:'1',active:'1'}]},'6','');
assert.equal(withProfiles.sheets.profiles.length,2);
const changedProfile=mergeMonthSnapshot(withProfiles,'2026-09',{profiles:[{profile_id:'P1',member_id:'M1',drive_file_id:'D3',representative:'1',active:'1'}]},'7','');
assert.equal(changedProfile.sheets.profiles.find(p=>p.profile_id==='P1').drive_file_id,'D3');
assert.equal(changedProfile.sheets.profiles.find(p=>p.profile_id==='P2').drive_file_id,'D2');
assert.equal(changedProfile.sheets.attendance[0].attendance_status,'attended');
console.log(JSON.stringify({ok:true,checks:29,modules:['viewer-domain','gym-vote-client','central-delta-domain']},null,2));

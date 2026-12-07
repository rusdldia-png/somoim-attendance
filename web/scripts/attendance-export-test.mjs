import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {buildAttendanceExport} from '../app/api/_attendance-export.ts';

const output=process.argv[2]||'.attendance-export-test';
await mkdir(output,{recursive:true});
const sheets={
  members:[
    {member_id:'M2',real_name:'최근회원',app_id:'recent',status:'active',join_date:'2026-09-03'},
    {member_id:'M1',real_name:'기존회원',app_id:'member',status:'active',join_date:'2026-07-01'},
    {member_id:'M3',real_name:'탈퇴회원',app_id:'inactive',status:'inactive',join_date:'2026-01-01'}
  ],
  events:[
    {event_id:'E1',event_date:'2026-09-02',event_time:'19:00',canonical_place:'강남',is_deleted:'0',participant_capture_status:'finalized',applicant_count:'1',confirmed_count:'1',unresolved_count:'0'},
    {event_id:'E2',event_date:'2026-09-05',event_time:'15:00',canonical_place:'잠실',is_deleted:'0',participant_capture_status:'temporary'},
    {event_id:'A1',event_date:'2026-08-30',event_time:'15:00',canonical_place:'종로',is_deleted:'0',participant_capture_status:'finalized'}
  ],
  attendance:[
    {event_id:'E1',local_member_id:'M1',attendance_status:'attended',source:'manual_override'},
    {event_id:'E2',local_member_id:'M1',attendance_status:'excluded',source:'manual_override'},
    {event_id:'A1',local_member_id:'M1',attendance_status:'absent',source:'manual_override'}
  ]
};
for(const month of ['2026-08','2026-09']){const result=buildAttendanceExport(month,sheets);assert.equal(result.memberCount,month==='2026-09'?2:1);assert.equal(result.eventCount,month==='2026-09'?2:1);assert.deepEqual([...result.bytes.slice(0,4)],[80,75,3,4]);await writeFile(`${output}/크루_출석표_${month}.xlsx`,result.bytes)}
const modulePath=process.env.ARTIFACT_TOOL_MODULE;if(!modulePath)throw new Error('ARTIFACT_TOOL_MODULE is required');
const {FileBlob,SpreadsheetFile}=await import(modulePath),input=await FileBlob.load(`${output}/크루_출석표_2026-09.xlsx`),workbook=await SpreadsheetFile.importXlsx(input),inspection=await workbook.inspect({kind:'sheet,region',range:'A1:G3',maxChars:4000,tableMaxRows:4,tableMaxCols:8});
const text=inspection.ndjson||String(inspection);for(const value of ['2026-09 출석표','실명(아이디)','최근회원 (recent)','기존회원 (member)','09/02 19:00','강남'])assert.match(text,new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
assert.doesNotMatch(text,/예정/);
assert.match(text,/X/);
const preview=await workbook.render({sheetName:'2026-09 출석표',autoCrop:'all',scale:1,format:'png'});await writeFile(`${output}/attendance-export-preview.png`,new Uint8Array(await preview.arrayBuffer()));
console.log(JSON.stringify({status:'ok',files:2,memberCount:2,eventCount:2,inspection:text.slice(0,1200)}));

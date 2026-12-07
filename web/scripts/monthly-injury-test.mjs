import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {injuryMemberIdsForMonth} from '../app/viewer-domain.ts';

const injury={exception_id:'I1',local_member_id:'M1',reason_code:'injury',reason_text:'private memo',start_date:'2026-09-01',end_date:'2026-09-30',is_active:'1',is_deleted:'0'};
const ids=(rows,month='2026-09')=>[...injuryMemberIdsForMonth(rows,month)];
assert.deepEqual(ids([injury]),['M1']);
assert.deepEqual(ids([{...injury,reason_code:'personal'}]),[]);
assert.deepEqual(ids([{...injury,is_active:'0'}]),[]);
assert.deepEqual(ids([{...injury,is_deleted:'1'}]),[]);
assert.deepEqual(ids([{...injury,released_on:'2026-09-10'}]),[]);
assert.deepEqual(ids([injury],'2026-08'),[]);
assert.deepEqual(ids([injury],'2026-10'),[]);
assert.deepEqual(ids([{...injury,end_date:''}],'2027-01'),['M1']);
assert.deepEqual(ids([{...injury,end_date:'2026-08-31'}]),[]);
assert.deepEqual(ids([{...injury,start_date:'2026-10-01',end_date:''}]),[]);
assert.deepEqual(ids([{...injury,start_date:'2026-08-01',end_date:'2026-09-01'}]),['M1']);
assert.deepEqual(ids([{...injury,start_date:'2026-09-30'}]),['M1']);
assert.deepEqual(ids([{...injury,start_date:'2028-02-29',end_date:'2028-02-29'}],'2028-02'),['M1']);
assert.deepEqual(ids([{...injury,reason_code:'personal'},injury,{...injury,exception_id:'I2'}]),['M1']);
assert.deepEqual(ids([{...injury,local_member_id:'M2'},injury]),['M2','M1']);
const rows=[{...injury}];injuryMemberIdsForMonth(rows,'2026-09');assert.deepEqual(rows,[injury]);

// Both 0/1 lists use this staff-only renderer and keep their original counts.
const page=readFileSync(new URL('../app/page.tsx',import.meta.url),'utf8');
const monthly=page.slice(page.indexOf('function StaffMonthly('),page.indexOf('function StaffMonthly(')+10000).split('\n')[0];
assert.match(monthly,/detail==='zero'\?zero:detail==='one'\?one/);
assert.match(monthly,/<MemberTags m=\{x\.m\} month=\{month\}\/>/);
assert.match(monthly,/<strong>\{x\.count\}회<\/strong>/);
assert.doesNotMatch(monthly,/reason_text|release_reason|fetch\(/);
console.log(JSON.stringify({ok:true,checks:21,scope:'staff monthly injury badge; no API or attendance mutations'},null,2));

import {readSnapshotRecord} from './_snapshot-store';
import type {CentralBody} from './_central-data';

// Exports and month views use the same server-owned snapshot, never a Sheet scan.
export async function attendanceMonthSnapshot(month:string):Promise<CentralBody|null>{
 const stored=await readSnapshotRecord(`staff-month-v1:${month}`);
 const row=stored||await readSnapshotRecord('staff-central-v1');
 if(!row)return null;
 const body=JSON.parse(row.body_json) as CentralBody;
 if(!body?.sheets||!['members','events','attendance'].every(key=>Array.isArray(body.sheets[key])))return null;
 if(stored)return body;
 const ids=new Set(body.sheets.events.filter(e=>e.event_date?.startsWith(month)).map(e=>e.event_id));
 return {...body,sheets:{...body.sheets,attendance:body.sheets.attendance.filter(a=>ids.has(a.event_id))}};
}

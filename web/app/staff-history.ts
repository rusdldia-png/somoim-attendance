import {addMonths,kstDate} from './privacy-retention-domain';

// View retention only: never erase requests used by the PC sync or audit originals.
export function staffHistoryCutoff(at=new Date()){
 return new Date(addMonths(kstDate(at),-12)+'T00:00:00+09:00').toISOString();
}
export function visibleStaffOperation(row:{action_at:string;action_type:string;status:string;requests?:{status?:string;created_at?:string}[]},cutoff=staffHistoryCutoff()){
 if(row.action_at>=cutoff||!/(요청|신청)/.test(row.action_type))return true;
 if(row.requests?.length)return row.requests.some(r=>!['completed','rejected'].includes(r.status||'')||!r.created_at||r.created_at>=cutoff);
 // Unlinked or ambiguous legacy requests stay visible rather than losing pending work.
 return !['completed','rejected'].includes(row.status);
}

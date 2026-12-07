import {buildAttendanceExport} from '../../_attendance-export';
import {attendanceMonthSnapshot} from '../../_attendance-snapshot';
import {verifyStaffSession} from '../../_staff-session';
export async function GET(request:Request){
 try{
  const session=await verifyStaffSession(request);
  if(!session)return Response.json({error:'운영진 인증이 필요합니다.'},{status:401,headers:{'cache-control':'no-store'}});
  const month=new URL(request.url).searchParams.get('month')||'';
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return Response.json({error:'조회 월 형식이 올바르지 않습니다.'},{status:400,headers:{'cache-control':'no-store'}});
  const body=await attendanceMonthSnapshot(month);
  if(!body)return Response.json({error:'해당 월의 동기화 데이터가 아직 없습니다. 동기화 후 다시 다운로드해주세요.'},{status:503,headers:{'cache-control':'no-store'}});
  const workbook=buildAttendanceExport(month,body.sheets),filename=`크루_출석표_${month}.xlsx`;
  return new Response(workbook.bytes,{headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
 }catch(error){console.error('staff attendance export failed',error);return Response.json({error:'출석표를 생성하지 못했습니다. 잠시 후 다시 시도해주세요.'},{status:503,headers:{'cache-control':'no-store'}})}
}

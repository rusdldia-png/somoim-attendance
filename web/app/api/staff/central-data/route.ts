import {readStaffCentralData,type CentralBody} from '../../_central-data';
import{upsertSnapshotRecord}from'../../_snapshot-store';

import {verifyStaffSession} from '../../_staff-session';
import {readStaffViewerSnapshot,projectStaffBody,withCurrentProfiles} from '../../_viewer-projection';
import {overallStatistics} from '../../../overall-statistics';

async function readMonthSnapshot(month:string){try{return await readStaffViewerSnapshot(`staff-month-v1:${month}`)}catch(error){console.error('staff month snapshot read failed',error);return null}}
async function saveMonthSnapshot(month:string,body:CentralBody){try{await upsertSnapshotRecord(`staff-month-v1:${month}`,body,{},body.synced_at)}catch(error){console.error('staff month snapshot save failed',error)}}

export async function GET(request:Request){
  let session;
  try{session=await verifyStaffSession(request,true)}catch{return Response.json({error:'접속 확인이 잠시 지연되고 있습니다. 다시 시도해주세요.'},{status:503,headers:{'cache-control':'no-store'}})}
  if(!session)return Response.json({error:'운영진 인증이 필요합니다.'},{status:401,headers:{'cache-control':'no-store'}});
  try{
    const url=new URL(request.url),refresh=url.searchParams.get('refresh')==='1',month=url.searchParams.get('month')||'',monthly=/^20\d{2}-(0[1-9]|1[0-2])$/.test(month);
    if(url.searchParams.get('summary')==='statistics'){
      const snapshot=!refresh?await readStaffViewerSnapshot('staff-central-v1',true):null;
      const body=snapshot||await withCurrentProfiles((await readStaffCentralData(refresh)).body);
      const statistics=overallStatistics(body.sheets),ids=new Set(statistics.memberRanks.map(row=>row.memberId));
      const sheets={members:(body.sheets.members||[]).filter(m=>ids.has(m.member_id)),profiles:(body.sheets.profiles||[]).filter(p=>ids.has(p.member_id)),events:[],attendance:[],exceptions:[]};
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({statistics,sheets}))))).map(n=>n.toString(16).padStart(2,'0')).join('');
      const dataKey=`${body.version}:statistics-v1:${digest}`,headers={'cache-control':'private, no-store','x-data-version':body.version,'x-data-key':dataKey};
      if(!refresh&&request.headers.get('x-known-data-key')===dataKey)return new Response(null,{status:304,headers});
      return Response.json({...body,staff_name:session.name,statistics,sheets},{headers});
    }
    const monthSnapshot=monthly?await readMonthSnapshot(month):null;
    if(monthSnapshot&&!refresh){const dataKey=`${monthSnapshot.version}:${month}:policy-v2:${new Date(Date.now()+9*3600000).toISOString().slice(0,10)}`,headers:Record<string,string>={'cache-control':'private, no-store','x-data-version':monthSnapshot.version,'x-data-key':dataKey,'x-refreshed-sheets':'','x-refresh-status':'snapshot'};if(request.headers.get('x-known-data-key')===dataKey)return new Response(null,{status:304,headers});return Response.json({...monthSnapshot,staff_name:session.name,checked_at:new Date().toISOString(),source:'server_snapshot_monthly'},{headers})}
    let result:{body:CentralBody;changed:string[]};
    try{result=await readStaffCentralData(refresh)}catch(error){if(monthSnapshot){const headers={'cache-control':'private, no-store','x-data-version':monthSnapshot.version,'x-data-key':`${monthSnapshot.version}:${month}:policy-v2:${new Date(Date.now()+9*3600000).toISOString().slice(0,10)}`,'x-refreshed-sheets':'','x-refresh-status':'snapshot-fallback'};return Response.json({...monthSnapshot,staff_name:session.name,checked_at:new Date().toISOString(),source:'server_snapshot_monthly_fallback'},{headers})}throw error}
    const body=await withCurrentProfiles(result.body),changed=result.changed;
    const dataKey=`${body.version}:${monthly?month:'full'}`,headers:Record<string,string>={'cache-control':'private, no-store','x-data-version':body.version,'x-data-key':dataKey,'x-refreshed-sheets':changed.join(',')};
    if(!refresh&&request.headers.get('x-known-data-key')===dataKey)return new Response(null,{status:304,headers});
    if(!monthly)return Response.json({...projectStaffBody(body),staff_name:session.name},{headers});
    const eventIds=new Set((body.sheets.events||[]).filter(event=>event.event_date?.startsWith(month)).map(event=>event.event_id));
    const monthlyBody={...body,source:'server_snapshot_monthly',sheets:{...body.sheets,attendance:(body.sheets.attendance||[]).filter(row=>eventIds.has(row.event_id))}};
    await saveMonthSnapshot(month,monthlyBody);
    return Response.json({...projectStaffBody(monthlyBody),staff_name:session.name},{headers});
  }catch(error){console.error('staff central-data GET failed',error);return Response.json({error:'중앙 데이터를 불러오지 못했습니다.'},{status:503,headers:{'cache-control':'no-store'}})}
}

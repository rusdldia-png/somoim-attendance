'use client';
import {useEffect,useRef,useState} from 'react';
export default function AttendanceDownload({month}:{month:string}){
 const running=useRef(false),fileUrl=useRef(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[ready,setReady]=useState<{url:string;name:string}|null>(null);
 useEffect(()=>()=>{if(fileUrl.current)URL.revokeObjectURL(fileUrl.current)},[]);
 async function download(){
  if(running.current)return;
  running.current=true;setBusy(true);setError('');setReady(null);
  if(fileUrl.current){URL.revokeObjectURL(fileUrl.current);fileUrl.current=''}
  try{
   const response=await fetch(`/api/staff/export-attendance?month=${encodeURIComponent(month)}`,{headers:{'x-staff-request':'1'},cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(!response.ok){const body=await response.json().catch(()=>({})) as {error?:string};throw new Error(body.error||'출석표를 다운로드하지 못했습니다.')}
   if(!response.headers.get('content-type')?.includes('spreadsheetml'))throw new Error('파일 응답을 확인하지 못했습니다. 다시 시도해주세요.');
   const blob=await response.blob(),url=URL.createObjectURL(blob),name=`크루_출석표_${month}.xlsx`,link=document.createElement('a');fileUrl.current=url;setReady({url,name});link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();
  }catch(error){setError(error instanceof Error&&['TimeoutError','AbortError'].includes(error.name)?'다운로드 연결이 지연되고 있습니다. 잠시 후 다시 시도해주세요.':error instanceof Error?error.message:'다운로드하지 못했습니다.')}
  finally{running.current=false;setBusy(false)}
 }
 return <div className="attendance-download"><button type="button" onClick={download} disabled={busy}>{busy?'파일 준비 중…':'Excel 다운로드'}</button>{ready?.name===`크루_출석표_${month}.xlsx`&&<p role="status">{month} 파일 준비 완료 · 자동 저장되지 않으면 <a href={ready.url} download={ready.name}>파일 저장</a></p>}{error&&<p role="alert">{error}</p>}</div>;
}

'use client';
import {useState,type FormEvent} from 'react';

export default function StaffPinChange({close,changed,unauthorized}:{close:()=>void;changed:()=>void;unauthorized:()=>void}){
 const [currentPin,setCurrentPin]=useState(''),[newPin,setNewPin]=useState(''),[confirmPin,setConfirmPin]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(event:FormEvent){
  event.preventDefault();setError('');
  if(newPin.length<4||newPin.length>128){setError('새 비밀번호는 4~128자로 입력해주세요.');return}
  if(newPin!==confirmPin){setError('새 비밀번호 확인이 일치하지 않습니다.');return}
  if(currentPin===newPin){setError('현재 비밀번호와 다른 새 비밀번호를 입력해주세요.');return}
  setBusy(true);
  try{
   const response=await fetch('/api/staff/change-pin',{method:'POST',headers:{'content-type':'application/json','x-staff-request':'1'},body:JSON.stringify({current_pin:currentPin,new_pin:newPin,confirm_pin:confirmPin}),cache:'no-store',signal:AbortSignal.timeout(15000)});
   const body=await response.json() as {ok?:boolean;error?:string};
   if(response.status===401){unauthorized();return}
   if(!response.ok||body.ok!==true){if(response.status===403)setCurrentPin('');setError(body.error||'비밀번호를 변경하지 못했습니다.');return}
   changed();
  }catch{setError('처리 결과를 확인하지 못했습니다. 연결을 확인한 후 새 비밀번호로 다시 로그인해 확인해주세요.')}
  finally{setBusy(false)}
 }
 return <div className="modal staff-pin-modal" role="dialog" aria-modal="true" aria-labelledby="staff-pin-title" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)close()}}><form className="card" onSubmit={submit}><div className="card-title"><h2 id="staff-pin-title">내 비밀번호 변경</h2><button type="button" aria-label="비밀번호 변경 닫기" disabled={busy} onClick={close}>×</button></div><p className="muted">새 비밀번호는 4~128자이며 영문 대소문자·숫자·특수문자·한글을 사용할 수 있습니다.</p><label>현재 비밀번호<input type="password" autoComplete="current-password" minLength={1} maxLength={128} value={currentPin} onChange={event=>setCurrentPin(event.target.value)} required disabled={busy}/></label><label>새 비밀번호<input type="password" autoComplete="new-password" minLength={4} maxLength={128} value={newPin} onChange={event=>setNewPin(event.target.value)} required disabled={busy}/></label><label>새 비밀번호 확인<input type="password" autoComplete="new-password" minLength={4} maxLength={128} value={confirmPin} onChange={event=>setConfirmPin(event.target.value)} required disabled={busy}/></label><p className="muted">기존 4자리 PIN은 현재 비밀번호에 입력하시면 됩니다. 변경하면 모든 기기의 운영진 로그인이 해제됩니다.</p>{error&&<p role="alert" className="inline-error">{error}</p>}<div className="staff-pin-actions"><button type="button" disabled={busy} onClick={close}>취소</button><button type="submit" className="submit" disabled={busy}>{busy?'변경 중…':'비밀번호 변경'}</button></div></form></div>;
}

'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {NOTICE_CONTENT_MAX,NOTICE_TITLE_MAX,type Notice} from './notice-domain';

type Draft={id:string;revision:number;title:string;content:string};
const stamp=(value:string)=>new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
async function result<T>(response:Response):Promise<T>{const data=await response.json() as {error?:string};if(!response.ok)throw new Error(data.error||'처리하지 못했습니다. 다시 시도해주세요.');return data as T;}

export default function Notices({staff,staffHeaders}:{staff:boolean;staffHeaders:()=>Record<string,string>}){
 const [rows,setRows]=useState<Notice[]>([]),[cursor,setCursor]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState(''),[draft,setDraft]=useState<Draft|null>(null),[saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');
 const mounted=useRef(true),loadingRef=useRef(false),savingRef=useRef(false);
 async function load(append=false){
  if(loadingRef.current)return;loadingRef.current=true;setLoading(true);setError('');
  try{const data=await result<{rows:Notice[];next_cursor:string|null}>(await fetch(`/api/notices${append&&cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`,{cache:'no-store',signal:AbortSignal.timeout(12000)}));if(mounted.current){setRows(old=>append?[...old,...data.rows.filter(row=>!old.some(item=>item.id===row.id))]:data.rows);setCursor(data.next_cursor)}}
  catch(reason){if(mounted.current)setError(reason instanceof Error?reason.message:'공지를 불러오지 못했습니다.')}
  finally{loadingRef.current=false;if(mounted.current)setLoading(false)}
 }
 useEffect(()=>{mounted.current=true;load();return()=>{mounted.current=false}},[]);
 function compose(row?:Notice){setDraft(row?{id:row.id,revision:row.revision,title:row.title,content:row.content}:{id:crypto.randomUUID(),revision:0,title:'',content:''});setSaveError('');setMessage('');}
 async function save(event:FormEvent){
  event.preventDefault();if(!draft||savingRef.current)return;savingRef.current=true;setSaving(true);setSaveError('');
  try{const data=await result<{row:Notice}>(await fetch('/api/notices',{method:draft.revision?'PUT':'POST',headers:{...staffHeaders(),'content-type':'application/json'},body:JSON.stringify(draft),signal:AbortSignal.timeout(15000)}));if(mounted.current){setRows(old=>[data.row,...old.filter(row=>row.id!==data.row.id)].sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id)));setMessage(draft.revision?'공지를 수정했습니다.':'공지를 등록했습니다.');setDraft(null)}}
  catch(reason){if(mounted.current)setSaveError(reason instanceof Error?reason.message:'공지를 저장하지 못했습니다.')}
  finally{savingRef.current=false;if(mounted.current)setSaving(false)}
 }
 return <>
  <div className="page-title notice-heading"><h1>공지사항</h1><div className="notice-actions"><button type="button" onClick={()=>load()} disabled={loading||saving}>새로고침</button>{staff&&!draft&&<button type="button" className="submit" onClick={()=>compose()}>공지 작성</button>}</div></div>
  {staff&&draft&&<form className="card notice-editor" onSubmit={save}>
   <h2>{draft.revision?'공지 수정':'공지 작성'}</h2>
   <label htmlFor="notice-title">제목</label><input id="notice-title" value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})} maxLength={NOTICE_TITLE_MAX} required disabled={saving}/>
   <label htmlFor="notice-content">내용</label><textarea id="notice-content" value={draft.content} onChange={e=>setDraft({...draft,content:e.target.value})} maxLength={NOTICE_CONTENT_MAX} rows={8} required disabled={saving}/>
   <p className="muted notice-publish-note">저장하면 일반회원에게 공개됩니다.</p>
   {saveError&&<p className="inline-error" role="alert">{saveError}</p>}
   <div className="notice-actions"><button type="submit" className="submit" disabled={saving||!draft.title.trim()||!draft.content.trim()}>{saving?'저장 중…':'저장'}</button><button type="button" disabled={saving} onClick={()=>{setDraft(null);setSaveError('')}}>취소</button></div>
  </form>}
  {message&&<p className="success" role="status">{message}</p>}
  {error&&<div className="inline-error" role="alert"><span>{error}</span><button type="button" disabled={loading} onClick={()=>load()}>다시 시도</button></div>}
  {loading&&!rows.length?<p className="empty" role="status">공지를 불러오는 중…</p>:!rows.length&&!error?<section className="card"><p className="empty">등록된 공지가 없습니다.</p></section>:null}
  <div className="notice-list">{rows.map(row=><article className="card notice-item" key={row.id}><div className="notice-item-heading"><h2>{row.title}</h2>{staff&&<button type="button" disabled={saving||Boolean(draft)} onClick={()=>compose(row)} aria-label={`${row.title} 수정`}>수정</button>}</div><p className="notice-meta"><time dateTime={row.created_at}>등록 {stamp(row.created_at)}</time>{row.revision>1&&<time dateTime={row.updated_at}>수정 {stamp(row.updated_at)}</time>}</p><p className="notice-content">{row.content}</p></article>)}</div>
  {cursor&&<button className="notice-more" type="button" disabled={loading||saving} onClick={()=>load(true)}>{loading?'불러오는 중…':'이전 공지 더 보기'}</button>}
 </>;
}

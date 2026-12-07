import{type Row}from'./privacy-retention-domain';
const identityFields=new Set(['real_name','app_id','aliases','birthday','memo','phone_number','staff_name','operator_name','requester_name','current_value','requested_value','before_value','after_value','request_content','reason','reason_text','release_reason']);
const column=(n:number)=>{let out='';for(n++;n>0;n=Math.floor((n-1)/26))out=String.fromCharCode(65+(n-1)%26)+out;return out};
export function privacySheetEdits(name:string,values:unknown[][],ids:Set<string>){
 const headers=(values[0]||[]).map(String),edits:{range:string;values:string[][]}[]=[],next=values.map(row=>[...row]);
 for(let i=1;i<values.length;i++){
  const row:Row=Object.fromEntries(headers.map((h,j)=>[h,String(values[i][j]??'')])),id=row.member_id||row.local_member_id||row.staff_key||String(row.requester_key||'').replace(/^staff:/,'');
  const related=ids.has(id)||[row.member_id,row.local_member_id,row.staff_key,row.operator_id,row.requester_key,row.target].some(v=>v&&[...ids].some(id=>v===id||v===`staff:${id}`||v===`member:${id}`));if(!related)continue;
  let start=0;const flush=(end:number)=>{if(end>start&&values[i].slice(start,end).some(value=>String(value??'')!==''))edits.push({range:`'${name.replaceAll("'","''")}'!${column(start)}${i+1}:${column(end-1)}${i+1}`,values:[Array(end-start).fill('')]});start=end+1};
  for(let j=0;j<headers.length;j++){const h=headers[j],old=String(values[i][j]??'');if(old.startsWith('=')){if(identityFields.has(h))throw Error(`개인정보 셀의 수식 확인 필요: ${name}!${column(j)}${i+1}`);flush(j);continue}next[i][j]=''}flush(headers.length);
 }
 return{edits,next};
}

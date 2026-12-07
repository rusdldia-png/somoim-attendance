'use strict';
const editableTypes=new Set(['user_alias','web_request']);
const normalize=value=>String(value||'').trim().toLocaleLowerCase('ko-KR').replace(/[\s._\-·()]/g,'');
const invalid=()=>new Error('별칭 형식을 확인해 주세요. 쉼표로 구분한 이름 또는 정상 JSON 배열을 입력해 주세요.');
function parseAliasInput(value){
 let values;
 if(Array.isArray(value))values=value;
 else if(value==null||value==='')values=[];
 else if(typeof value==='string'){
  const text=value.trim();if(!text)return[];
  if(/^[\[{"]/.test(text)||/"\s*\]$/.test(text)){try{values=JSON.parse(text);}catch{throw invalid();}if(!Array.isArray(values))throw invalid();}
  else values=text.split(',');
 }else throw invalid();
 const seen=new Set(),result=[];
 for(const item of values){if(typeof item!=='string')throw invalid();const alias=item.trim();if(!alias)continue;if(/^\[\s*"|^"|"\s*\]$/.test(alias))throw invalid();const key=normalize(alias);if(key&&!seen.has(key)){seen.add(key);result.push(alias);}}
 return result;
}
function editableAliasRows(rows){return rows.filter(row=>editableTypes.has(row.alias_type));}
function aliasInputText(rows){const values=editableAliasRows(rows).map(row=>row.alias);return values.some(value=>value.includes(',')||/^[\[{"]/.test(value))?JSON.stringify(values):values.join(', ');}
// Caller holds the transaction and has created a full backup. Historical imported aliases remain intact.
function replaceEditableAliases(db,memberId,requested,identities,{type='user_alias',source='user_edit',stamp=new Date().toISOString()}={}){
 const current=db.prepare('SELECT * FROM member_aliases WHERE local_member_id=? ORDER BY alias_id').all(memberId),desired=new Map();
 for(const value of [...identities,...requested]){const alias=String(value||'').trim(),key=normalize(alias);if(key&&!desired.has(key))desired.set(key,alias);}
 const removed=editableAliasRows(current).filter(row=>!desired.has(row.alias_normalized)),added=[];
 for(const row of removed)db.prepare('DELETE FROM member_aliases WHERE alias_id=?').run(row.alias_id);
 const insert=db.prepare('INSERT INTO member_aliases(local_member_id,alias,alias_normalized,alias_type,source,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(local_member_id,alias_normalized) DO NOTHING');
 for(const [key,alias] of desired)if(insert.run(memberId,alias,key,type,source,stamp).changes)added.push(alias);
 if(removed.length||added.length)db.prepare('INSERT INTO review_audit(action_at,action_type,target_id,details_json) VALUES(?,?,?,?)').run(stamp,'update_member_aliases',memberId,JSON.stringify({source,removed_alias_rows:removed,added_aliases:added,preserved_historical_aliases:true}));
 return{removed,added};
}
module.exports={parseAliasInput,editableAliasRows,aliasInputText,replaceEditableAliases};

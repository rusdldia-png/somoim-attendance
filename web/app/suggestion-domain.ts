export type Suggestion={suggestion_id:string;content:string;status:string;hidden?:number;created_at:string;updated_at:string;suggestion_ids?:string[];duplicate_count?:number};
export const normalizeSuggestion=(content:string)=>content.replace(/\r\n?/g,'\n').trim();

// Presentation only: anonymous records cannot prove that the author is the same.
// Keep every original id, and only group identical text sent within two minutes.
export function groupSuggestions(rows:readonly Suggestion[]):Suggestion[]{
 const groups:Suggestion[]=[],latest=new Map<string,Suggestion>(),seen=new Set<string>();
 for(const row of [...rows].sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.suggestion_id.localeCompare(a.suggestion_id))){
  if(row.hidden||seen.has(row.suggestion_id))continue;
  seen.add(row.suggestion_id);
  const content=normalizeSuggestion(row.content),existing=latest.get(content),gap=existing?Date.parse(existing.created_at)-Date.parse(row.created_at):NaN;
  if(existing&&gap>=0&&gap<=120_000){
   existing.suggestion_ids!.push(row.suggestion_id);existing.duplicate_count=existing.suggestion_ids!.length;
   if(row.status==='new'||(row.status==='reviewing'&&existing.status!=='new'))existing.status=row.status;
   if(row.updated_at>existing.updated_at)existing.updated_at=row.updated_at;
  }else{
   const group={...row,suggestion_ids:[row.suggestion_id],duplicate_count:1};groups.push(group);latest.set(content,group);
  }
 }
 return groups;
}

// Synchronous guard prevents a second tap before React paints the disabled button.
export function createSuggestionSubmitGuard(){
 let active=false,draft='',key='';
 return {begin(content:string){if(active)return null;if(!key||draft!==content){draft=content;key=crypto.randomUUID()}active=true;return key},finish(){active=false}};
}

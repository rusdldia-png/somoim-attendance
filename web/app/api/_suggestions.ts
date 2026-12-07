import {groupSuggestions,type Suggestion} from '../suggestion-domain';

const hash=async(value:string)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('');

export async function suggestionIdentity(sessionId:string,content:string,submissionKey:string){
 // Per-content opaque key: no IP, name, raw session, or cross-content author id is saved.
 const prefix=`SUG_D1_${await hash(JSON.stringify([sessionId,content]))}_`;
 return{id:prefix+await hash(submissionKey),lower:prefix,upper:prefix.slice(0,-1)+'~'};
}

export async function recentSuggestionExists(db:D1Database,identity:Awaited<ReturnType<typeof suggestionIdentity>>,since:string){
 return Boolean(await db.prepare('SELECT suggestion_id FROM anonymous_suggestions WHERE suggestion_id=? OR (suggestion_id>=? AND suggestion_id<? AND created_at>=?) LIMIT 1').bind(identity.id,identity.lower,identity.upper,since).first());
}

export async function insertSuggestionOnce(db:D1Database,identity:Awaited<ReturnType<typeof suggestionIdentity>>,content:string,now:string,since:string){
 // One atomic SQLite statement handles parallel retries even across Worker instances.
 const result=await db.prepare(`INSERT INTO anonymous_suggestions(suggestion_id,content,status,hidden,created_at,updated_at)
  SELECT ?,?,'new',0,?,? WHERE NOT EXISTS(
    SELECT 1 FROM anonymous_suggestions WHERE suggestion_id>=? AND suggestion_id<? AND created_at>=?
  ) ON CONFLICT(suggestion_id) DO NOTHING`).bind(identity.id,content,now,now,identity.lower,identity.upper,since).run();
 return Number(result.meta.changes)>0;
}

export async function visibleSuggestionGroups(db:D1Database){
 const result=await db.prepare('SELECT suggestion_id,content,status,hidden,created_at,updated_at FROM anonymous_suggestions a WHERE hidden=0 AND NOT EXISTS(SELECT 1 FROM suggestion_board_posts p WHERE p.suggestion_id=a.suggestion_id) ORDER BY created_at DESC LIMIT 300').all<Suggestion>();
 return groupSuggestions(result.results||[]);
}

import {waitUntil} from 'cloudflare:workers';
import {replaceSheet} from './_central-sheet';

// Legacy main-program mirror. Passwords and board access credentials never enter it.
async function sync(db:Pick<D1Database,'prepare'>){
 const [suggestions,logs]=await Promise.all([
  db.prepare('SELECT * FROM anonymous_suggestions ORDER BY created_at').all<Record<string,string|number>>(),
  db.prepare(`SELECT l.*,COALESCE(s.review_status,'new') review_status,COALESCE(s.deleted,0) deleted,s.updated_by,s.updated_at review_updated_at
   FROM operator_audit_logs l LEFT JOIN operator_audit_log_states s ON s.log_id=l.log_id ORDER BY l.action_at`).all<Record<string,string|number>>()
 ]);
 await replaceSheet('anonymous_suggestions',['suggestion_id','content','status','hidden','created_at','updated_at'],suggestions.results.map(x=>[String(x.suggestion_id),String(x.content),String(x.status),Number(x.hidden),String(x.created_at),String(x.updated_at)]));
 await replaceSheet('operator_audit_logs',['log_id','action_at','operator_id','operator_name','action_type','target','before_value','after_value','request_content','status','review_status','deleted','reviewed_by','reviewed_at'],logs.results.map(x=>[String(x.log_id),String(x.action_at),String(x.operator_id||''),String(x.operator_name),String(x.action_type),String(x.target||''),String(x.before_value||''),String(x.after_value||''),String(x.request_content||''),String(x.status),String(x.review_status),Number(x.deleted||0),String(x.updated_by||''),String(x.review_updated_at||'')]));
}
export function scheduleSuggestionSync(db:Pick<D1Database,'prepare'>){
 // Commit acknowledgement is independent of Google availability.
 try{waitUntil(sync(db).catch(()=>console.error('suggestion sheet sync failed')))}catch{console.error('suggestion sync scheduling failed')}
}

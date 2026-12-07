import {env, waitUntil} from 'cloudflare:workers';

const encoder=new TextEncoder();
let keyPromise:Promise<CryptoKey>|null=null,cleanupAfter=0;
export const activityDays=30;
export function activityConfigured(){return String((env as unknown as {VOTE_MONITOR_SECRET?:string}).VOTE_MONITOR_SECRET||'').length>=32}
async function key(){
 if(!activityConfigured())throw new Error('Vote activity unavailable');
 if(!keyPromise)keyPromise=crypto.subtle.importKey('raw',encoder.encode((env as unknown as {VOTE_MONITOR_SECRET:string}).VOTE_MONITOR_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']).catch(error=>{keyPromise=null;throw error});
 return keyPromise;
}
// Only Cloudflare's visitor header, never client body/X-Forwarded-For/X-Real-IP.
// Cross-zone Worker requests can carry a shared sentinel; it is not a visitor IP.
export function visitorNetwork(request:Request){
 const raw=(request.headers.get('cf-connecting-ipv6')||request.headers.get('cf-connecting-ip')||'').trim().toLowerCase();
 if(!raw||raw.length>45||raw==='2a06:98c0:3600::103')return null;
 if(/^\d{1,3}(\.\d{1,3}){3}$/.test(raw))return raw.split('.').every(x=>Number(x)<=255)?raw.split('.').map(Number).join('.'):null;
 if(!/^[0-9a-f:]+$/.test(raw)||!raw.includes(':'))return null;
 try{const normalized=new URL(`http://[${raw}]/`).hostname;return normalized==='[2a06:98c0:3600::103]'?null:normalized}catch{return null}
}
async function tag(vote:string,kind:string,value:string){const bytes=await crypto.subtle.sign('HMAC',await key(),encoder.encode(JSON.stringify(['vote-activity-v1',vote,kind,value])));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('')}
export function recordVoteActivity(db:D1Database,request:Request,vote:string,group:string,actor:string,at:string){
 // Best-effort telemetry is outside the vote's awaited transaction/response.
 // A failed/slow monitor must neither reject a saved vote nor retry its write.
 if(!activityConfigured())return;
 const network=visitorNetwork(request);
 const task=(async()=>{
  const [networkTag,actorTag]=await Promise.all([network?tag(vote,'network',network):null,tag(vote,'session',actor)]);
  await db.prepare(`INSERT INTO gym_vote_activity_v1(submission_group_id,vote_id,network_tag,actor_tag,submitted_at)
   VALUES(?,?,?,?,?) ON CONFLICT(submission_group_id) DO NOTHING`).bind(group,vote,networkTag,actorTag,at).run();
  if(Date.now()>cleanupAfter){cleanupAfter=Date.now()+60*60*1000;await db.prepare('DELETE FROM gym_vote_activity_v1 WHERE submitted_at<?').bind(new Date(Date.now()-activityDays*86400000).toISOString()).run()}
 })().catch(()=>console.error('vote activity recording unavailable'));
 try{waitUntil(task)}catch{/* Never turn committed votes into failures. */}
}

export type ActivityRow={submission_group_id:string;network_tag:string|null;actor_tag:string;submitted_at:string;gym_name:string};
export function summarizeActivity(rows:ActivityRow[]){
 const groups=new Map<string,{network:string|null;actor:string;at:string;gyms:string[]}>();
 for(const row of rows){let group=groups.get(row.submission_group_id);if(!group){group={network:row.network_tag,actor:row.actor_tag,at:row.submitted_at,gyms:[]};groups.set(row.submission_group_id,group)}group.gyms.push(row.gym_name)}
 const networks=new Map<string,typeof groups>();
 for(const [id,group] of groups){if(!group.network)continue;let items=networks.get(group.network);if(!items){items=new Map();networks.set(group.network,items)}items.set(id,group)}
 const flagged=[...networks].map(([network,items])=>{
  const list=[...items.values()].sort((a,b)=>a.at.localeCompare(b.at)),sessions=new Map<string,number>(),gyms=new Map<string,number>();let peak=0,left=0;
  list.forEach((g,right)=>{sessions.set(g.actor,(sessions.get(g.actor)||0)+1);for(const gym of g.gyms)gyms.set(gym,(gyms.get(gym)||0)+1);while(Date.parse(g.at)-Date.parse(list[left].at)>10*60*1000)left++;peak=Math.max(peak,right-left+1)});
  const maxSession=Math.max(...sessions.values()),reasons:string[]=[];
  if(peak>=5)reasons.push('10분 안에 5회 이상');
  if(list.length>=10)reasons.push('같은 접속망에서 10회 이상');
  if(maxSession>=5)reasons.push('같은 웹 세션에서 5회 이상');
  return {network_label:`접속-${network.slice(0,12)}`,submissions:list.length,votes:list.reduce((n,g)=>n+g.gyms.length,0),session_count:sessions.size,max_session_submissions:maxSession,peak_10min:peak,first_at:list[0].at,last_at:list.at(-1)!.at,reasons,gyms:[...gyms].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([name,votes])=>({name,votes}))};
 }).filter(x=>x.reasons.length).sort((a,b)=>b.submissions-a.submissions);
 return {recorded_submissions:groups.size,network_known_submissions:[...groups.values()].filter(g=>g.network).length,flagged_network_count:flagged.length,networks:flagged.slice(0,20)};
}

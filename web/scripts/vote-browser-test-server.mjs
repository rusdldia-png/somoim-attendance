// Local-only QA surface. Actual route/auth/SQLite and actual React components;
// fictional data, no Google configuration, no production network access.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname,resolve} from 'node:path';
import ts from 'typescript';
import {voteTestRuntime} from './vote-test-runtime.mjs';
import {seedOperations} from './operations-test.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),require=createRequire(import.meta.url);
const viteRequire=createRequire(require.resolve('vite')),{rolldown}=await import(pathToFileURL(viteRequire.resolve('rolldown')).href);
const bundle=await rolldown({input:resolve(root,'scripts/vote-browser-entry.tsx'),platform:'browser',transform:{define:{'process.env.NODE_ENV':'"production"'}},plugins:[{name:'fixture-ts',transform(code,id){if(/\.tsx?$/.test(id))return {code:ts.transpileModule(code,{fileName:id,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText,map:null}}}]});
const {output}=await bundle.generate({format:'esm',entryFileNames:'app.js',chunkFileNames:'chunks/[name]-[hash].js'});await bundle.close();
const chunks=new Map(output.filter(file=>file.type==='chunk').map(file=>[`/${file.fileName}`,file.code])),css=readFileSync(resolve(root,'app/globals.css'),'utf8');
const t=await voteTestRuntime(),initial=await (await t.call('GET')).json();
const selfPinMode=process.argv.includes('--self-pin');
if(selfPinMode){const encoder=new TextEncoder(),key=await crypto.subtle.importKey('raw',encoder.encode('4141'),'PBKDF2',false,['deriveBits']),hash=Buffer.from(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode('fixture'),iterations:1},key,256)).toString('hex');t.sqlite.prepare('UPDATE staff_accounts SET pin_hash=?').run(hash)}
const noticesMode=process.argv.includes('--notices'),noticesRoute=noticesMode?t.load(resolve(root,'app/api/notices/route.ts')):null;
if(noticesMode)t.sqlite.exec(readFileSync(resolve(root,'drizzle/0017_notices.sql'),'utf8'));
if(process.argv.includes('--rank-colors')){
 const slots=[initial.weeks.flatMap(week=>week.slots).find(slot=>slot.open),initial.weeks.at(-1).slots[0]];
 for(const slot of slots){
 for(const [gym,count] of [['더클라임 양재',3],['더클라임 성수',2],['서울숲클라이밍 잠실점',1]])for(let i=0;i<count;i++){
  const response=await t.call('POST',{vote_id:slot.vote_id,gym_names:[gym],voter_id:crypto.randomUUID()});
  if(!response.ok)throw Error('Failed to seed isolated vote rank fixture');
 }
 const pick=await t.call('PUT',{action:'set_staff_pick',vote_id:slot.vote_id,gym_name:'서울숲클라이밍 잠실점'},'staff');
 if(!pick.ok)throw Error('Failed to seed isolated staff pick fixture');
 }
}
if(process.argv.includes('--finalized-result')){
 const slot=initial.weeks.flatMap(week=>week.slots).find(slot=>slot.open)||initial.weeks[0].slots[0];
 const finalized=await t.call('PUT',{action:'finalize_vote',vote_id:slot.vote_id,gym_name:'서울숲클라이밍 잠실점'},'staff');
 if(!finalized.ok)throw Error('Failed to seed isolated final venue fixture');
}
const suggestionMode=process.argv.includes('--suggestions'),suggestionRoute=t.load(resolve(root,'app/api/suggestions/route.ts')),lostReplies=new Set();let suggestionPosts=0;
const boardRoute=t.load(resolve(root,'app/api/suggestion-board/route.ts'));
if(suggestionMode){
 await suggestionRoute.GET(new Request(`${t.origin}/api/suggestions`,{headers:t.headers.staff}));
 const insert=t.sqlite.prepare('INSERT INTO anonymous_suggestions VALUES(?,?,?,?,?,?)');
 for(let i=0;i<3;i++){const stamp=new Date(Date.now()-i*500).toISOString();insert.run(`fixture-${i}`,'격리 테스트: 같은 건의가 세 번 전송된 사례','new',0,stamp,stamp)}
 for(const visibility of ['public','private']){
  const response=await boardRoute.POST(new Request(t.origin+'/api/suggestion-board',{method:'POST',headers:{origin:t.origin,...t.headers.member},body:JSON.stringify({action:'create',title:visibility==='public'?'처음 오는 회원을 위한 암장 안내가 있으면 좋겠어요':'비공개로 전달하는 테스트 의견',content:visibility==='public'?'준비물이나 찾아오는 방법을 함께 알려주시면 도움이 될 것 같아요.\n모바일에서도 편하게 보고 싶습니다.':'비공개 테스트 본문입니다. 비밀번호 없이 보이면 안 됩니다.',visibility,password:'test1234',submission_key:crypto.randomUUID()})}));
  if(!response.ok)throw Error('Board fixture creation failed');const data=await response.json();
  await boardRoute.POST(new Request(t.origin+'/api/suggestion-board',{method:'POST',headers:{origin:t.origin,...t.headers.staff},body:JSON.stringify({action:'reply',id:data.id,content:'의견 감사합니다! 모임 안내에 준비물과 찾아오는 방법을 함께 정리해 둘게요.',submission_key:crypto.randomUUID()})}));
 }
}
const events=initial.weeks.flatMap(w=>w.slots.map(s=>({event_id:s.vote_id,event_date:s.meeting_date,event_time:'19:00',canonical_place:'더클라임 양재',title:'격리 테스트 모임'})));
if(process.argv.includes('--gym-colors')){
 const day=new Date(Date.now()+9*3600000).toISOString().slice(0,10),gyms=['더클라임 문래','클라이밍파크 강남점','서울숲클라이밍 잠실점'];
 events.forEach((event,index)=>{event.canonical_place=gyms[index%gyms.length]});
 events.push(...gyms.map((gym,index)=>({event_id:`COLOR_${index}`,event_date:day,event_time:`${18+index}:00`,canonical_place:gym,title:'모바일 색상 확인 모임'})));
 const calendarGyms=[...gyms,'손상원클라이밍 을지로점','성남종합운동장인공암벽장','오프더월클라이밍'];
 for(let i=1;i<=14;i++)events.push({event_id:`COLOR_DENSE_${i}`,event_date:`${day.slice(0,7)}-${String(i).padStart(2,'0')}`,event_time:'19:00',canonical_place:calendarGyms[(i-1)%calendarGyms.length],title:'모바일 달력 확인 모임'});
}
const central={version:'fixture',synced_at:new Date().toISOString(),source:'isolated-test',sheets:{members:[{member_id:'TEST_STAFF',real_name:'테스트 운영진',app_id:'테스트 운영진',status:'active',join_date:'2026-01-01'}],events,attendance:[],exceptions:[],profiles:[]}};
const operationsMode=process.argv.includes('--operations'),operationsFixture=operationsMode?await seedOperations(t):null;
const overviewMode=process.argv.includes('--staff-overview');
if(operationsMode&&process.argv.includes('--compact-log')){
 const stamp=new Date().toISOString();
 for(const [action,target,before,after,content] of [
  ['공지사항 수정','NOTICE_fixture',JSON.stringify({title:'모임 이용 안내',content:'이전 안내문\n'.repeat(300)}),JSON.stringify({title:'모임 이용 안내',content:'수정한 안내문\n'.repeat(300)}),'모임 이용 안내'],
  ['공지사항 등록','NOTICE_new','',JSON.stringify({title:'신규 회원 안내',content:'새로운 공지\n'.repeat(300)}),'신규 회원 안내'],
  ['건의 처리','SUGGEST_fixture','확인 전','확인 완료','여러 줄로 작성된 긴 요청 내용\n'.repeat(100)]
 ])t.sqlite.prepare('INSERT INTO operator_audit_logs(log_id,action_at,operator_id,operator_name,action_type,target,before_value,after_value,request_content,status) VALUES(?,?,?,?,?,?,?,?,?,?)').run('LOG_'+crypto.randomUUID(),stamp,'TEST_STAFF','테스트 운영진',action,target,before,after,content,'completed');
}
if(overviewMode){
 const requests=t.load(resolve(root,'app/api/requests/route.ts'));await requests.GET(new Request(t.origin+'/api/requests?scope=staff',{headers:t.headers.staff}));
 const insert=t.sqlite.prepare(`INSERT INTO change_requests(id,requester_key,requester_name,request_type,member_id,event_id,current_value,requested_value,reason,status,created_at,updated_at) VALUES(?,'staff:TEST_STAFF','테스트 운영진','attendance','TEST_STAFF',?,'absent','attended','페이지 확인','pending',?,?)`),stamp=new Date().toISOString();
 for(let i=0;i<21;i++)insert.run('PENDING_PAGE_'+i,events[0]?.event_id||'fixture',stamp,stamp);
}
if(operationsMode){
 central.sheets.members.push({member_id:'TEST_OTHER',real_name:'테스트 회원',app_id:'climber',status:'active',join_date:'2026-01-01'});
 for(let i=0;i<8;i++)events.push({event_id:'FIXTURE_EVENT_'+i,event_date:operationsFixture.month+'-'+String(i+1).padStart(2,'0'),event_time:'18:00',canonical_place:'성남종합운동장인공암벽장',title:'격리 출석 변경 모임'});
}
if(process.argv.includes('--sep18')){
 const month=new Date(Date.now()+9*3600000).toISOString().slice(0,7);
 for(const [index,code,label] of [[1,'injury','부상 회원'],[2,'business_trip','출장 회원'],[3,'personal','예외 회원'],[4,'','신규 회원']]){
  const id='CHECK_'+index;central.sheets.members.push({member_id:id,real_name:label,app_id:label,status:'active',join_date:index===4?month+'-08':'2026-05-02'});
  if(code)central.sheets.exceptions.push({exception_id:id,local_member_id:id,reason_code:code,is_active:'1',start_date:month+'-01',end_date:month+'-30'});
 }
 const store=t.load(resolve(root,'app/api/_snapshot-store.ts'));await store.upsertSnapshotRecord('staff-month-v1:'+month,central,{},central.synced_at);
}
const privacyMode=process.argv.includes('--privacy'),privacyRoutes={settings:t.load(resolve(root,'app/api/staff/member-privacy/route.ts')),unlock:t.load(resolve(root,'app/api/member/privacy-unlock/route.ts')),search:t.load(resolve(root,'app/api/member/attendance-search/route.ts')),participants:t.load(resolve(root,'app/api/member/events/[event_id]/participants/route.ts'))};
if(privacyMode){
 const day=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
 central.sheets.members.push({member_id:'TEST_PRIVATE',real_name:'비공개실명',app_id:'private-real-id',status:'active',join_date:'2026-01-01'});
 central.sheets.events.push({event_id:'PRIVACY_EVENT',event_date:day,event_time:'19:00',canonical_place:'테스트 암장',title:'격리 테스트'});
 central.sheets.attendance.push({event_id:'PRIVACY_EVENT',local_member_id:'TEST_PRIVATE',attendance_status:'attended'});
 const store=t.load(resolve(root,'app/api/_snapshot-store.ts'));await store.upsertSnapshotRecord('staff-central-v1',central,{},day);await store.upsertSnapshotRecord('staff-month-v1:'+day.slice(0,7),central,{},day);await store.upsertSnapshotRecord('public-central-v1',{sheets:{events:central.sheets.events}}, {},day);
 await privacyRoutes.settings.PUT(new Request(t.origin+'/api/staff/member-privacy',{method:'PUT',headers:{origin:t.origin,'content-type':'application/json',...t.headers.staff},body:JSON.stringify({member_id:'TEST_PRIVATE',enabled:true,public_alias:'구름별',password:'test1234',revision:''})}));
}
const monthCacheMode=process.argv.includes('--month-cache'),monthReads={};
if(monthCacheMode){
 central.sheets.events.length=0;
 for(const month of ['2026-08','2026-09','2026-10'])for(let day=1;day<=28;day++)central.sheets.events.push({event_id:`${month}-${day}`,event_date:`${month}-${String(day).padStart(2,'0')}`,event_time:'19:00',canonical_place:day%2?'더클라임 양재':'서울숲 잠실',title:'월 캐시 테스트'});
 for(let index=1;index<=65;index++)central.sheets.members.push({member_id:`MONTH_${index}`,real_name:`회원 ${String(index).padStart(2,'0')}`,app_id:`climber${index}`,status:'active',join_date:'2026-01-01',birthday:'1990-05-12',aliases:'["클라이머"]'});
 for(const member of central.sheets.members)for(const event of central.sheets.events)central.sheets.attendance.push({local_member_id:member.member_id,event_id:event.event_id,attendance_status:Number(event.event_id.split('-')[2])<=(event.event_date.startsWith('2026-08')?2:4)?'attended':'absent',source:'manual'});
}
if(overviewMode){const store=t.load(resolve(root,'app/api/_snapshot-store.ts'));await store.upsertSnapshotRecord('staff-central-v1',central,{},central.synced_at);await store.upsertSnapshotRecord('staff-profiles-v1',central,{},central.synced_at)}
const server=createServer(async(req,res)=>{try{
 const path=new URL(req.url,t.origin).pathname;
 if(noticesMode&&path==='/api/notices'){
  let body='';for await(const part of req)body+=part;
  if(!noticesRoute[req.method]){res.writeHead(405);res.end();return}
  const response=await noticesRoute[req.method](new Request(t.origin+req.url,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body})}));
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 if(operationsMode&&path==='/api/operations'){
  let body='';for await(const part of req)body+=part;
  const response=await operationsFixture.route[req.method](new Request(t.origin+req.url,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body})}));
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 if(overviewMode&&path==='/api/requests'){
  let body='';for await(const part of req)body+=part;
  const response=await t.load(resolve(root,'app/api/requests/route.ts'))[req.method](new Request(t.origin+req.url,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body})}));
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 if(process.argv.includes('--sep18')&&path==='/api/staff/export-attendance'){
  const response=await t.load(resolve(root,'app/api/staff/export-attendance/route.ts')).GET(new Request(t.origin+req.url,{headers:req.headers}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(new Uint8Array(await response.arrayBuffer()));return;
 }
 if(chunks.has(path)){res.writeHead(200,{'content-type':'text/javascript'});res.end(chunks.get(path));return}
 if(path==='/app.css'){res.writeHead(200,{'content-type':'text/css'});res.end(css);return}
 if(path==='/member'||path==='/staff'){
  const role=path==='/staff'?'staff':'member';res.writeHead(200,{'content-type':'text/html; charset=utf-8','set-cookie':`${t.headers[role].cookie}; Path=/; HttpOnly; SameSite=Strict`});
  res.end('<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>투표 격리 테스트</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><div style="position:fixed;bottom:76px;left:8px;z-index:1000;background:#fff3ca;padding:4px 8px;font-size:12px;pointer-events:none">테스트 데이터 · 실제 투표와 별도</div><script type="module" src="/app.js"></script></body></html>');return;
 }
 if(path==='/api/gym-vote'||path==='/api/staff/vote-activity'){
  let body='';for await(const part of req)body+=part;
  const request=new Request(`${t.origin}${req.url}`,{method:req.method,headers:{...req.headers,'cf-connecting-ip':'192.0.2.18'},...(req.method==='GET'?{}:{body})});
  const response=await (path==='/api/gym-vote'?t.route:t.activityRoute)[req.method](request);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 if(privacyMode&&(path==='/api/staff/member-privacy'||path==='/api/member/privacy-unlock'||path==='/api/member/attendance-search'||/^\/api\/member\/events\/[^/]+\/participants$/.test(path))){
  let body='';for await(const part of req)body+=part;
  const request=new Request(`${t.origin}${req.url}`,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body})});
  const route=path.includes('/staff/')?privacyRoutes.settings:path.endsWith('privacy-unlock')?privacyRoutes.unlock:path.endsWith('attendance-search')?privacyRoutes.search:privacyRoutes.participants;
  const response=await route[req.method](request,{params:Promise.resolve({event_id:path.split('/')[4]})});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 if(suggestionMode&&(path==='/api/suggestions'||path==='/api/suggestion-board')){
  let body='';for await(const part of req)body+=part;
  const request=new Request(`${t.origin}${req.url}`,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body})});
  const response=await (path==='/api/suggestion-board'?boardRoute:suggestionRoute)[req.method](request);
  if(req.method==='POST'){
   suggestionPosts++;await new Promise(resolve=>setTimeout(resolve,1800));
   const input=JSON.parse(body);if(input.content?.startsWith('[응답끊김]')&&!lostReplies.has(input.submission_key)){lostReplies.add(input.submission_key);res.destroy();return}
  }
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 const json=value=>{res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value))};
 if(suggestionMode&&path==='/__test/suggestions')return json({posts:suggestionPosts,rows:t.sqlite.prepare('SELECT COUNT(*) count FROM anonymous_suggestions').get().count});
 if(path==='/api/member/session')return json({ok:true,csrf:t.headers.member['x-member-csrf']});
 if(process.argv.includes('--gym-colors')&&/^\/api\/member\/events\/[^/]+\/participants$/.test(path))return json({participants:[{display_name:'테스트 회원',app_id:'climber',profile_thumb:''},{display_name:'긴별명 테스트 회원',app_id:'bouldering',profile_thumb:''}]});
 if(path==='/api/staff-auth'){
  if(process.argv.includes('--auth-outage')){res.writeHead(503,{'content-type':'application/json'});res.end(JSON.stringify({error:'격리 테스트: 일시적인 인증 DB 연결 오류'}));return}
  let body='';for await(const part of req)body+=part;
  const handler=t.load(resolve(root,'app/api/staff-auth/route.ts'))[req.method];
  if(!handler){res.writeHead(405);res.end();return}
  const response=await handler(new Request(t.origin+path,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body})}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 if(selfPinMode&&path==='/api/staff/change-pin'){
  let body='';for await(const part of req)body+=part;
  const handler=t.load(resolve(root,'app/api/staff/change-pin/route.ts'))[req.method];if(!handler){res.writeHead(405);res.end();return}
  const response=await handler(new Request(t.origin+path,{method:req.method,headers:req.headers,body}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 if(monthCacheMode&&path==='/__test/month-reads')return json(monthReads);
 if(path==='/api/staff/central-data'){
  if(overviewMode&&new URL(req.url,t.origin).searchParams.has('summary')){const response=await t.load(resolve(root,'app/api/staff/central-data/route.ts')).GET(new Request(t.origin+req.url,{headers:req.headers}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return}
  if(!monthCacheMode)return json({...central,staff_name:'테스트 운영진'});
  const month=new URL(req.url,t.origin).searchParams.get('month')||'full';monthReads[month]=(monthReads[month]||0)+1;
  await new Promise(resolve=>setTimeout(resolve,month==='2026-08'?1800:800));
  const dataKey=`fixture:${month}`;
  if(req.headers['x-known-data-key']===dataKey){res.writeHead(304,{'x-data-key':dataKey});res.end();return}
  res.setHeader('x-data-key',dataKey);return json({...central,staff_name:'테스트 운영진',sheets:{...central.sheets,attendance:central.sheets.attendance.filter(row=>month==='full'||row.event_id.startsWith(month))}});
 }
 if(path==='/api/member/public-data')return json({...central,sheets:{...central.sheets,members:[]}});
 if(path==='/api/staff/alert-counts')return json({requests:0,suggestions:0});
 res.writeHead(404);res.end();
 }catch(error){console.error(error);res.writeHead(500);res.end('Test harness error')}
});
server.listen(5188,'127.0.0.1',()=>console.log(`Isolated preview: http://127.0.0.1:5188/member?view=${suggestionMode?'suggestions':'vote'} (production data untouched)`));
process.on('SIGINT',()=>server.close(async()=>{await t.drain();t.close();process.exit()}));

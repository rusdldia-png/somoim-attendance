'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const pipeline=require('./profile_image_pipeline.cjs');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const normalize=value=>String(value||'').normalize('NFKC').trim().toLocaleLowerCase('ko-KR').replace(/[\s._\-·()]/g,'');
const formToken=crypto.randomBytes(32).toString('hex');

// Run in the public member-list DOM. Never infer NEW from a name, photo or date.
function extractNewMembers(){
  const heading=[...document.querySelectorAll('h2')].find(e=>/^모임\s*멤버\s*\d+/.test(e.textContent.trim()));
  if(!heading)throw new Error('모임 멤버 목록을 찾지 못했습니다.');
  const section=heading.closest('section')||heading.parentElement,items=[];
  for(const badge of section.querySelectorAll('span')){
    if(badge.textContent.trim()!=='NEW'||badge.children.length)continue;
    const nameRow=badge.parentElement,name=[...nameRow.children].find(e=>e!==badge&&e.tagName==='SPAN')?.textContent.trim();
    let card=nameRow;while(card&&card!==section&&!card.querySelector('img[alt="member face"]'))card=card.parentElement;
    const images=card&&card!==section?[...card.querySelectorAll('img[alt="member face"]')]:[];
    if(!name||images.length!==1)throw new Error('NEW 회원의 이름과 사진 연결을 확인하지 못했습니다.');
    items.push({badge:'NEW',source_name:name,image_url:images[0].getAttribute('src')||''});
  }
  return items;
}
function allowedImageUrl(value){
  const url=new URL(value);
  if(url.protocol!=='https:'||url.hostname!=='d228e474i2d5yf.cloudfront.net'||url.port||url.username||url.password||url.search||url.hash||!/^\/[a-f0-9-]+[tn]?\.(png|jpe?g|webp)$/i.test(url.pathname))throw new Error('소모임 공개 프로필 사진 주소가 아닙니다.');
  return url.href;
}
function imagePath(root,relative){
  const base=path.resolve(root,'data','raw','web_new_members'),file=path.resolve(root,relative||'');
  if(!file.startsWith(base+path.sep)||!fs.existsSync(file))throw new Error('수집한 사진 파일을 찾지 못했습니다. 다시 수집해 주세요.');
  return file;
}
async function downloadImage(url,fetcher=fetch){
  const response=await fetcher(allowedImageUrl(url),{redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new Error(`사진을 가져오지 못했습니다 (${response.status}).`);
  if(Number(response.headers.get('content-length')||0)>10*1024*1024)throw new Error('사진 파일이 너무 큽니다.');
  const chunks=[];let size=0;
  for await(const chunk of response.body){size+=chunk.length;if(size>10*1024*1024)throw new Error('사진 파일이 너무 큽니다.');chunks.push(chunk);}
  const buffer=Buffer.concat(chunks),meta=await pipeline.inspectImage(buffer);
  if(meta.width<24||meta.height<24||meta.width*meta.height>16000000||meta.screenshotLike)throw new Error('프로필 사진 크기나 영역을 확인해 주세요.');
  return {buffer,meta};
}
async function prepareItems(root,items,fetcher){
  const dir=path.join(root,'data','raw','web_new_members');fs.mkdirSync(dir,{recursive:true});
  const prepared=[];
  for(const item of items){
    if(item.badge!=='NEW')continue;
    const next={badge:'NEW',source_name:String(item.source_name||'').trim().slice(0,120),image_url:item.image_url};
    if(!next.source_name)continue;
    try{
      const {buffer,meta}=await downloadImage(item.image_url,fetcher),crop=pipeline.recommendedCrop(meta),result=await pipeline.createProfileCrop(buffer,crop,{kind:'somoim_web',originalPath:null});
      const ext=meta.format==='jpeg'?'.jpg':'.'+meta.format,original=path.join(dir,result.originalHash+ext),preview=path.join(dir,result.profileHash+'.jpg');
      if(!fs.existsSync(original))fs.writeFileSync(original,buffer);if(!fs.existsSync(preview))fs.writeFileSync(preview,result.buffer);
      Object.assign(next,{original_path:path.relative(root,original),preview_path:path.relative(root,preview),original_sha256:result.originalHash,profile_sha256:result.profileHash,width:meta.width,height:meta.height,error:null});
    }catch(error){next.error=error.message;}
    prepared.push(next);
  }
  return prepared;
}
async function collectNewMembers(page,root){
  // The SSR heading can be visible before the "more" button is hydrated.
  await page.waitForLoadState('load');await page.waitForTimeout(800);
  let items=await page.evaluate(extractNewMembers);
  // The public list is paginated. Expand only the member list, never profile dialogs.
  for(let count=0;count<12;count++){
    const more=page.getByRole('button',{name:'모임 멤버 더보기',exact:true});if(!await more.count()||!await more.isVisible())break;
    const before=await page.evaluate(()=>[...document.querySelectorAll('h2')].find(e=>/^모임\s*멤버/.test(e.textContent.trim()))?.closest('section')?.querySelectorAll('img[alt="member face"]').length||0);
    await more.click();
    await page.waitForFunction(previous=>{const section=[...document.querySelectorAll('h2')].find(e=>/^모임\s*멤버/.test(e.textContent.trim()))?.closest('section');return (section?.querySelectorAll('img[alt="member face"]').length||0)>previous||![...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='모임 멤버 더보기');},before,{timeout:30000});
    items=await page.evaluate(extractNewMembers);
  }
  return {status:'ok',items:await prepareItems(root,items)};
}
function ensureSchema(db){db.exec(`CREATE TABLE IF NOT EXISTS web_new_member_candidates(
  candidate_id TEXT PRIMARY KEY,source_url TEXT NOT NULL,source_name TEXT NOT NULL,image_url TEXT NOT NULL,
  original_path TEXT,preview_path TEXT,original_sha256 TEXT,profile_sha256 TEXT,width INTEGER,height INTEGER,error TEXT,
  first_seen_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','ignored')),
  local_member_id TEXT,decision_at TEXT,decision_json TEXT);
  CREATE TABLE IF NOT EXISTS web_new_member_collection_state(singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),collected_at TEXT,status TEXT,error TEXT,seen_count INTEGER);`);}
function importItems(db,root,manifest){
  if(!manifest?.new_members)return 0;
  const scan=manifest.new_members,at=manifest.collected_at;
  db.prepare(`INSERT INTO web_new_member_collection_state(singleton_id,collected_at,status,error,seen_count) VALUES(1,?,?,?,?) ON CONFLICT(singleton_id) DO UPDATE SET collected_at=excluded.collected_at,status=excluded.status,error=excluded.error,seen_count=excluded.seen_count`).run(at,scan.status,scan.error||null,scan.items?.length||0);
  if(scan.status!=='ok')return 0;
  let added=0;
  for(const item of scan.items||[]){
    if(item.badge!=='NEW'||!item.source_name)continue;
    const id='WN_'+digest(manifest.source_url+'|'+normalize(item.source_name)+'|'+item.image_url).slice(0,28);
    let error=item.error||null;
    if(!error){try{allowedImageUrl(item.image_url);for(const key of ['original_path','preview_path'])imagePath(root,item[key]);}catch(e){error=e.message;}}
    const old=db.prepare('SELECT * FROM web_new_member_candidates WHERE candidate_id=?').get(id);
    if(old&&old.status!=='pending')continue;
    db.prepare(`INSERT INTO web_new_member_candidates(candidate_id,source_url,source_name,image_url,original_path,preview_path,original_sha256,profile_sha256,width,height,error,first_seen_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(candidate_id) DO UPDATE SET original_path=excluded.original_path,preview_path=excluded.preview_path,original_sha256=excluded.original_sha256,profile_sha256=excluded.profile_sha256,width=excluded.width,height=excluded.height,error=excluded.error,last_seen_at=excluded.last_seen_at`).run(id,manifest.source_url,item.source_name,item.image_url,item.original_path||null,item.preview_path||null,item.original_sha256||null,item.profile_sha256||null,item.width||null,item.height||null,error,old?.first_seen_at||at,at);
    if(!old)added++;
  }
  return added;
}
function readCollection(root,collection){
  if(!collection?.raw_directory)return null;
  const base=path.resolve(root,'data','raw','web'),dir=path.resolve(collection.raw_directory);
  if(!dir.startsWith(base+path.sep))return null;
  const file=path.join(dir,'collection.json');return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
}
function needsBackup(db,manifest){return (manifest?.new_members?.items||[]).some(item=>{
  if(item.badge!=='NEW'||!item.source_name)return false;
  const id='WN_'+digest(manifest.source_url+'|'+normalize(item.source_name)+'|'+item.image_url).slice(0,28),old=db.prepare('SELECT status,original_sha256,error FROM web_new_member_candidates WHERE candidate_id=?').get(id);
  return !old||old.status==='pending'&&(old.original_sha256!==item.original_sha256||old.error!==(item.error||null));
});}
function comparisons(db,row,duplicates){
  const matches=new Map(duplicates(db,[row.source_name]).map(member=>[member.local_member_id,{...member,comparison:'이름·별명 일치'}]));
  if(row.profile_sha256)for(const member of db.prepare('SELECT m.* FROM members m JOIN member_profiles p ON p.local_member_id=m.local_member_id WHERE p.profile_sha256=? AND m.merged_into IS NULL').all(row.profile_sha256))matches.set(member.local_member_id,{...member,comparison:'같은 프로필 사진'});
  return [...matches.values()];
}
function validDate(value){const text=String(value||''),d=new Date(text+'T00:00:00Z');return /^\d{4}-\d{2}-\d{2}$/.test(text)&&Number.isFinite(+d)&&d.toISOString().slice(0,10)===text;}
function collectedJoinDate(candidate){const at=new Date(candidate.first_seen_at);return Number.isFinite(+at)?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(at):'';}
async function approve(db,root,id,values,deps){
  let candidate=db.prepare("SELECT * FROM web_new_member_candidates WHERE candidate_id=? AND status='pending'").get(id);
  if(!candidate)throw new Error('이미 처리했거나 존재하지 않는 후보입니다.');
  if(candidate.error)throw new Error('사진 수집 오류를 먼저 해결해 주세요.');
  if(values.revision!==candidate.original_sha256)throw new Error('후보가 변경됐습니다. 화면을 새로 열어 주세요.');
  const mode=values.mode;if(!['new','update'].includes(mode))throw new Error('신규 등록 또는 기존 회원 수정을 선택해 주세요.');
  const name=String(values.name||'').trim();if(!name||name.length>120)throw new Error('등록할 이름을 확인해 주세요.');
  let member=mode==='update'?db.prepare('SELECT * FROM members WHERE local_member_id=? AND merged_into IS NULL').get(values.member_id):null;
  if(mode==='update'&&!member)throw new Error('수정할 기존 회원을 선택해 주세요.');
  const joinDate=String(values.join_date||'').trim()||collectedJoinDate(candidate);
  if(mode==='new'&&!validDate(joinDate))throw new Error('가입일 날짜를 확인해 주세요.');
  const file=imagePath(root,candidate.original_path),buffer=fs.readFileSync(file);
  if(digest(buffer)!==candidate.original_sha256)throw new Error('원본 사진이 바뀌었습니다. 다시 수집해 주세요.');
  const meta=await pipeline.inspectImage(buffer),result=await pipeline.createProfileCrop(buffer,pipeline.recommendedCrop(meta),{kind:'somoim_web',originalPath:candidate.original_path});
  const existing=db.prepare('SELECT local_member_id FROM member_profiles WHERE profile_sha256=?').get(result.profileHash);
  if(existing&&existing.local_member_id!==member?.local_member_id)throw new Error('같은 사진이 기존 회원에게 등록되어 있습니다. 해당 회원을 선택해 주세요.');
  // No awaits inside this transaction: one approval creates/updates the member and photo together.
  deps.backup(db,root,'before_web_new_member_approval','automatic');
  db.exec('BEGIN IMMEDIATE');
  let memberId;
  try{
    candidate=db.prepare("SELECT * FROM web_new_member_candidates WHERE candidate_id=? AND status='pending' AND original_sha256=?").get(id,values.revision);if(!candidate)throw new Error('후보가 변경됐습니다. 화면을 새로 열어 주세요.');
    const at=new Date().toISOString();
    if(mode==='new'){memberId=deps.createMember(db,{canonical:name,realName:String(values.real_name||'').trim(),joinDate,notes:'소모임 NEW 목록에서 사용자가 확인 후 등록',aliases:[]});}
    else{memberId=member.local_member_id;if(values.update_name==='1'){
      db.prepare('UPDATE members SET name=?,canonical_name=?,display_name=?,updated_at=? WHERE local_member_id=?').run(name,name,name,at,memberId);
      for(const alias of [member.name,member.canonical_name,member.display_name,name].filter(Boolean))db.prepare(`INSERT INTO member_aliases(local_member_id,alias,alias_normalized,alias_type,source,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(local_member_id,alias_normalized) DO NOTHING`).run(memberId,alias,normalize(alias),'user_alias','web_new_member_approval',at);
    }}
    deps.persistProfile(db,root,memberId,result,path.basename(file),'소모임 NEW · 사용자 승인');
    db.prepare("UPDATE web_new_member_candidates SET status='accepted',local_member_id=?,decision_at=?,decision_json=? WHERE candidate_id=?").run(memberId,at,JSON.stringify({mode,name,update_name:values.update_name==='1',original_sha256:candidate.original_sha256}),id);
    db.prepare('INSERT INTO review_audit(action_at,action_type,target_id,details_json) VALUES(?,?,?,?)').run(at,'web_new_member_approved',memberId,JSON.stringify({candidate_id:id,mode,previous_member:mode==='update'?member:null,attendance_changed:0}));
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return memberId;
}
function page(db,root,layout,h,duplicates,id=''){
  const state=db.prepare('SELECT * FROM web_new_member_collection_state WHERE singleton_id=1').get(),rows=db.prepare("SELECT * FROM web_new_member_candidates WHERE status='pending' ORDER BY first_seen_at DESC").all(),selected=id?rows.find(row=>row.candidate_id===id):null;
  const stamp=value=>value?new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'아직 수집하지 않음';
  const image=(row,kind)=>`/web-new-member-image?id=${encodeURIComponent(row.candidate_id)}&kind=${kind}`;
  const cards=rows.map(row=>`<div class="wn-card">${row.error?'':`<img src="${image(row,'preview')}" alt="${h(row.source_name)} 프로필">`}<div><b>${h(row.source_name)}</b> <span class="badge">NEW</span><p class="sub">${h(row.error||`${row.width}×${row.height} 원본 · ${comparisons(db,row,duplicates).length}명 이름·사진 비교 일치`)}</p><a class="compact-action" href="/web-new-members?id=${h(row.candidate_id)}">사진 확인 · 등록/수정</a></div></div>`).join('');
  let detail='';
  if(selected){const matches=comparisons(db,selected,duplicates),members=db.prepare('SELECT * FROM members WHERE merged_into IS NULL ORDER BY activity_status,name').all(),suggested=matches.length===1?matches[0].local_member_id:'';
    detail=`<section class="section" id="wn-review"><h2>${h(selected.source_name)} 확인</h2><p class="sub">NEW 표시 확인: ${h(stamp(selected.last_seen_at))} · 원본 ${selected.width||'?'}×${selected.height||'?'}${selected.width<256?' (작은 원본은 확대해도 선명도가 늘어나지 않습니다.)':''}</p>${selected.error?`<p class="warning">${h(selected.error)} · 웹 수집을 다시 실행해 주세요.</p>`:`<div class="wn-photos"><figure><img src="${image(selected,'original')}" alt="홈페이지 원본 사진"><figcaption>홈페이지 원본</figcaption></figure><figure><img src="${image(selected,'preview')}" alt="등록될 프로필 사진"><figcaption>등록될 대표사진</figcaption></figure></div>`}
    <p>${matches.length?`기존 회원 비교: ${matches.map(m=>`${h(m.display_name||m.name)} (${h(m.local_member_id)}, ${m.activity_status==='inactive'?'탈퇴':'현재 회원'} · ${h(m.comparison)})`).join(' · ')}`:'이름·별명 또는 같은 사진과 정확히 일치하는 기존 회원이 없습니다.'}</p>
    <form method="post" action="/web-new-member-approve"><input type="hidden" name="csrf" value="${formToken}"><input type="hidden" name="id" value="${h(selected.candidate_id)}"><input type="hidden" name="revision" value="${h(selected.original_sha256||'')}">
    <div class="fields"><label>처리 방식<select name="mode" id="wn-mode"><option value="new" ${suggested?'':'selected'}>신규 회원 등록</option><option value="update" ${suggested?'selected':''}>기존 회원 수정</option></select></label><label>등록할 이름<input name="name" required maxlength="120" value="${h(selected.source_name)}"></label></div>
    <div data-wn-new><div class="fields"><label>가입일<input type="date" name="join_date" value="${h(collectedJoinDate(selected))}"><small>최초 수집일을 기본값으로 사용합니다. 실제 가입일이 다르면 수정해 주세요.</small></label><label>실명 (선택)<input name="real_name" maxlength="120"></label></div></div>
    <div data-wn-update><label>수정할 기존 회원<select name="member_id" id="wn-member"><option value="">회원 선택</option>${members.map(m=>`<option value="${h(m.local_member_id)}" ${m.local_member_id===suggested?'selected':''}>${h(m.display_name||m.name)} · ${h(m.local_member_id)} · ${m.activity_status==='inactive'?'탈퇴':'현재'}</option>`).join('')}</select></label><div id="wn-existing"></div><label>수정 범위<select name="update_name"><option value="">사진만 교체</option><option value="1">이름과 사진 수정</option></select></label><p class="sub">기존 회원번호·가입일·생일·출석과 이전 사진을 보존합니다. 탈퇴 회원의 활동 상태는 바뀌지 않습니다.</p></div>
    <button class="primary" ${selected.error?'disabled':''}>등록/수정</button></form><form method="post" action="/web-new-member-ignore"><input type="hidden" name="csrf" value="${formToken}"><input type="hidden" name="id" value="${h(selected.candidate_id)}"><button>이 후보 제외</button></form></section>`;
  }
  const previews=Object.fromEntries(db.prepare('SELECT local_member_id,name,display_name FROM members WHERE merged_into IS NULL').all().map(m=>{const p=db.prepare('SELECT profile_path FROM member_profiles WHERE local_member_id=? AND COALESCE(is_active,1)=1 ORDER BY is_primary DESC LIMIT 1').get(m.local_member_id);return[m.local_member_id,{name:m.display_name||m.name,src:p?'/profile/'+encodeURIComponent(path.basename(p.profile_path)):null}]}));
  return layout('NEW 회원 확인',`<style>.wn-card{display:flex;gap:16px;align-items:center;padding:16px 0;border-bottom:1px solid #dde3ec}.wn-card img{width:76px;height:76px;object-fit:cover;border-radius:12px}.wn-card>div{min-width:0;overflow-wrap:anywhere}.wn-photos{display:flex;gap:24px;flex-wrap:wrap}.wn-photos figure{margin:0;text-align:center}.wn-photos img{width:180px;height:180px;object-fit:contain;border-radius:12px;background:#eef1f5}#wn-existing img{width:76px;height:76px;object-fit:cover;border-radius:12px}.section select,.section input{max-width:100%;box-sizing:border-box}.section form+form{margin-top:16px}@media(max-width:650px){.wn-photos{gap:12px}.wn-photos img{width:122px;height:122px}}</style><p><a href="/members">← 회원 관리</a></p><section class="section"><h2>NEW 회원 확인 · ${rows.length}명 대기</h2><p>소모임에 NEW가 표시된 회원만 수집합니다. 승인 전에는 회원과 대표사진이 변경되지 않습니다.</p><p class="sub">최근 수집: ${h(stamp(state?.collected_at))}${state?.error?' · '+h(state.error):''}</p><form method="post" action="/web-new-member-collect"><input type="hidden" name="csrf" value="${formToken}"><button>지금 웹 수집</button></form>${cards||'<p>등록 대기 중인 NEW 회원이 없습니다.</p>'}</section>${detail}<script>(()=>{const mode=document.getElementById('wn-mode');if(!mode)return;const members=${JSON.stringify(previews).replace(/</g,'\\u003c')},select=document.getElementById('wn-member'),box=document.getElementById('wn-existing');const update=()=>{const isNew=mode.value==='new';document.querySelector('[data-wn-new]').hidden=!isNew;document.querySelector('[data-wn-update]').hidden=isNew;select.required=!isNew;box.replaceChildren();const member=members[select.value];if(member){const text=document.createElement('p');text.textContent='현재 등록: '+member.name;box.append(text);if(member.src){const img=document.createElement('img');img.src=member.src;img.alt='기존 대표사진';box.append(img);}}};mode.addEventListener('change',update);select.addEventListener('change',update);update()})()</script>`);
}
async function handle(req,res,url,ctx,deps){
  const {db,projectRoot,layout,h}=ctx;
  if(req.method==='GET'&&url.pathname==='/web-new-members'){ctx.sendHtml(res,page(db,projectRoot,layout,h,deps.duplicates,url.searchParams.get('id')||''));return true;}
  if(req.method==='GET'&&url.pathname==='/web-new-member-image'){
    const row=db.prepare('SELECT * FROM web_new_member_candidates WHERE candidate_id=?').get(url.searchParams.get('id'));
    if(!row||row.error){res.writeHead(404);res.end();return true;}
    const original=url.searchParams.get('kind')==='original',file=imagePath(projectRoot,original?row.original_path:row.preview_path);
    res.writeHead(200,{'Content-Type':original?(file.endsWith('.webp')?'image/webp':file.endsWith('.png')?'image/png':'image/jpeg'):'image/jpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(fs.readFileSync(file));return true;
  }
  if(req.method!=='POST'||!['/web-new-member-approve','/web-new-member-ignore','/web-new-member-collect'].includes(url.pathname))return false;
  const body=Object.fromEntries((await deps.parseBody(req)).entries());
  if(body.csrf!==formToken)throw new Error('화면을 새로 열고 다시 시도해 주세요.');
  if(url.pathname==='/web-new-member-collect'){
    if(!ctx.collectionScheduler)throw new Error('웹 자동 수집을 사용할 수 없습니다.');
    void ctx.collectionScheduler.run('new_member_review');deps.redirect(res,'/web-new-members','웹 수집을 시작했습니다. 잠시 후 새로고침해 주세요.');return true;
  }
  if(url.pathname==='/web-new-member-ignore'){
    deps.backup(db,projectRoot,'before_web_new_member_ignore','automatic');
    db.prepare("UPDATE web_new_member_candidates SET status='ignored',decision_at=? WHERE candidate_id=? AND status='pending'").run(new Date().toISOString(),body.id);deps.redirect(res,'/web-new-members','후보를 제외했습니다. 기존 회원 기록은 그대로입니다.');return true;
  }
  const memberId=await approve(db,projectRoot,body.id,body,deps);ctx.memberSync?.enqueue(memberId,'web_new_member_approved');ctx.profileSync?.kick?.(100);
  deps.redirect(res,`/member?id=${encodeURIComponent(memberId)}`,'확인한 회원과 사진을 저장했습니다. 기존 중앙 동기화를 통해 사이트에 반영됩니다.');return true;
}
module.exports={extractNewMembers,allowedImageUrl,imagePath,downloadImage,prepareItems,collectNewMembers,ensureSchema,importItems,readCollection,needsBackup,comparisons,approve,page,handle,validDate};
if(require.main===module){(async()=>{
  const i=process.argv.indexOf('--project-root'),root=path.resolve(i>=0?process.argv[i+1]:path.join(__dirname,'../..'));
  const config=JSON.parse(fs.readFileSync(path.join(root,fs.existsSync(path.join(root,'app/config.json'))?'app/config.json':'config.json'),'utf8'));
  const group=new URL(config.group_url);if(group.protocol!=='https:'||group.hostname!=='www.somoim.co.kr')throw new Error('소모임 모임 주소를 확인해 주세요.');
  const {chromium}=require('playwright'),executablePath=require('./collector.cjs').findBrowserExecutable();
  const browser=await chromium.launch({executablePath,headless:true});
  let manifest;
  try{const page=await browser.newPage({locale:'ko-KR'});await page.goto(group.href,{waitUntil:'domcontentloaded',timeout:60000});await page.getByRole('heading',{level:2,name:/모임 멤버/}).waitFor({timeout:30000});manifest={source_url:group.href,collected_at:new Date().toISOString(),new_members:await collectNewMembers(page,root)};}
  finally{await browser.close();}
  const manifestPath=path.join(root,'data/raw/web_new_members/latest_collection.json');fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2));
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(root,'data/attendance_stage3.sqlite'));
  try{db.exec('PRAGMA busy_timeout=5000;');require('./backup_service.cjs').createFullBackup(db,root,'before_new_member_candidates_import','automatic');ensureSchema(db);db.exec('BEGIN IMMEDIATE');try{const added=importItems(db,root,manifest);db.exec('COMMIT');console.log(JSON.stringify({ok:true,seen:manifest.new_members.items.length,added,photos_ready:manifest.new_members.items.filter(m=>!m.error).length,members:manifest.new_members.items.map(m=>({name:m.source_name,width:m.width,height:m.height,error:m.error}))}));}catch(error){db.exec('ROLLBACK');throw error;}}
  finally{db.close();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});}

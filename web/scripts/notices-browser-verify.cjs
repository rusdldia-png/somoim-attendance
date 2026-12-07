// Actual ViewerApp/notice component and actual API/auth/SQL on disposable local data.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {mkdirSync,writeFileSync}=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true}),staff=await browser.newPage({viewport:{width:1280,height:900}}),member=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],checks=[];
 for(const page of [staff,member])page.on('pageerror',error=>errors.push(error.message));
 mkdirSync('output/notices-qa',{recursive:true});
 async function layout(page,role,width){
  const metrics=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,overflows:[...document.querySelectorAll('.notice-item,.notice-editor,.notice-content')].filter(el=>el.scrollWidth>el.clientWidth+1).length}));
  assert.ok(metrics.scroll<=width,`${role} ${width}: page overflow`);assert.equal(metrics.overflows,0);checks.push({role,...metrics});await page.screenshot({path:`output/notices-qa/${role}-${width}.png`,fullPage:true});
 }
 try{
  await staff.goto('http://127.0.0.1:5188/staff?view=notices');await staff.getByText('등록된 공지가 없습니다.',{exact:true}).waitFor();
  await staff.getByRole('button',{name:'공지 작성',exact:true}).click();await staff.getByLabel('제목',{exact:true}).fill('10월 모임 공지');await staff.getByLabel('내용',{exact:true}).fill('모임 준비물과 일정 안내입니다.\n운동화와 개인 장비를 챙겨주세요.');
  await staff.getByRole('button',{name:'저장',exact:true}).click();await staff.getByText('공지를 등록했습니다.',{exact:true}).waitFor();assert.equal(await staff.locator('.notice-item').count(),1);
  await member.goto('http://127.0.0.1:5188/member?view=notices');await member.getByRole('heading',{name:'10월 모임 공지',exact:true}).waitFor();assert.equal(await member.getByRole('button',{name:'공지 작성',exact:true}).count(),0);assert.equal(await member.locator('.notice-item button').count(),0);
  await staff.getByRole('button',{name:'10월 모임 공지 수정',exact:true}).click();await staff.getByLabel('제목',{exact:true}).fill('10월 모임 공지 · 수정');await staff.getByLabel('내용',{exact:true}).fill('수정된 모임 안내입니다.\n'+('긴공지내용'.repeat(100))+'\n<script>window.noticeInjected=true</script>');
  await staff.setViewportSize({width:360,height:900});await layout(staff,'staff-editor',360);
  await staff.route('**/api/notices',route=>route.request().method()==='PUT'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'테스트 저장 오류'})}):route.continue());
  await staff.getByRole('button',{name:'저장',exact:true}).click();await staff.getByText('테스트 저장 오류',{exact:true}).waitFor();assert.equal(await staff.getByLabel('제목',{exact:true}).inputValue(),'10월 모임 공지 · 수정');
  await staff.unroute('**/api/notices');await staff.getByRole('button',{name:'저장',exact:true}).click();await staff.getByText('공지를 수정했습니다.',{exact:true}).waitFor();assert.equal(await staff.locator('.notice-item').count(),1);
  await member.getByRole('button',{name:'새로고침',exact:true}).click();await member.getByRole('heading',{name:'10월 모임 공지 · 수정',exact:true}).waitFor();assert.match(await member.locator('.notice-meta').innerText(),/수정/);assert.equal(await member.evaluate(()=>window.noticeInjected),undefined);
  for(const width of [1280,360])for(const [role,page] of [['staff',staff],['member',member]]){
   await page.setViewportSize({width,height:900});const nav=page.locator(width===360?'.mobile-nav':'.sidebar nav');
   await nav.getByRole('button',{name:width===360&&role==='staff'?/일정$/:/대시보드$/}).click();
   await nav.getByRole('button',{name:/공지사항$/}).click();await page.getByRole('heading',{name:'공지사항',exact:true}).waitFor();await page.getByRole('heading',{name:'10월 모임 공지 · 수정',exact:true}).waitFor();
   if(width===360){const labels=await nav.locator('button span').evaluateAll(nodes=>nodes.map(el=>({text:el.textContent,nowrap:getComputedStyle(el).whiteSpace==='nowrap',fits:el.scrollWidth<=el.clientWidth+1})));assert.ok(labels.every(label=>label.nowrap&&label.fits),JSON.stringify(labels));assert.equal(labels.length,5)}
   await layout(page,role,width);
  }
  await staff.getByRole('button',{name:'10월 모임 공지 · 수정 수정',exact:true}).click();await staff.getByLabel('제목',{exact:true}).fill('취소될 제목');await staff.getByRole('button',{name:'취소',exact:true}).click();assert.equal(await staff.getByRole('heading',{name:'취소될 제목',exact:true}).count(),0);
  assert.deepEqual(errors,[]);writeFileSync('output/notices-qa/browser-result.json',JSON.stringify({ok:true,checks,pageErrors:errors,verified:['create','edit','member-read','staff-only-controls','failed-save-draft','cancel','plain-text','navigation']},null,2));console.log('공지 브라우저 검증 통과: 작성·수정·일반회원 조회·오류 시 입력 보존·취소·PC 1280px/모바일 360px');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});

// Run against: node scripts/vote-browser-test-server.mjs --operations
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {mkdirSync,writeFileSync}=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],measurements=[];
 page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
 try{
  mkdirSync('output/operations-qa',{recursive:true});
  await page.goto('http://127.0.0.1:5188/staff?view=operations');
  const rows=page.locator('.operations-table tbody tr');await rows.first().waitFor();assert.equal(await rows.count(),6);
  await page.getByText('테스트 회원 (climber)',{exact:true}).waitFor();
  for(const width of [1280,360]){
   await page.setViewportSize({width,height:900});
   const batch=rows.filter({has:page.getByText('출석 변경 요청',{exact:true})});
   assert.match(await batch.innerText(),/불참 → 출석 3건/);
   await batch.getByText('변경 8건 상세',{exact:true}).click();assert.equal(await batch.locator('.operation-details li').count(),8);
   await batch.locator('.operation-target-details > summary').click();
   const layout=await page.locator('.operations-table').evaluate(el=>({pageWidth:innerWidth,pageScroll:document.documentElement.scrollWidth,cardWidth:el.clientWidth,cardScroll:el.scrollWidth,targetWidth:el.querySelector('.operation-target').getBoundingClientRect().width}));
   assert.ok(layout.pageScroll<=width);assert.ok(layout.cardScroll<=layout.cardWidth+1);if(width===1280)assert.ok(layout.targetWidth<=143);
   measurements.push(layout);await page.screenshot({path:`output/operations-qa/${width}-expanded.png`,fullPage:true});
   await batch.getByText('변경 8건 상세',{exact:true}).click();await batch.locator('.operation-target-details > summary').click();
   await page.screenshot({path:`output/operations-qa/${width}.png`,fullPage:true});
  }
  await page.setViewportSize({width:1280,height:900});
  const batch=rows.filter({has:page.getByText('출석 변경 요청',{exact:true})});
  await batch.getByRole('button',{name:'확인',exact:true}).click();await batch.locator('.review-state.checked').waitFor();
  await batch.getByRole('button',{name:'읽음',exact:true}).click();await batch.locator('.review-state.read').waitFor();
  await batch.getByRole('button',{name:'삭제',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.operations-table tbody tr').length===5);
  await rows.nth(0).getByRole('checkbox').check();await rows.nth(1).getByRole('checkbox').check();
  await page.getByRole('button',{name:/선택 삭제/}).click();await page.waitForFunction(()=>document.querySelectorAll('.operations-table tbody tr').length===3);
  // Exercise page boundaries with fictional response data; never write to production.
  const month=new Date().toISOString().slice(0,7),otherMonth=month==='2026-08'?'2026-07':'2026-08';
  const base={action_at:month+'-10T01:00:00Z',operator_id:'TEST_STAFF',operator_name:'테스트 운영진',action_type:'출석 수정 요청',target:'TEST_STAFF',before_value:'absent',after_value:'attended',request_content:'페이지 테스트',status:'completed',review_status:'new'};
  const hidden=['요청 승인','요청 일괄 승인'].map((action_type,i)=>({...base,log_id:'hidden-'+i,operator_id:'main-program',operator_name:'메인 프로그램',action_type}));
  let fixture=[],lastDeleted=[];
  await page.route('**/api/operations?*',route=>route.fulfill({json:{rows:[...hidden,...fixture],months:[month,otherMonth]}}));
  await page.route('**/api/operations',async route=>{
   const body=route.request().postDataJSON();lastDeleted=body.log_ids||[body.log_id];
   fixture=fixture.filter(row=>!lastDeleted.includes(row.log_id));await route.fulfill({json:{ok:true}});
  });
  const pager=page.getByRole('navigation',{name:'변경 기록 페이지'});
  for(const count of [0,10,11,21]){
   fixture=Array.from({length:count},(_,i)=>({...base,log_id:'page-'+i}));
   // Main-program rejections and staff approvals stay visible.
   if(count){fixture[0]={...fixture[0],operator_id:'main-program',operator_name:'메인 프로그램',action_type:'요청 반려'};fixture[1]={...fixture[1],action_type:'요청 승인'}}
   await page.reload();await page.waitForFunction(()=>!document.querySelector('.operations-table')?.textContent.includes('불러오는 중'));
   assert.equal(await rows.count(),Math.min(count,10));assert.match(await page.locator('.operations-filter').innerText(),new RegExp(count+'건'));
   assert.equal(await pager.count(),count>10?1:0);
   assert.equal(await rows.filter({hasText:'요청 일괄 승인'}).count(),0);
   if(count)assert.equal(await rows.filter({hasText:'요청 반려'}).count(),1);
   if(count>10){
    await page.locator('.selection-toolbar').getByRole('checkbox').check();assert.equal(await rows.locator('input:checked').count(),10);
    await pager.getByRole('button',{name:'다음',exact:true}).click();assert.equal(await rows.locator('input:checked').count(),0);
    assert.equal(await rows.count(),Math.min(count-10,10));
    await pager.getByRole('button',{name:'이전',exact:true}).click();assert.equal(await rows.count(),10);
    for(const width of [1280,360]){
     await page.setViewportSize({width,height:900});
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     await pager.scrollIntoViewIfNeeded();await page.screenshot({path:`output/operations-qa/pagination-${count}-${width}.png`});
    }
   }
  }
  await pager.getByRole('button',{name:'다음',exact:true}).click();await pager.getByRole('button',{name:'다음',exact:true}).click();
  assert.equal(await rows.count(),1);assert.equal(await pager.getByRole('button',{name:'다음',exact:true}).isDisabled(),true);
  await rows.first().getByRole('checkbox').check();await page.getByRole('button',{name:/선택 삭제/}).click();
  await page.waitForFunction(()=>document.querySelector('.operations-pagination')?.textContent.includes('2 / 2'));
  assert.deepEqual(lastDeleted,['page-20']);assert.equal(await rows.count(),10);
  await page.getByLabel('조회 월').selectOption(otherMonth);await page.waitForFunction(()=>document.querySelector('.operations-pagination')?.textContent.includes('1 / 2'));
  assert.equal(await rows.locator('input:checked').count(),0);
  assert.deepEqual(errors,[]);writeFileSync('output/operations-qa/results.json',JSON.stringify({ok:true,measurements,errors,verified:['detail expansion','raw ID expansion','checked','read','delete','bulk delete','0/10/11/21 row boundaries','main-program approvals hidden','page-local selection','last-page deletion','month resets page','360/1280 pagination']},null,2));
  console.log(JSON.stringify({ok:true,measurements,errors}));
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});

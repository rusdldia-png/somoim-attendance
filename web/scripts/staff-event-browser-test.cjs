const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1280,height:900}});try{
 await page.route('**/api/requests',route=>route.fulfill({json:{ok:true}}));
 for(const view of ['dashboard','schedule']){
 await page.goto('http://127.0.0.1:5188/staff?view='+view);
 for(const width of [1280,360]){
 await page.setViewportSize({width,height:900});
 await page.locator('.days>button').first().click();
 const selectedDate=await page.locator('.days>button[aria-pressed="true"]').getAttribute('aria-label');
 const button=page.locator('.day-panel-add button');await button.waitFor();
 const panel=await page.locator('.day-panel').boundingBox(),action=await button.boundingBox();assert.ok(action.x>=panel.x&&action.x+action.width<=panel.x+panel.width+1);
 const cells=await page.locator('.days>button,.days>i').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().width));assert.ok(Math.max(...cells)-Math.min(...cells)<2);
 require('node:fs').mkdirSync('output/staff-calendar-qa',{recursive:true});await page.screenshot({path:`output/staff-calendar-qa/${view}-${width}.png`,fullPage:true});
 await button.click();
 const modal=page.locator('.modal');await modal.getByRole('heading',{name:'모임 추가',exact:true}).waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 const box=await modal.locator('form').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+1);
 assert.equal(Number((await modal.locator('[name="event_date"]').inputValue()).slice(8)),Number(selectedDate.match(/월 (\d+)일/)[1]));
 await modal.locator('[name="place"]').fill('테스트 암장');await modal.locator('[name="event_time"]').selectOption('15:30');
 assert.equal(await modal.locator('[name="event_time"] option').count(),49);const times=await modal.locator('[name="event_time"] option').evaluateAll(nodes=>nodes.map(n=>n.value).filter(Boolean));assert.ok(times.every(time=>/^\d{2}:(00|30)$/.test(time)));const sent=page.waitForRequest(r=>r.url().endsWith('/api/requests')&&r.method()==='POST');await modal.getByRole('button',{name:'모임 추가',exact:true}).click();assert.equal((await sent).postDataJSON().request_type,'event_add');await modal.getByText(/자동 등록됩니다/).last().waitFor();await modal.getByRole('button',{name:'×'}).click();
 }
 }
 await page.goto('http://127.0.0.1:5188/member?view=schedule');await page.locator('.days').waitFor();assert.equal(await page.locator('.day-panel-add').count(),0);
 console.log('PASS dashboard/schedule date-panel add, selected-date value, 1280/360 cells/layout, submit/close, member boundary');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});


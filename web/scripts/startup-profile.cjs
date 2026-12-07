// Read-only live startup measurement. No account or business-data writes.
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const out=path.resolve(__dirname,'../outputs/startup-profile');
fs.mkdirSync(out,{recursive:true});
async function measure(browser,url,label,existingContext){
 const context=existingContext||await browser.newContext({viewport:{width:1280,height:900}});
 const page=await context.newPage(),cdp=await context.newCDPSession(page);
 await cdp.send('Network.enable');await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});await cdp.send('Performance.enable');
 const responses=[],pending=[];
 page.on('response',response=>{pending.push((async()=>{const h=await response.allHeaders();let size=0;try{size=(await response.body()).length}catch{}responses.push({url:response.url().replace(/([?&]v=)[^&]+/,'$1VERSION'),status:response.status(),type:h['content-type'],encoding:h['content-encoding']||'identity',decoded:size});})())});
 await page.addInitScript(()=>{
  window.__startup={longTasks:[],json:[],ready:0};
  new PerformanceObserver(list=>window.__startup.longTasks.push(...list.getEntries().map(x=>({start:x.startTime,duration:x.duration})))).observe({type:'longtask',buffered:true});
  const original=Response.prototype.json;Response.prototype.json=async function(){const start=performance.now();const result=await original.call(this);window.__startup.json.push({url:this.url,duration:performance.now()-start});return result};
  new MutationObserver(()=>{const el=document.querySelector('.viewer-data-content');if(el&&!el.hidden&&document.querySelector('.days'))requestAnimationFrame(()=>requestAnimationFrame(()=>{if(!window.__startup.ready)window.__startup.ready=performance.now()}))}).observe(document,{childList:true,subtree:true,attributes:true});
 });
 await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
 await page.locator('.viewer-data-content:not([hidden]) .days').waitFor({timeout:45000});
 await page.waitForFunction(()=>!Array.from(document.querySelectorAll('.public-participant-status')).some(el=>el.textContent.includes('확인 중')),{},{timeout:30000});
 const participantsReady=await page.evaluate(()=>performance.now());
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('img')).every(img=>img.complete),{},{timeout:30000}).catch(()=>{});
 const imagesReady=await page.evaluate(()=>performance.now());await Promise.allSettled(pending);
 const metrics=await cdp.send('Performance.getMetrics');
 const result=await page.evaluate(()=>({startup:window.__startup,dom:document.querySelectorAll('*').length,navigation:performance.getEntriesByType('navigation').map(x=>x.toJSON()),resources:performance.getEntriesByType('resource').map(x=>x.toJSON()),paints:performance.getEntriesByType('paint').map(x=>x.toJSON())}));
 result.responses=responses;result.participantsReady=participantsReady;result.imagesReady=imagesReady;result.cdp=Object.fromEntries(metrics.metrics.map(x=>[x.name,x.value]));
 fs.writeFileSync(path.join(out,label+'.json'),JSON.stringify(result,null,2));
 const resources=[...result.navigation,...result.resources],sum=filter=>resources.filter(filter).reduce((n,x)=>n+x.encodedBodySize,0);
 console.log(JSON.stringify({label,ready:result.startup.ready,participantsReady,imagesReady,dom:result.dom,html:sum(x=>x.entryType==='navigation'),js:sum(x=>/\.js(?:\?|$)/.test(x.name)),json:sum(x=>x.name.includes('/api/')&&!x.name.includes('thumb')),api:result.resources.filter(x=>x.name.includes('/api/')&&!x.name.includes('thumb')).map(x=>({path:new URL(x.name).pathname,ms:x.duration,encoded:x.encodedBodySize,decoded:x.decodedBodySize})),scriptMs:result.cdp.ScriptDuration*1000,layoutMs:result.cdp.LayoutDuration*1000,styleMs:result.cdp.RecalcStyleDuration*1000}));
 if(!existingContext)await context.close();else await page.close();
}
(async()=>{const staff=process.argv.includes('--staff'),phase=process.argv.includes('--after')?'after':'before',browser=await chromium.launch({headless:!staff,channel:'chrome'});try{let context;if(staff){context=await browser.newContext({viewport:{width:1280,height:900}});const page=await context.newPage();await page.goto('https://viewer-not-configured.invalid/staff');console.log('STAFF_MEASUREMENT_LOGIN_READY');await page.locator('.viewer-staff .viewer-data-content:not([hidden])').waitFor({timeout:600000});}for(let n=1;n<=3;n++)await measure(browser,'https://viewer-not-configured.invalid/'+(staff?'staff':'member'),'live-'+(staff?'staff':'member')+'-'+phase+'-'+n,context)}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});

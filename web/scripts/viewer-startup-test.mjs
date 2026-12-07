import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=readFileSync('app/page.tsx','utf8');
const loader=source.slice(source.indexOf('function loadPublicParticipants('),source.indexOf('function PublicParticipantList('));
let fetches=0,sessions=0;
const context=vm.createContext({
  publicParticipantCache:new Map(),publicParticipantPending:new Map(),Date,Promise,AbortSignal,encodeURIComponent,
  ensureMemberSession:async()=>{sessions++;},
  fetch:async()=>{fetches++;return {ok:true,json:async()=>({participants:[{display_name:'테스트',app_id:'test',profile_thumb:'/safe-thumb'}]})};},
});
vm.runInContext(ts.transpile(loader,{target:ts.ScriptTarget.ES2022}),context);
const first=context.loadPublicParticipants('event-1'),duplicate=context.loadPublicParticipants('event-1');
assert.equal(first,duplicate,'Concurrent reads must share one request');
assert.equal((await first).length,1);
await context.loadPublicParticipants('event-1');
assert.equal(fetches,2,'A completed person-data response must not bypass a fresh privacy check');
assert.equal(sessions,2,'Session helper is reused; it keeps its own safe cookie bootstrap cache');
await context.loadPublicParticipants('event-2');
assert.equal(fetches,3,'Another selected event loads independently');
assert.doesNotMatch(loader,/new Image/,'Do not preload every participant image');
const calendar=source.slice(source.indexOf('function Calendar('),source.indexOf('function Calendar(')+6000);
assert.doesNotMatch(calendar,/prefetch\(es\)/,'Do not fetch an entire month of participants at startup');
assert.match(source,/\[mode,authChecked,staffSession,dataMonth,fullData\]/);
assert.match(readFileSync('app/public-attendance-lookup.tsx','utf8'),/selected\?\.month===month/);
assert.equal((source.match(/const fullData=/g)||[]).length,1);
assert.match(source,/aria-label="운영진 메뉴"/);
for(const path of ['app/member/page.tsx','app/staff/page.tsx']){
  const route=readFileSync(path,'utf8');
  assert.match(route,/controller\.abort\(\)/);
  assert.match(route,/clearTimeout\(timer\)/);
}
console.log('PASS startup: concurrent request dedup, fresh privacy gating, selected-event only, scope reuse, month guard, mobile menu, bootstrap timeout');

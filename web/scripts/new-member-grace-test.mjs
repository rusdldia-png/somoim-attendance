import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {voteTestRuntime} from './vote-test-runtime.mjs';
const t=await voteTestRuntime({now:Date.parse('2026-09-18T03:00:00Z')});
try{
 const grace=t.load(resolve('app/api/_new-member-grace.ts'));
 for(const join of ['2024-01-01','2026-05-02','2026-08-28']){
  t.controls.queries.length=0;
  assert.equal(await grace.first14Status({member_id:'M',status:'active',join_date:join},{sheets:{}},'2026-09'),'unknown');
  assert.equal(t.controls.queries.length,0,'old onboarding must not scan history');
 }
 assert.equal(await grace.first14Status({status:'active',join_date:'2026-09-08'},{sheets:{}},'2026-09'),'grace');
 console.log('PASS first14 historical warnings removed; current first14 maintained');
}finally{t.close()}

// 빌드·외부 서비스·운영 자료 없이 실행되는 웹 테스트 모음입니다.
// 실행: node scripts/run-unit-tests.mjs  (devDependencies의 typescript 필요)
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const tests=[
  'calendar-month-test','check-type-regression','image-validation-test','monthly-injury-test',
  'new-member-grace-test','operations-test','profile-snapshot-retention-test','public-profile-retention-test',
  'refactor-domain-test','remote-privacy-retention-test','staff-event-request-test','staff-overview-test',
  'suggestion-board-test','suggestion-regression-test','vote-activity-test','vote-client-test','vote-regression-test',
];
let failed=0;
for(const name of tests){
  const started=Date.now();
  const result=spawnSync(process.execPath,['--experimental-strip-types','--no-warnings',join('scripts',name+'.mjs')],{cwd:root,encoding:'utf8',timeout:120000});
  const ok=result.status===0;
  if(!ok)failed++;
  console.log(`${ok?'PASS':'FAIL'} ${name} (${Date.now()-started}ms)`);
  if(!ok)console.log((result.stderr||result.stdout||'').split('\n').slice(-15).join('\n'));
}
console.log(`\n${tests.length-failed}/${tests.length} 통과`);
process.exitCode=failed?1:0;

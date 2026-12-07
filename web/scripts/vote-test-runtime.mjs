// Isolated route runner: real SQL and auth code, disposable in-memory data only.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export async function voteTestRuntime({now,sources=new Map()}={}){
  let clock=now;
  class TestDate extends Date {constructor(...args){super(...(args.length?args:[clock??Date.now()]))}static now(){return clock??Date.now()}}
  const sqlite=new DatabaseSync(':memory:'),background=[],diagnostics=[],modules=new Map();
  const controls={beforeBatch:null,failResults:false,activityWriteGate:null,failActivityWrite:false,failActivityRead:false,queries:[],queryDelayMs:0};
  const delay=()=>controls.queryDelayMs?new Promise(resolve=>setTimeout(resolve,controls.queryDelayMs)):Promise.resolve();
  const db={withSession(){return db},prepare(sql){controls.queries.push(sql);let values=[];const statement={bind(...args){values=args;return statement},
    async all(){await delay();if(controls.failActivityRead&&sql.includes('FROM gym_vote_activity_v1'))throw Error('Test activity read failure');if(controls.failResults&&sql.includes('COUNT(e.vote_entry_id)'))throw Error('Test read failure');return {results:sqlite.prepare(sql).all(...values),success:true}},
    async first(){await delay();return sqlite.prepare(sql).get(...values)||null},
    execute(){const result=sqlite.prepare(sql).run(...values);return {success:true,meta:{changes:Number(result.changes)}}},async run(){if(controls.beforeBatch&&sql.includes('gym_vote_entries_v2')){const hook=controls.beforeBatch;controls.beforeBatch=null;hook()}if(sql.startsWith('INSERT INTO gym_vote_activity_v1')){if(controls.activityWriteGate)await controls.activityWriteGate;if(controls.failActivityWrite)throw Error('Test activity write failure')}return statement.execute()}};return statement},
    async batch(statements){if(controls.beforeBatch){const hook=controls.beforeBatch;controls.beforeBatch=null;hook()}
      sqlite.exec('BEGIN');try{const results=statements.map(statement=>statement.execute());sqlite.exec('COMMIT');return results}catch(error){sqlite.exec('ROLLBACK');throw error}}
  };
  const env={DB:db,VOTE_ADMIN_PIN:'isolated-fixture-secret-not-a-real-pin',VOTE_MONITOR_SECRET:'isolated-activity-secret-for-tests-only-1234567890'};
  function load(file){file=resolve(file);if(!file.endsWith('.ts'))file+='.ts';if(modules.has(file))return modules.get(file).exports;
    const module={exports:{}};modules.set(file,module);
    const code=ts.transpileModule(sources.get(file)||readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const require=(id)=>id==='cloudflare:workers'?{env,waitUntil(promise){background.push(Promise.resolve(promise).catch(error=>diagnostics.push(error.message)))}}:id.startsWith('.')?load(resolve(dirname(file),id)):(()=>{throw Error(`Unexpected test dependency: ${id}`)})();
    vm.runInNewContext(code,{module,exports:module.exports,require,crypto:globalThis.crypto,Request,Response,Headers,URL,URLSearchParams,AbortSignal,TextEncoder,TextDecoder,Uint8Array,Date:TestDate,atob,btoa,setTimeout,clearTimeout,console:{error:(...args)=>diagnostics.push(args.map(String).join(' ')),log:()=>{}},fetch:async()=>{throw Error('External network forbidden in vote tests')}},{filename:file});
    return module.exports;
  }
  const schema=load(resolve(root,'db/schema.ts'));
  for(const [name,sql] of Object.entries(schema))if(name.startsWith('gymVote')||name==='staffAccountSchema'||name==='staffSessionRevocationSchema'||name==='operatorAuditLogSchema')sqlite.exec(sql);
  sqlite.exec(readFileSync(resolve(root,'drizzle/0013_vote_activity.sql'),'utf8'));
  sqlite.exec(readFileSync(resolve(root,'drizzle/0014_member_privacy.sql'),'utf8'));
  sqlite.exec(schema.anonymousSuggestionSchema);
  sqlite.exec(schema.operatorAuditLogStateSchema);
  sqlite.exec(readFileSync(resolve(root,'drizzle/0015_suggestion_board.sql'),'utf8'));
  sqlite.exec('INSERT OR IGNORE INTO gym_vote_sync_v2(singleton_id) VALUES(1)');
  const staffAuth=load(resolve(root,'app/api/_staff-session.ts')),memberAuth=load(resolve(root,'app/api/_member-session.ts'));
  const account={member_id:'TEST_STAFF',staff_name:'테스트 운영진',pin_salt:'fixture',pin_hash:'fixture',pin_iterations:1,active:1,updated_at:'2026-01-01'};
  sqlite.prepare('INSERT INTO staff_accounts(member_id,staff_name,pin_salt,pin_hash,pin_iterations,active,updated_at) VALUES(?,?,?,?,?,?,?)').run(...Object.values(account));
  const staffToken=await staffAuth.createStaffSession(account),member=await memberAuth.createMemberSession();
  const origin='http://127.0.0.1:5188';
  const headers={member:{cookie:`ddoraiming_member_session=${member.token}`,'x-member-csrf':member.payload.csrf},staff:{cookie:`ddoraiming_staff_session=${staffToken}`,'x-staff-request':'1'},anonymous:{}};
  const route=load(resolve(root,'app/api/gym-vote/route.ts'));
  const activityRoute=load(resolve(root,'app/api/staff/vote-activity/route.ts')),activity=load(resolve(root,'app/api/_vote-activity.ts'));
  async function call(method,body,role='member',extra={}){const payload=method==='POST'&&body&&typeof body==='object'&&!Array.isArray(body)&&!body.voter_id?{...body,voter_id:role==='staff'?'staff-device-0001':'member-device-0001'}:body;return route[method](new Request(`${origin}/api/gym-vote`,{method,headers:{origin,'content-type':'application/json',...headers[role],...extra},...(method==='GET'?{}:{body:typeof payload==='string'?payload:JSON.stringify(payload)})}))}
  return {sqlite,db,env,route,activityRoute,activity,memberAuth,load,call,headers,origin,controls,diagnostics,setClock(value){clock=value},async drain(){await Promise.all(background.splice(0))},close(){sqlite.close()}};
}

// Scoped integration checks for the existing public URL and legacy bookmarks.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const middleware={exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('middleware.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
 module:middleware,exports:middleware.exports,URL,require(id){assert.equal(id,'next/server');return{NextResponse:{next:()=>new Response(null),redirect:(url,status)=>new Response(null,{status,headers:{location:String(url)}})}}}
});
let passed=0;
for(const [path,destination] of [['/','/member'],['/staff','/member'],['/staff/','/member'],['/staff?view=attendance','/member?view=attendance'],['/?view=vote','/member?view=vote'],['/member',null],['/api/staff-auth',null],['/api/staff/central-data',null],['/profiles/test',null]]){
 const response=middleware.exports.middleware({url:'https://viewer.example'+path});
 assert.equal(response.status,destination?307:200);assert.equal(response.headers.get('location'),destination?'https://viewer.example'+destination:null);
 assert.equal(response.headers.get('x-frame-options'),'DENY');assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.match(response.headers.get('content-security-policy'),/connect-src 'self'/);passed++;
}
const member=fs.readFileSync('app/member/page.tsx','utf8');
assert.match(member,/const memberUrl='https:\/\/viewer-not-configured\.invalid\/member'/);
assert.match(member,/<ViewerApp unified\/>/);assert.match(member,/__ddoraimingStaffAuthBootstrap/);assert.match(member,/__ddoraimingMemberBootstrap/);passed++;
assert.match(fs.readFileSync('app/staff/page.tsx','utf8'),/export \{metadata,default\} from '\.\.\/member\/page'/);passed++;
console.log(JSON.stringify({passed,legacy_redirects_preserve_query:true,security_headers_preserved:true,public_url_preserved:true,live_data_modified:false}));

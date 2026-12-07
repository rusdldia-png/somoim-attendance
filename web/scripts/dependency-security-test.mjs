import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const require=createRequire(resolve('package.json'));
const lint=createRequire(require.resolve('eslint-config-next'));
const plugin=createRequire(lint.resolve('@next/eslint-plugin-next'));
const glob=createRequire(plugin.resolve('fast-glob'));
const micromatch=createRequire(glob.resolve('micromatch'));
const braces=micromatch('braces');
let passed=0;
assert.deepEqual(braces.expand('src/{a,b}/{1..3}.js'),['src/a/1.js','src/a/2.js','src/a/3.js','src/b/1.js','src/b/2.js','src/b/3.js']);passed++;
assert.equal(braces.compile('src/{a,b}.js'),'src/(a|b).js');passed++;
assert.equal(braces.stringify(braces.parse('src/{a,b}.js')),'src/{a,b}.js');passed++;
for(const pattern of ['{'.repeat(2000)+'a'+'}'.repeat(2000),'{'.repeat(2000)+'a','('.repeat(2000)+'a'+')'.repeat(2000)]){
 for(const method of ['parse','compile','expand','stringify']){assert.throws(()=>braces[method](pattern),error=>error instanceof SyntaxError&&/maximum nesting depth/.test(error.message));passed++}
}
let ast={type:'text',value:'a'};for(let i=0;i<5000;i++)ast={type:'root',nodes:[ast]};
for(const method of ['compile','expand','stringify']){assert.throws(()=>braces[method](ast),/maximum nesting depth/);passed++}
const shallow=braces.parse('{a,b}');assert.deepEqual(braces.expand(shallow),['a','b']);passed++;
console.log(JSON.stringify({passed,package:'braces@3.0.3',mitigation:'bounded parser and AST walkers',upstream_patched_release:false,production_requests:0}));

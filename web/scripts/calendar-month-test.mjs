import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';import ts from 'typescript';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),file=new URL('../app/page.tsx',import.meta.url),source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile('page.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),node=ast.statements.find(x=>ts.isFunctionDeclaration(x)&&x.name?.text==='MonthNav');
const module={exports:{}},code=ts.transpileModule(node.getText(ast)+'\nexports.MonthNav=MonthNav;',{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const context={module,exports:module.exports,require,events:[]};vm.runInNewContext(code,context);let checked=0;
for(const [month,previous,next]of [['2026-10','2026-09','2026-11'],['2026-12','2026-11','2027-01'],['2027-01','2026-12','2027-02'],['2028-02','2028-01','2028-03']]){
 let selected;const tree=module.exports.MonthNav({month,set:x=>selected=x,calendar:true}),[prev,select,forward]=tree.props.children;
 assert.equal(prev.props.disabled,false);assert.equal(forward.props.disabled,false);forward.props.onClick();assert.equal(selected,next);prev.props.onClick();assert.equal(selected,previous);assert.ok(select.props.children.some(x=>x.props.value===next));checked++;
}
context.events=[{event_date:'2026-08-01'},{event_date:'2026-10-01'}];let selected;const normal=module.exports.MonthNav({month:'2026-10',set:x=>selected=x});assert.equal(normal.props.children[2].props.disabled,true);normal.props.children[0].props.onClick();assert.equal(selected,'2026-08');checked++;
for(const name of ['Calendar','StaffVoteMonthCalendar']){const fn=ast.statements.find(x=>ts.isFunctionDeclaration(x)&&x.name?.text===name);assert.match(fn.getText(ast),/<MonthNav calendar month=\{month\}/);checked++}
console.log(JSON.stringify({passed:checked,total:checked,empty_future_month:true,year_rollover:true,non_calendar_limits_preserved:true}));

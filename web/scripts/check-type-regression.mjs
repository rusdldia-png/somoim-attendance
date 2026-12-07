// Compare all changed tracked source and exclude new source from the HEAD baseline.
import ts from 'typescript';
import {execFileSync} from 'node:child_process';
import {resolve,relative} from 'node:path';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}),canonical=p=>resolve(p).toLowerCase();
const config=ts.readConfigFile('tsconfig.json',ts.sys.readFile).config,parsed=ts.parseJsonConfigFileContent(config,ts.sys,process.cwd());
const tracked=new Set(git('ls-files').trim().split(/\r?\n/).map(canonical));
const changes=git('diff','HEAD','--name-only','--','*.ts','*.tsx').trim().split(/\r?\n/).filter(p=>p&&tracked.has(canonical(p)));
const originals=new Map(changes.map(p=>[canonical(p),git('show',`HEAD:${p}`)]));
const current=new Set(parsed.fileNames.filter(p=>!p.includes('node_modules')&&!p.includes('/.next/')&&!p.includes('\\.next\\')).map(canonical));
function diagnostics(baseline){const host=ts.createCompilerHost(parsed.options),read=host.readFile;host.readFile=p=>baseline&&originals.has(canonical(p))?originals.get(canonical(p)):read(p);
 const files=baseline?parsed.fileNames.filter(p=>tracked.has(canonical(p))||!current.has(canonical(p))):parsed.fileNames;
 const program=ts.createProgram(files,{...parsed.options,noEmit:true,incremental:false},host);
 return ts.getPreEmitDiagnostics(program).map(d=>`${d.file?relative(process.cwd(),d.file.fileName):''}:${d.code}:${ts.flattenDiagnosticMessageText(d.messageText,' ')}`)}
const before=diagnostics(true),after=diagnostics(false),remaining=[...before],added=[];
for(const diagnostic of after){const index=remaining.indexOf(diagnostic);if(index<0)added.push(diagnostic);else remaining.splice(index,1)}
console.log(JSON.stringify({baseline_errors:before.length,current_errors:after.length,new_errors:added},null,2));if(added.length)process.exitCode=1;

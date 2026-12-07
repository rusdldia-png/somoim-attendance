'use strict';

const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Module}=require('node:module');
const {DatabaseSync}=require('node:sqlite');

const arg=name=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:null};
const root=path.resolve(arg('--distribution-root')||process.cwd());
const versionFile=path.join(root,'version.json');
const emptyTemplate=fs.existsSync(versionFile)&&JSON.parse(fs.readFileSync(versionFile,'utf8').replace(/^\uFEFF/,'')).distribution_mode==='crew_template';
const modules=path.join(root,'node_modules'),browserRoot=path.join(root,'runtime','browsers');
process.env.NODE_PATH=modules;process.env.PLAYWRIGHT_BROWSERS_PATH=browserRoot;Module._initPaths();

const checks=[];
function check(name,ok,details=''){checks.push({name,ok:Boolean(ok),details});if(!ok)process.exitCode=1;}
function exists(relative){return fs.existsSync(path.join(root,...relative.split('/')))}

async function main(){
  const required=['크루 출석관리.exe','runtime/node.exe','src/stage3_server.cjs','src/stage3_features.cjs','src/stage3_export.mjs','data/attendance_stage3.sqlite','config.json','assets/default_face.svg','scripts/windows_ocr.ps1','node_modules/playwright/package.json','node_modules/playwright-core/package.json','node_modules/sharp/package.json','src/xlsx_writer.cjs'];
  for(const item of required)check(`필수 파일: ${item}`,exists(item));
  const sharpNative=exists('node_modules/@img/sharp-win32-x64/lib')&&fs.readdirSync(path.join(root,'node_modules','@img','sharp-win32-x64','lib')).some(name=>name.endsWith('.node'));
  check('Sharp Windows x64 네이티브 모듈',sharpNative);
  try{
    const sharpVersion=JSON.parse(fs.readFileSync(path.join(root,'node_modules','sharp','package.json'),'utf8')).version;
    const nativeVersion=JSON.parse(fs.readFileSync(path.join(root,'node_modules','@img','sharp-win32-x64','package.json'),'utf8')).version;
    check('Sharp JavaScript/네이티브 버전 일치',sharpVersion===nativeVersion,`sharp ${sharpVersion} / native ${nativeVersion}`);
  }catch(error){check('Sharp JavaScript/네이티브 버전 일치',false,error.message)}
  const browserCandidates=[];if(exists('runtime/browsers'))for(const dir of fs.readdirSync(browserRoot,{recursive:true}))if(/(?:chrome|chrome-headless-shell)\.exe$/i.test(String(dir)))browserCandidates.push(String(dir));
  check('Playwright Chromium 실행 파일',browserCandidates.length>0,browserCandidates[0]||'');

  let sharp;try{sharp=require('sharp');const png=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="blue"/></svg>')).png().toBuffer();check('Sharp 로드와 이미지 처리',png.length>0,`${png.length} bytes`);}catch(error){check('Sharp 로드와 이미지 처리',false,error.message)}
  try{const {createWorkbook}=require('./xlsx_writer.cjs');const out=createWorkbook([{name:'검사',headers:['a'],rows:[[1]]}]);check('Excel 내보내기 모듈 로드',out.subarray(0,2).toString()==='PK');}catch(error){check('Excel 내보내기 모듈 로드',false,error.message)}

  const sourceDb=path.join(root,'data','attendance_stage3.sqlite'),tempDb=path.join(os.tmpdir(),`ddoraiming_portability_${process.pid}_${Date.now()}.sqlite`);
  try{fs.copyFileSync(sourceDb,tempDb);const db=new DatabaseSync(tempDb);const members=Number(db.prepare('SELECT COUNT(*) n FROM members').get().n);db.exec('BEGIN IMMEDIATE; CREATE TABLE __portability_write_test(value TEXT); INSERT INTO __portability_write_test VALUES(\'ok\'); ROLLBACK;');db.close();check('SQLite 복사본 읽기/쓰기',emptyTemplate?members===0:members>0,`회원 ${members}명${emptyTemplate?' (빈 크루 시작본)':''}`);}catch(error){check('SQLite 복사본 읽기/쓰기',false,error.message)}finally{try{fs.rmSync(tempDb,{force:true})}catch{}}

  try{const probe=path.join(root,'data',`.write_test_${process.pid}`);fs.writeFileSync(probe,'ok');fs.rmSync(probe);check('배포 data 폴더 쓰기 권한',true);}catch(error){check('배포 data 폴더 쓰기 권한',false,error.message)}

  try{const {chromium}=require('playwright');let expected='';try{expected=chromium.executablePath()}catch{}const executable=[expected,...browserCandidates.map(item=>path.join(browserRoot,item))].find(item=>item&&fs.existsSync(item));check('수집기가 사용할 내장 Chromium 경로',Boolean(executable),executable||expected);if(executable){const browser=await chromium.launch({executablePath:executable,headless:true});const page=await browser.newPage();await page.goto('data:text/html,<title>portable</title>');check('내장 Chromium 실제 실행',(await page.title())==='portable',executable);await browser.close();}}catch(error){check('내장 Chromium 실제 실행',false,error.message)}

  const textExtensions=new Set(['.cjs','.js','.mjs','.json','.ps1','.txt','.md']);const absoluteHits=[];
  function scan(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory()){if(!['data','backup','output','runtime','node_modules'].includes(entry.name))scan(full);continue}if(!textExtensions.has(path.extname(entry.name).toLowerCase())||entry.name==='stage3_distribution_verify.cjs')continue;let text='';try{text=fs.readFileSync(full,'utf8')}catch{continue}if(/[A-Z]:\\Users\\|C:\\Users\\User|\/Users\/|GPT 전용|GPT 참고용/i.test(text))absoluteHits.push(path.relative(root,full));}}
  scan(root);check('실행 파일의 사용자별 절대경로 없음',absoluteHits.length===0,absoluteHits.join(', '));
  console.log(JSON.stringify({ok:checks.every(item=>item.ok),root,node:process.version,arch:process.arch,platform:process.platform,checks},null,2));
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1});

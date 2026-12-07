'use strict';
// 크루 설정 JSON 파일로 PC·웹 설정을 한 번에 만듭니다. 키·비밀번호는 받지 않습니다.
const fs=require('node:fs'),path=require('node:path');
const {save,webSourceDir}=require('./crew_settings.cjs');
const arg=name=>{const i=process.argv.indexOf(name);return i<0?'':process.argv[i+1]||''};
try{
  const root=path.resolve(arg('--project-root')||path.join(__dirname,'..'));
  const version=JSON.parse(fs.readFileSync(path.join(root,'version.json'),'utf8').replace(/^\uFEFF/,''));
  if(version.distribution_mode!=='crew_template')throw Error('새 크루용 전달본에서만 실행할 수 있습니다. 기존 운영본은 변경하지 않습니다.');
  const input=arg('--settings');if(!input)throw Error('사용법: node src/configure_crew.cjs --settings 크루설정.json');
  const values=JSON.parse(fs.readFileSync(path.resolve(input),'utf8').replace(/^\uFEFF/,''));
  const config=save(root,values);
  console.log(JSON.stringify({ok:true,name:config.name,monthly_required:config.monthly_required,config_path:path.join(root,'config/crew.json'),web_config_written:fs.existsSync(path.join(webSourceDir(root),'app/crew-config.ts'))},null,2));
}catch(error){console.error(error.message);process.exitCode=1;}

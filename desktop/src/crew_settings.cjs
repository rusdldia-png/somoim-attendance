'use strict';
const fs=require('node:fs'),path=require('node:path');
const defaults={name:'우리 크루',monthly_required:2,effective_month:'2026-01',grace_days:14,group_url:'',group_page_id:''};
function validate(value){
  const name=String(value.name||'').trim(),monthly_required=Number(value.monthly_required),effective_month=String(value.effective_month||'');
  if(!name||name.length>40||/[<>\x00-\x1f]/.test(name))throw Error('크루명은 1~40자로 입력해 주세요.');
  if(!Number.isInteger(monthly_required)||monthly_required<1||monthly_required>31)throw Error('월 출석 기준은 1~31회입니다.');
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(effective_month))throw Error('적용 시작월을 확인해 주세요.');
  let group_url='',group_page_id='';
  if(String(value.group_url||'').trim()){
    const url=new URL(String(value.group_url).trim());
    if(url.protocol!=='https:'||!['www.somoim.co.kr','somoim.co.kr'].includes(url.hostname)||url.username||url.password||url.search||url.hash)throw Error('소모임의 HTTPS 크루 주소를 입력해 주세요.');
    group_page_id=url.pathname.replace(/^\/|\/$/g,'');
    if(!/^[a-zA-Z0-9-]{8,100}$/.test(group_page_id))throw Error('크루 주소의 모임 ID를 확인해 주세요.');
    group_url='https://www.somoim.co.kr/'+group_page_id;
  }
  const viewer_base_url=String(value.viewer_base_url||'').trim(),site_project_id=String(value.site_project_id||'').trim();
  if(site_project_id&&!/^[a-zA-Z0-9_-]{1,100}$/.test(site_project_id))throw Error('project_id에는 영문·숫자·_·-만 쓸 수 있습니다.');
  let origin='';
  if(viewer_base_url){const u=new URL(viewer_base_url);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||u.hostname.endsWith('.invalid'))throw Error('웹뷰 주소는 https://로 시작하는 기본 주소만 입력해 주세요.');origin=u.origin;}
  return{name,monthly_required,effective_month,grace_days:14,group_url,group_page_id,viewer_base_url:origin,site_project_id};
}
// 저장소 구조(desktop/ + web/)와 예전 전달본 구조(프로그램/ + 웹소스/)를 모두 지원합니다.
function webSourceDir(root){return['../web','../웹소스'].map(p=>path.resolve(root,p)).find(p=>fs.existsSync(path.join(p,'app')))||path.resolve(root,'../web');}
function load(root){const p=path.join(root,'config/crew.json');return fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):defaults;}
function save(root,value){
  const c=validate(value),web=webSourceDir(root),existing=load(root),dbFile=path.join(root,'data/attendance_stage3.sqlite');
  if(fs.existsSync(dbFile)&&fs.existsSync(path.join(root,'config/crew.json'))){const{DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(dbFile,{readOnly:true});try{if(db.prepare('SELECT COUNT(*) n FROM members').get().n>0&&(existing.group_url!==c.group_url||existing.monthly_required!==c.monthly_required||existing.effective_month!==c.effective_month))throw Error('회원 등록 후에는 이 첫 설정 화면에서 수집 크루·출석 기준을 변경할 수 없습니다. 별도 복사본과 백업으로 인계해 주세요.');}finally{db.close();}}
  fs.mkdirSync(path.join(root,'config'),{recursive:true});
  const write=(p,o)=>fs.writeFileSync(p,JSON.stringify(o,null,2));
  write(path.join(root,'config/crew.json'),c);
  write(path.join(root,'config.json'),{group_name:c.name,group_url:c.group_url,group_page_id:c.group_page_id,browser_timeout_ms:30000});
  write(path.join(root,'config/handover.json'),{mode:'crew_template',owner:'recipient',viewer_base_url:c.viewer_base_url,site_project_id:c.site_project_id});
  if(fs.existsSync(path.join(web,'app'))){
    fs.writeFileSync(path.join(web,'app/crew-config.ts'),'// 첫 설정에서 생성합니다. 변경 후 웹을 다시 빌드·배포하세요.\nexport const CREW='+JSON.stringify({name:c.name,monthlyRequired:c.monthly_required,effectiveMonth:c.effective_month,graceDays:14})+' as const;\n');
    const manifest=path.join(web,'public/manifest.webmanifest');if(fs.existsSync(manifest)){const m=JSON.parse(fs.readFileSync(manifest,'utf8'));m.name=c.name+' 출석관리';m.short_name=c.name;write(manifest,m);}
  }
  return c;
}
module.exports={defaults,validate,load,save,webSourceDir};

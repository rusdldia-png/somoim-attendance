'use strict';
const fs=require('node:fs'),path=require('node:path');
const i=process.argv.indexOf('--project-root');
const root=path.resolve(i>=0?process.argv[i+1]:path.join(__dirname,'..'));
// The recipient uses configuration files inside this copy. Do not inherit another PC's Google connection.
for(const key of Object.keys(process.env))if(/^DDORAIMING_GOOGLE_|^DDORAIMING_VIEWER_|^GOOGLE_APPLICATION_CREDENTIALS$|^GOOGLE_SERVICE_ACCOUNT_(?:PRIVATE_KEY|EMAIL)$|^GOOGLE_SHEET_ID$|^VOTE_(?:ADMIN_PIN|MONITOR_SECRET)$/.test(key))delete process.env[key];
process.env.CREW_CONFIG_FILE=path.join(root,'config','crew.json');
// 저장소에서 처음 받은 경우 data/*.sqlite가 없으므로 schema/*.sql로 빈 DB를 만듭니다.
require('./init_db.cjs').ensureDatabases(root);
const file=path.join(root,'config','handover.json');
const config=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
let base='https://viewer-not-configured.invalid';
if(config.viewer_base_url){
 const url=new URL(config.viewer_base_url);
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('웹뷰 주소는 https://로 시작하는 기본 주소만 입력해 주세요.');
 base=url.origin;
}
process.env.DDORAIMING_VIEWER_BASE_URL=base;
module.exports={projectRoot:root,viewerBaseUrl:base,recipientSiteConfigured:base!=='https://viewer-not-configured.invalid'};

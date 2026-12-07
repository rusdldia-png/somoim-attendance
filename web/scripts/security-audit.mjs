import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join,relative} from 'node:path';

const root=process.cwd(),read=path=>readFileSync(join(root,path),'utf8'),walk=dir=>readdirSync(join(root,dir),{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(join(dir,entry.name)):[join(dir,entry.name)]),failures=[];
const routes=walk('app').filter(path=>path.endsWith('route.ts'));
const boardRoute=read('app/api/suggestion-board/route.ts');
for(const guard of ['verifyStaffSession(request)','verifyMemberSession(request,true)',"request.headers.get('origin')",'no-store, private'])if(!boardRoute.includes(guard))failures.push(`건의 게시판 권한/CSRF/cache 게이트 누락: ${guard}`);
for(const file of walk('dist/client'))if(file.endsWith('.js')&&/suggestion_board_attempts|suggestion_board_replies|password_salt|PBKDF2/.test(read(file)))failures.push(`${file}: 서버 게시판 구현이 클라이언트에 포함됨`);
if(!read('app/api/staff/member-privacy/route.ts').includes('verifyStaffSession'))failures.push('프라이버시 설정 운영진 인증 누락');
if(!read('app/api/member/privacy-unlock/route.ts').includes('verifyMemberSession(request,true)'))failures.push('프라이버시 조회 인증/CSRF 누락');
for(const file of walk('dist/client'))if(file.endsWith('.js')&&/privacy-attempt:|privacy-session:|member_privacy_grants/.test(read(file)))failures.push(`${file}: 서버 프라이버시 구현이 클라이언트에 포함됨`);
const expected=new Map([
 ['app\\api\\central-data\\route.ts','status:401'],['app\\api\\staff\\central-data\\route.ts','verifyStaffSession'],['app\\api\\staff\\alert-counts\\route.ts','verifyStaffSession'],['app\\api\\staff\\export-attendance\\route.ts','verifyStaffSession'],['app\\api\\operations\\route.ts','verifyStaffSession'],['app\\api\\requests\\route.ts','verifyMemberSession'],['app\\api\\suggestions\\route.ts','verifyMemberSession'],['app\\api\\gym-vote\\route.ts','verifyMemberSession'],['app\\api\\staff-accounts\\route.ts','verifyStaffSession'],['app\\api\\profile-assets\\[id]\\route.ts','verifyMainSyncToken'],['app\\profiles\\[id]\\route.ts','verifyStaffSession'],['app\\api\\member\\events\\[event_id]\\participants\\route.ts','verifyMemberSession'],['app\\api\\member\\attendance-search\\route.ts','verifyMemberSession'],['app\\api\\member\\profile-thumb\\[id]\\route.ts','verifyMemberSession']
]);
for(const [route,guard] of expected)if(!read(route).includes(guard))failures.push(`${route}: ${guard} 누락`);
if(!read('app/api/staff/vote-activity/route.ts').includes('verifyStaffSession'))failures.push('반복 투표 확인 운영진 인증 누락');
for(const file of walk('dist/client'))if(file.endsWith('.js')&&read(file).includes('VOTE_MONITOR_SECRET'))failures.push(`${file}: 투표 확인 비밀키 식별자 클라이언트 노출`);
const staffAuth=read('app\\api\\staff-auth\\route.ts'),staffSession=read('app\\api\\_staff-session.ts'),profileUpload=read('app\\api\\profile-assets\\[id]\\route.ts'),config=read('next.config.ts'),middleware=read('middleware.ts'),requests=read('app\\api\\requests\\route.ts'),centralDelta=read('app\\api\\sync\\central-delta\\route.ts'),staffCentral=read('app\\api\\staff\\central-data\\route.ts');
if(!read('app/api/staff/change-pin/route.ts').includes('verifyStaffSession(request,true)'))failures.push('본인 PIN 변경 운영진 인증 누락');
for(const file of walk('dist/client'))if(file.endsWith('.js')&&/sync_pin_fingerprint|staff-pin-account|staff-pin-ip/.test(read(file)))failures.push(`${file}: 서버 PIN 변경 구현이 클라이언트에 포함됨`);
const memberPublic=read('app\\api\\_member-public.ts'),publicContracts=memberPublic.split(/\r?\n/).filter(line=>line.startsWith('export type Public')).join(' ');
for(const marker of ['staff-login-pair','staff-login-ip','staff-login-account','staff_login_security','운영진 로그인 실패','운영진 로그인 성공'])if(!staffAuth.includes(marker))failures.push(`운영진 로그인 방어 누락: ${marker}`);
for(const marker of ['accountVersion','active=1','account.updated_at!==payload.accountVersion'])if(!staffSession.includes(marker))failures.push(`운영진 세션 폐기 검증 누락: ${marker}`);
for(const marker of ['inspectImage','readLimitedBody','MAX_PROFILE_BYTES','image/jpeg','image/png','image/webp'])if(!profileUpload.includes(marker))failures.push(`프로필 업로드 검증 누락: ${marker}`);
for(const marker of ['Content-Security-Policy','X-Content-Type-Options','Referrer-Policy','Permissions-Policy','X-Frame-Options'])if(!config.includes(marker))failures.push(`보안 응답 헤더 누락: ${marker}`);
for(const marker of ['Content-Security-Policy','X-Content-Type-Options','Referrer-Policy','Permissions-Policy','X-Frame-Options'])if(!middleware.includes(marker))failures.push(`런타임 보안 응답 헤더 누락: ${marker}`);
if(!requests.includes("운영진만 변경 요청을 등록할 수 있습니다."))failures.push('일반회원 변경 요청 API 차단 누락');
for(const marker of ['verifyMainSyncToken','members:[','staff-central-v1','memberChangesForMonth','mergeMonthSnapshot'])if(!centralDelta.includes(marker))failures.push(`회원 변경분 보안 동기화 누락: ${marker}`);
if(!staffCentral.includes('if(monthSnapshot&&!refresh)'))failures.push('운영진 강제 최신화가 오래된 월 스냅샷에 막힘');
for(const marker of ['display_name','app_id','profile_thumb','attendance_count','meeting_count','attendance_rate','attended_events'])if(!publicContracts.includes(marker))failures.push(`일반회원 공개 응답 필드 누락: ${marker}`);
// The existing public badge exposes only this exact display contract. Any added
// field, raw exception object, reason or member ID still fails the checks below.
const privateContracts=publicContracts.replace(/exception_status\?:\{label:string;start_date:string;end_date:string\};?/g,'');
for(const marker of ['birthday','memo','reason','exception','phone','join_date','member_id'])if(privateContracts.includes(marker))failures.push(`일반회원 공개 응답에 민감/내부 필드 포함: ${marker}`);
for(const marker of ['publicProfileToken','resolvePublicProfileToken','public-profile:'])if(!memberPublic.includes(marker))failures.push(`공개 프로필 식별값 은닉 누락: ${marker}`);
if(memberPublic.includes('profile-thumb/${encodeURIComponent(profile.drive_file_id)}'))failures.push('공개 프로필 URL에 Drive 파일 ID 직접 노출');
for(const route of routes){const source=read(route);if(/export async function (POST|PUT|PATCH|DELETE)/.test(source)&&!route.includes('[...path]')&&!/(verifyStaffSession|verifyMemberSession|verifyMainSyncToken|staff-auth)/.test(`${source} ${route}`))failures.push(`${route}: 쓰기 인증 확인 필요`)}
for(const base of ['public','dist/client'])for(const file of walk(base)){if(file.endsWith('.map'))failures.push(`${file}: source map 배포 금지`);if(/\.(json|js|mjs|html)$/.test(file)){const source=read(file);if(/-----BEGIN PRIVATE KEY-----|x-admin-pin|x-staff-session|GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY/.test(source))failures.push(`${file}: 인증정보 식별자/비밀 노출`)}}
for(const file of walk('public'))if(/(?:^|[\\/])(backup|debug|export|data)(?:[\\/]|$)|central.*\.json$/i.test(file))failures.push(`${file}: 공개 정적 민감 경로`);
if(failures.length){console.error(failures.join('\n'));process.exit(1)}
console.log(`보안 점검 통과: API ${routes.length}개, 공개 정적 파일 ${walk('public').length}개, source map 0개`);

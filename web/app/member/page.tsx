import type {Metadata} from 'next';
import {ViewerApp} from '../page';

const memberUrl='https://viewer-not-configured.invalid/member';
const memberImage='https://viewer-not-configured.invalid/og-member-v1.png';

export const metadata:Metadata={
  title:'크루 Web Viewer',
  description:'크루 모임 일정 · 출석 확인 · 암장 투표',
  alternates:{canonical:memberUrl},
  openGraph:{title:'크루 Web Viewer',description:'크루 모임 일정 · 출석 확인 · 암장 투표',url:memberUrl,type:'website',images:[{url:memberImage,width:1672,height:941,alt:'크루 Web Viewer'}]},
  twitter:{card:'summary_large_image',title:'크루 Web Viewer',description:'크루 모임 일정 · 출석 확인 · 암장 투표',images:[memberImage]},
};

export default function MemberViewerPage(){
  return <>
    <script suppressHydrationWarning dangerouslySetInnerHTML={{__html:`window.__ddoraimingStaffAuthBootstrap=fetch('/api/staff-auth',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8000)}).catch(function(){return null});`}}/>
    <script suppressHydrationWarning dangerouslySetInnerHTML={{__html:`(function(){var controller=new AbortController(),timer=setTimeout(function(){controller.abort()},12000);window.__ddoraimingMemberBootstrap=fetch('/api/member/public-data',{cache:'default',signal:controller.signal}).then(async function(response){return{ok:response.ok,status:response.status,dataKey:response.headers.get('x-data-key')||'',body:await response.json()}}).catch(function(){return null}).finally(function(){clearTimeout(timer)})})();`}}/>
    <ViewerApp unified/>
  </>;
}

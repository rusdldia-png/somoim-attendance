import type{VoteData,VoteOption,VoteSlot}from'./viewer-domain';

// Device hints must never turn a successfully saved vote into a UI failure.
export function lastGymVote(voteId:string){try{return localStorage.getItem(`ddoraiming_vote_${voteId}`)||''}catch{return ''}}
export function rememberLastGymVote(voteId:string,gym:string){try{localStorage.setItem(`ddoraiming_vote_${voteId}`,gym)}catch{}}
export function getGymVoterId(){try{const key='ddoraiming_gym_voter_id_v1',saved=localStorage.getItem(key);if(saved&&/^[a-zA-Z0-9-]{16,80}$/.test(saved))return saved;const created=crypto.randomUUID();localStorage.setItem(key,created);return created}catch{return crypto.randomUUID()}}
export function createVoteRequestGuard(){let generation=0,writing=false;return{
 beginRead(){return writing?null:++generation},acceptRead(id:number|null){return id!==null&&!writing&&id===generation},
 beginWrite(){if(writing)return false;writing=true;generation++;return true},endWrite(){writing=false},invalidate(){generation++}
}}

const gymVoteCacheKey='ddoraiming_gym_vote_cache_v1';
export function cachedGymVote():VoteData|null{if(typeof window==='undefined')return null;try{const value=JSON.parse(sessionStorage.getItem(gymVoteCacheKey)||'null') as {saved_at?:number;data?:VoteData}|null;if(!value?.data?.weeks?.length||Date.now()-Number(value.saved_at||0)>30*60*1000)return null;return value.data}catch{return null}}
export function rememberGymVote(data:VoteData){if(typeof window==='undefined'||data.error||!data.weeks?.length)return;try{sessionStorage.setItem(gymVoteCacheKey,JSON.stringify({saved_at:Date.now(),data}))}catch{}}
export function expandGymAlias(value:string){return value.normalize('NFKC').trim().replace(/\s+/g,' ').replace(/(^|\s)(?:더클라임|더클|덕클)(?=\s|[가-힣]|$)/g,'$1더클라임').replace(/(^|\s)(?:클라이밍파크|클팍|클팤)(?=\s|[가-힣]|$)/g,'$1클라이밍파크').replace(/(^|\s)(?:닷클라이밍|닷클)(?=\s|[가-힣]|$)/g,'$1닷클라이밍')}
export function gymDisplayKey(value:string){return expandGymAlias(value).toLowerCase().replace(/클라이밍짐|클라이밍|짐|센터|지점|점/g,'').replace(/[^0-9a-z가-힣]/g,'')}
export function canonicalGymLabel(value:string){const clean=expandGymAlias(value),key=gymDisplayKey(clean),aliases=new Map([
 [gymDisplayKey('손상원 을지로'),'손상원클라이밍 을지로점'],[gymDisplayKey('손상원클라이밍 을지로점'),'손상원클라이밍 을지로점'],
 [gymDisplayKey('손상원 강남'),'손상원클라이밍 강남'],[gymDisplayKey('강남 손상원 클라이밍짐'),'손상원클라이밍 강남'],[gymDisplayKey('강남손짐'),'손상원클라이밍 강남'],[gymDisplayKey('손짐강남'),'손상원클라이밍 강남'],[gymDisplayKey('손상원강남점'),'손상원클라이밍 강남'],
 [gymDisplayKey('양재 더클라임'),'더클라임 양재'],[gymDisplayKey('더클 양재'),'더클라임 양재'],[gymDisplayKey('더클라임양재'),'더클라임 양재'],
 [gymDisplayKey('클라이밍 훅'),'훅클라임'],[gymDisplayKey('훅 클라이밍'),'훅클라임'],[gymDisplayKey('훅클라임'),'훅클라임']
 ]);return aliases.get(key)||clean}
export function finalGymDisplay(value:string){return canonicalGymLabel(value).replace(/\s*점$/,'')}
export function uniqueGymLabels(values:string[]){const groups=new Map<string,string>();for(const raw of values){const value=canonicalGymLabel(raw);if(!value)continue;const key=gymDisplayKey(value),current=groups.get(key),score=(candidate:string)=>(candidate.includes('클라이밍')?20:0)+(candidate.endsWith('점')?10:0)+candidate.length;if(!current||score(value)>score(current))groups.set(key,value)}return[...groups.values()].sort((a,b)=>a.localeCompare(b,'ko-KR'))}
export function matchesGymSearch(gym:string,query:string){return canonicalGymLabel(gym).toLowerCase().includes(canonicalGymLabel(query).toLowerCase())}
export function newGymCandidate(value:string,knownGyms:string[]){const gym=canonicalGymLabel(value);return gym.length>=2&&gym.length<=80&&!/[\u0000-\u001f<>]/.test(gym)&&!knownGyms.some(known=>gymDisplayKey(known)===gymDisplayKey(gym))?gym:''}
export function addOptimisticVote(source:VoteData,voteId:string,gym:string):VoteData{const update=(slot:VoteSlot)=>{if(slot.vote_id!==voteId)return slot;const found=slot.options.some(option=>(option.canonical_place||option.gym_name)===gym||option.gym_name===gym),options:VoteOption[]=found?slot.options.map(option=>((option.canonical_place||option.gym_name)===gym||option.gym_name===gym)?{...option,votes:option.votes+1}:option):[...slot.options,{option_id:`optimistic:${voteId}:${gym}`,vote_id:voteId,week_start:slot.week_start,meeting_day:slot.meeting_day,gym_name:gym,canonical_place:gym,display_name:gym,sort_order:slot.options.length+1,active:1,start_at:slot.start_at||'',end_at:slot.end_at||'',votes:1,rank:0}];const sorted=[...options].sort((a,b)=>b.votes-a.votes||a.gym_name.localeCompare(b.gym_name,'ko-KR'));let previous=-1,rank=0;const ranked=sorted.map((option,index)=>{if(option.votes!==previous){rank=index+1;previous=option.votes}return{...option,rank}});return{...slot,options:ranked,total_votes:slot.total_votes+1,submissions:slot.submissions+1}};return{...source,weeks:source.weeks.map(week=>({...week,slots:week.slots.map(update)})),history:source.history?.map(update)}}

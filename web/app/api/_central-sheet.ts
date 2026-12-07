import {env} from 'cloudflare:workers';
import{privacySheetEdits}from'../privacy-sheet-domain';

type GoogleEnv={GOOGLE_SHEET_ID?:string;GOOGLE_SERVICE_ACCOUNT_EMAIL?:string;GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?:string};
const runtime=()=>env as unknown as GoogleEnv;
const enc=(value:string)=>encodeURIComponent(value);
let token='',expires=0,tokenPromise:Promise<string>|null=null,privateKeyPromise:Promise<CryptoKey>|null=null;
let sheetNamesCache:{expires:number;names:Set<string>}|null=null,sheetNamesPromise:Promise<Set<string>>|null=null;
function base64(bytes:Uint8Array){let out='';for(const byte of bytes)out+=String.fromCharCode(byte);return btoa(out).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'')}
const text64=(value:string)=>base64(new TextEncoder().encode(value));
async function accessToken(){
  if(token&&Date.now()<expires)return token;
  if(tokenPromise)return tokenPromise;
  tokenPromise=(async()=>{
  const cfg=runtime(),email=cfg.GOOGLE_SERVICE_ACCOUNT_EMAIL,pem=cfg.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g,'\n');
  if(!email||!pem)throw new Error('Google Sheets 인증정보가 없습니다.');
  if(!privateKeyPromise){const der=Uint8Array.from(atob(pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'')),c=>c.charCodeAt(0));privateKeyPromise=crypto.subtle.importKey('pkcs8',der,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']).catch(error=>{privateKeyPromise=null;throw error})}
  const key=await privateKeyPromise;
  const issued=Math.floor(Date.now()/1000),unsigned=`${text64(JSON.stringify({alg:'RS256',typ:'JWT'}))}.${text64(JSON.stringify({iss:email,scope:'https://www.googleapis.com/auth/spreadsheets',aud:'https://oauth2.googleapis.com/token',iat:issued,exp:issued+3600}))}`;
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(unsigned));
  const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:`${unsigned}.${base64(new Uint8Array(signature))}`})});
  const data=await response.json() as {access_token?:string;error_description?:string};
  if(!response.ok||!data.access_token)throw new Error(data.error_description||'Google 인증 실패');
  token=data.access_token;expires=Date.now()+50*60*1000;return token;
  })().finally(()=>{tokenPromise=null});
  return tokenPromise;
}
async function call(path:string,init:RequestInit={}){
  const id=runtime().GOOGLE_SHEET_ID;if(!id)throw new Error('Google Sheet ID가 없습니다.');
  const response=await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${enc(id)}${path}`,{...init,headers:{authorization:`Bearer ${await accessToken()}`,'content-type':'application/json',...(init.headers||{})}});
  const data=await response.json().catch(()=>({})) as {error?:{message?:string}};
  if(!response.ok)throw new Error(data.error?.message||`Google Sheets 오류 ${response.status}`);
  return data as Record<string,unknown>;
}
export async function replaceSheet(name:string,headers:string[],rows:(string|number)[][]){
  const now=Date.now();
  if(!sheetNamesCache||sheetNamesCache.expires<=now){if(!sheetNamesPromise)sheetNamesPromise=call('?fields=sheets.properties').then(meta=>new Set(((meta.sheets||[]) as {properties?:{title?:string}}[]).map(row=>row.properties?.title).filter(Boolean) as string[])).then(names=>(sheetNamesCache={expires:Date.now()+5*60_000,names},names)).finally(()=>{sheetNamesPromise=null});await sheetNamesPromise}
  const names=sheetNamesCache!.names;
  if(!names.has(name)){await call(':batchUpdate',{method:'POST',body:JSON.stringify({requests:[{addSheet:{properties:{title:name}}}]})});names.add(name)}
  const last=String.fromCharCode(64+Math.min(headers.length,26));
  await call(`/values/${enc(`${name}!A1:${last}`)}:clear`,{method:'POST',body:'{}'});
  await call(`/values/${enc(`${name}!A1:${last}`)}?valueInputOption=RAW`,{method:'PUT',body:JSON.stringify({values:[headers,...rows]})});
}

export async function readCentralSheets(names:string[]){
  const ranges=names.map(name=>`${name}!A:ZZ`).map(enc).map(range=>`ranges=${range}`).join('&');
  const data=await call(`/values:batchGet?majorDimension=ROWS&${ranges}`);
  const valueRanges=(data.valueRanges||[]) as {range?:string;values?:unknown[][]}[];
  const sheets:Record<string,Record<string,string>[]>=Object.create(null);
  names.forEach((name,index)=>{
    const values=valueRanges[index]?.values||[],headers=(values[0]||[]).map(value=>String(value??'').trim());
    sheets[name]=values.slice(1).filter(row=>row.some(value=>String(value??'').trim()!=='')).map(row=>Object.fromEntries(headers.map((header,column)=>[header,String(row[column]??'').trim()])));
  });
  return sheets;
}

export async function readSyncInfo(){
  const data=await call(`/values/${enc('sync_info!A1:D10')}?majorDimension=ROWS`),values=(data.values||[]) as unknown[][],headers=(values[0]||[]).map(value=>String(value??'').trim()),rows=values.slice(1).filter(row=>row.some(value=>String(value??'').trim()!==''));
  return Object.fromEntries(rows.map(row=>{const item=Object.fromEntries(headers.map((header,column)=>[header,String(row[column]??'').trim()]));return[item.entity_type,item]}));
}

// Clear every value in an expired member record without shifting other rows or formulas.
export async function purgePrivateSheetCells(ids:Set<string>){
 const meta=await call('?fields=sheets.properties'),titles=((meta.sheets||[]) as {properties?:{title?:string}}[]).map(s=>s.properties?.title||'').filter(Boolean),supported=new Set(['members','profiles','attendance','exceptions','change_requests','operator_audit_logs','gym_vote_staff_picks']),names=titles.filter(t=>supported.has(t));
 let cells=0;for(const name of names){const data=await call(`/values/${enc(`'${name.replaceAll("'","''")}'!A:ZZ`)}?majorDimension=ROWS&valueRenderOption=FORMULA`),edits=privacySheetEdits(name,(data.values||[]) as unknown[][],ids).edits;
 for(let offset=0;offset<edits.length;offset+=400)await call('/values:batchUpdate',{method:'POST',body:JSON.stringify({valueInputOption:'RAW',data:edits.slice(offset,offset+400)})});cells+=edits.length}return{cells,sheets:names.length};
}

import {env} from 'cloudflare:workers';
import {verifyMainSyncToken} from '../../_staff-session';
import {mainProgramActor,recordAudit} from '../../_audit';
import {inspectImage,MAX_PROFILE_BYTES,readLimitedBody,AllowedImageType} from '../../_image-validation';
import{assetDisposed}from'../../_remote-privacy';

type RuntimeEnv={PROFILE_IMAGES:R2Bucket;DB:D1Database};
const validId=(value:string)=>/^[A-Za-z0-9_-]{10,200}$/.test(value);
const allowed=new Set<AllowedImageType>(['image/jpeg','image/png','image/webp']);

export async function PUT(request:Request,{params}:{params:Promise<{id:string}>}){
  if(!await verifyMainSyncToken(request.headers.get('x-main-sync-token')||''))return Response.json({error:'기본 프로그램 인증에 실패했습니다.'},{status:403});
  const {id}=await params;if(!validId(id))return Response.json({error:'프로필 파일 식별값이 올바르지 않습니다.'},{status:400});
  if(await assetDisposed(id))return Response.json({error:'폐기된 프로필입니다.'},{status:410,headers:{'cache-control':'no-store'}});
  const contentType=(request.headers.get('content-type')||'').split(';')[0].trim().toLowerCase() as AllowedImageType;
  if(!allowed.has(contentType))return Response.json({error:'JPEG, PNG, WebP 이미지만 등록할 수 있습니다.'},{status:415});
  const length=Number(request.headers.get('content-length')||0);
  if(length>MAX_PROFILE_BYTES)return Response.json({error:'프로필 이미지가 너무 큽니다.'},{status:413});
  let bytes:Uint8Array;try{bytes=await readLimitedBody(request)}catch(error){return Response.json({error:error instanceof Error&&error.message==='too_large'?'프로필 이미지가 너무 큽니다.':'프로필 이미지 파일이 비어 있습니다.'},{status:error instanceof Error&&error.message==='too_large'?413:400})}
  const detected=inspectImage(bytes);if(!detected||detected!==contentType)return Response.json({error:'파일 내용과 이미지 형식이 일치하지 않거나 손상된 이미지입니다.'},{status:415});
  const sha=request.headers.get('x-profile-sha256')||'';if(sha&&!/^[a-f0-9]{64}$/i.test(sha))return Response.json({error:'프로필 이미지 확인값이 올바르지 않습니다.'},{status:400});
  const runtime=env as unknown as RuntimeEnv,updatedAt=new Date().toISOString();
  await runtime.PROFILE_IMAGES.put(id,bytes,{httpMetadata:{contentType:detected,cacheControl:'public, max-age=31536000, immutable'},customMetadata:{sha256:sha.toLowerCase(),updatedAt}});
  await recordAudit(runtime.DB,mainProgramActor,{action:'프로필 업로드/변경',target:id,after:`${detected};${bytes.byteLength}bytes`,status:'completed',at:updatedAt});
  return Response.json({ok:true,id});
}

export async function HEAD(request:Request,{params}:{params:Promise<{id:string}>}){
  if(!await verifyMainSyncToken(request.headers.get('x-main-sync-token')||''))return new Response(null,{status:403});
  const {id}=await params;if(!validId(id))return new Response(null,{status:400});
  if(await assetDisposed(id))return new Response(null,{status:410,headers:{'cache-control':'no-store'}});
  const object=await (env as unknown as RuntimeEnv).PROFILE_IMAGES.head(id);if(!object)return new Response(null,{status:404});
  return new Response(null,{status:200,headers:{'x-profile-sha256':object.customMetadata?.sha256||'','x-profile-updated-at':object.customMetadata?.updatedAt||''}});
}

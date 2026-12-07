import {env} from 'cloudflare:workers';
import{assetDisposed}from'../../../_remote-privacy';
import {verifyMemberSession} from '../../../_member-session';
import {resolvePublicProfileToken} from '../../../_member-public';

type RuntimeEnv={PROFILE_IMAGES:R2Bucket};
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  try{
  const session=await verifyMemberSession(request);if(!session)return new Response(null,{status:401,headers:{'cache-control':'no-store'}});
  const {id}=await params;if(!/^[A-Za-z0-9_-]{43}$/.test(id))return new Response(null,{status:400,headers:{'cache-control':'no-store'}});
  const objectId=await resolvePublicProfileToken(id,session.sid);if(!objectId)return new Response(null,{status:404,headers:{'cache-control':'no-store'}});
  if(await assetDisposed(objectId))return new Response(null,{status:410,headers:{'cache-control':'no-store'}});
  const object=await (env as unknown as RuntimeEnv).PROFILE_IMAGES.get(objectId);if(!object)return new Response(null,{status:404,headers:{'cache-control':'no-store'}});
  const headers=new Headers();object.writeHttpMetadata(headers);headers.set('etag',object.httpEtag);headers.set('cache-control','private, no-store');headers.set('vary','Cookie');headers.set('x-content-type-options','nosniff');
  return new Response(object.body,{headers});
  }catch{return new Response(null,{status:503,headers:{'cache-control':'no-store'}})}
}

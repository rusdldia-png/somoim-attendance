import {env} from 'cloudflare:workers';
import {verifyStaffSession} from '../../api/_staff-session';
import{assetDisposed}from'../../api/_remote-privacy';

type RuntimeEnv={PROFILE_IMAGES:R2Bucket};
const validId=(value:string)=>/^[A-Za-z0-9_-]{10,200}$/.test(value);

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  if(!await verifyStaffSession(request))return new Response(null,{status:401,headers:{'cache-control':'no-store'}});
  const {id}=await params;if(!validId(id))return new Response(null,{status:400});
  if(await assetDisposed(id))return new Response(null,{status:410,headers:{'cache-control':'no-store'}});
  const object=await (env as unknown as RuntimeEnv).PROFILE_IMAGES.get(id);
  if(!object)return new Response(null,{status:404,headers:{'cache-control':'no-store'}});
  const headers=new Headers();object.writeHttpMetadata(headers);headers.set('etag',object.httpEtag);
  headers.set('cache-control','private, max-age=31536000, immutable');
  headers.set('vary','Cookie');
  return new Response(object.body,{headers});
}

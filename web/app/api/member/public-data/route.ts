import {readPublicCentralData} from '../../_central-data';

export async function GET(request:Request){
  try{const body=await readPublicCentralData(),dataKey=`${body.version}:public`,headers={'cache-control':'public, max-age=10, s-maxage=30, stale-while-revalidate=300','x-content-scope':'public-minimal','x-data-key':dataKey,'vary':'x-known-data-key'};if(request.headers.get('x-known-data-key')===dataKey)return new Response(null,{status:304,headers});return Response.json(body,{headers})}
  catch{return Response.json({error:'공개 일정을 불러오지 못했습니다.'},{status:503,headers:{'cache-control':'no-store'}})}
}

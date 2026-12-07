const missing=()=>Response.json({error:'존재하지 않는 API 경로입니다.'},{status:404,headers:{'cache-control':'no-store'}});
export const GET=missing;
export const POST=missing;
export const PUT=missing;
export const PATCH=missing;
export const DELETE=missing;
export const HEAD=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});

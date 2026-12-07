export type StaffAuthResult={status:'authenticated';name:string}|{status:'unauthenticated'}|{status:'unavailable'};

// Only an explicit authentication rejection may show the code form.
// A timeout, non-JSON gateway page or service outage must not log someone out.
export async function checkStaffAccess(fetcher:typeof fetch=fetch,prefetched?:Promise<Response|null>):Promise<StaffAuthResult>{
  try{
    const response=prefetched?await prefetched:await fetcher('/api/staff-auth',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8_000)});
    if(!response)return{status:'unavailable'};
    if(response.status===401||response.status===403)return{status:'unauthenticated'};
    if(!response.ok)return{status:'unavailable'};
    const body=await response.json() as {ok?:boolean;name?:string};
    return body.ok===true&&typeof body.name==='string'&&body.name.trim()?{status:'authenticated',name:body.name}:{status:'unavailable'};
  }catch{return{status:'unavailable'}}
}

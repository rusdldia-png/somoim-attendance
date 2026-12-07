import type {CentralPayload} from './viewer-domain';
export type CentralEntry={body:CentralPayload;dataKey:string;checkedAt:number};
// Authenticated data lives only in this mounted viewer's memory. Never persist it.
export function createCentralMemoryCache(now=()=>Date.now()){
 const entries=new Map<string,CentralEntry>(),pending=new Map<string,Promise<CentralEntry>>();let generation=0;
 return {
  peek:(scope:string)=>entries.get(scope),
  fresh:(scope:string,age=30_000)=>{const value=entries.get(scope);return Boolean(value&&now()-value.checkedAt<age)},
  clear(){generation++;entries.clear();pending.clear()},
  async read(scope:string,fetcher:(old?:CentralEntry)=>Promise<Omit<CentralEntry,'checkedAt'>>){
   const existing=pending.get(scope);if(existing)return existing;
   const ticket=generation,promise=fetcher(entries.get(scope)).then(value=>{
    const entry={...value,checkedAt:now()};
    if(ticket===generation){entries.delete(scope);entries.set(scope,entry);while(entries.size>24)entries.delete(entries.keys().next().value!)}
    return entry;
   }).finally(()=>{if(pending.get(scope)===promise)pending.delete(scope)});
   pending.set(scope,promise);return promise;
  }
 };
}

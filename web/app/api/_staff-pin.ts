const encoder=new TextEncoder();
const hex=(bytes:ArrayBuffer)=>[...new Uint8Array(bytes)].map(value=>value.toString(16).padStart(2,'0')).join('');
export async function staffPinFingerprint(salt:string,hash:string,iterations:number){return hex(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify([salt,hash,iterations]))))}
export function nextStaffVersion(previous=''){return new Date(Math.max(Date.now(),(Date.parse(previous)||0)+1)).toISOString()}
export async function createStaffPin(pin:string){
 const salt=hex(crypto.getRandomValues(new Uint8Array(16)).buffer),iterations=100000;
 const key=await crypto.subtle.importKey('raw',encoder.encode(pin),'PBKDF2',false,['deriveBits']);
 const hash=hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode(salt),iterations},key,256));
 return {salt,hash,iterations};
}

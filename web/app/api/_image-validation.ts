export const MAX_PROFILE_BYTES=10*1024*1024;
export type AllowedImageType='image/jpeg'|'image/png'|'image/webp';

function u16le(bytes:Uint8Array,at:number){return bytes[at]|bytes[at+1]<<8}
function u32le(bytes:Uint8Array,at:number){return bytes[at]+(bytes[at+1]<<8)+(bytes[at+2]<<16)+((bytes[at+3]<<24)>>>0)}
function u32be(bytes:Uint8Array,at:number){return ((bytes[at]<<24)>>>0)+(bytes[at+1]<<16)+(bytes[at+2]<<8)+bytes[at+3]}
function ascii(bytes:Uint8Array,at:number,count:number){return String.fromCharCode(...bytes.slice(at,at+count))}

function validJpeg(bytes:Uint8Array){
  if(bytes.length<16||bytes[0]!==0xff||bytes[1]!==0xd8||bytes.at(-2)!==0xff||bytes.at(-1)!==0xd9)return false;
  let at=2,dimensions=false;
  while(at<bytes.length-1){
    if(bytes[at]!==0xff){at++;continue}
    while(bytes[at]===0xff)at++;
    const marker=bytes[at++];
    if(marker===0xd9)break;
    if(marker===0xda)return dimensions;
    if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue;
    if(at+2>bytes.length)return false;
    const length=bytes[at]<<8|bytes[at+1];
    if(length<2||at+length>bytes.length)return false;
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){
      if(length<7)return false;
      const height=bytes[at+3]<<8|bytes[at+4],width=bytes[at+5]<<8|bytes[at+6];
      dimensions=width>0&&height>0;
    }
    at+=length;
  }
  return dimensions;
}

function validPng(bytes:Uint8Array){
  const signature=[137,80,78,71,13,10,26,10];
  if(bytes.length<33||signature.some((value,index)=>bytes[index]!==value))return false;
  let at=8,first=true,dimensions=false,ended=false;
  while(at+12<=bytes.length){
    const length=u32be(bytes,at),type=ascii(bytes,at+4,4),end=at+12+length;
    if(end>bytes.length)return false;
    if(first){if(type!=='IHDR'||length!==13)return false;dimensions=u32be(bytes,at+8)>0&&u32be(bytes,at+12)>0;first=false}
    if(type==='IEND'){if(length!==0)return false;ended=true;break}
    at=end;
  }
  return dimensions&&ended;
}

function webpDimensions(type:string,data:Uint8Array){
  if(type==='VP8X'&&data.length>=10)return (1+data[4]+(data[5]<<8)+(data[6]<<16)>0)&&(1+data[7]+(data[8]<<8)+(data[9]<<16)>0);
  if(type==='VP8L'&&data.length>=5&&data[0]===0x2f){const width=1+data[1]+((data[2]&0x3f)<<8),height=1+(data[2]>>6)+(data[3]<<2)+((data[4]&0x0f)<<10);return width>0&&height>0}
  if(type==='VP8 '&&data.length>=10&&data[3]===0x9d&&data[4]===0x01&&data[5]===0x2a)return (u16le(data,6)&0x3fff)>0&&(u16le(data,8)&0x3fff)>0;
  return false;
}
function validWebp(bytes:Uint8Array){
  if(bytes.length<20||ascii(bytes,0,4)!=='RIFF'||ascii(bytes,8,4)!=='WEBP'||u32le(bytes,4)+8!==bytes.length)return false;
  let at=12,dimensions=false;
  while(at+8<=bytes.length){const type=ascii(bytes,at,4),length=bytes[at+4]+(bytes[at+5]<<8)+(bytes[at+6]<<16)+((bytes[at+7]<<24)>>>0),end=at+8+length;if(end>bytes.length)return false;dimensions=dimensions||webpDimensions(type,bytes.slice(at+8,end));at=end+(length%2)}
  return dimensions;
}

export function inspectImage(bytes:Uint8Array):AllowedImageType|null{
  if(validPng(bytes))return'image/png';
  if(validJpeg(bytes))return'image/jpeg';
  if(validWebp(bytes))return'image/webp';
  return null;
}

export async function readLimitedBody(request:Request,max=MAX_PROFILE_BYTES){
  if(!request.body)throw new Error('empty');
  const reader=request.body.getReader(),chunks:Uint8Array[]=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;if(!value)continue;total+=value.byteLength;if(total>max){await reader.cancel();throw new Error('too_large')}chunks.push(value)}}finally{reader.releaseLock()}
  if(!total)throw new Error('empty');
  const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}return bytes;
}

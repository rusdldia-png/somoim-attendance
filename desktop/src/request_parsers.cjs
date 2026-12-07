'use strict';

const path=require('node:path');

const FORM_BODY_LIMIT=200_000;
const MULTIPART_BODY_LIMIT=30*1024*1024;

function parseBody(req,{limit=FORM_BODY_LIMIT}={}){
  return new Promise((resolve,reject)=>{
    let body='',settled=false;
    const fail=error=>{if(settled)return;settled=true;reject(error)};
    req.on('data',chunk=>{
      if(settled)return;
      body+=chunk;
      if(Buffer.byteLength(body,'utf8')>limit){fail(new Error('입력값이 너무 큽니다.'));req.destroy();}
    });
    req.on('end',()=>{if(settled)return;settled=true;resolve(new URLSearchParams(body))});
    req.on('error',fail);
  });
}

function parseMultipart(req,{limit=MULTIPART_BODY_LIMIT}={}){
  return new Promise((resolve,reject)=>{
    const type=String(req.headers['content-type']||'');
    const boundary=type.match(/boundary=(?:"([^"]+)"|([^;]+))/)?.slice(1).find(Boolean);
    if(!boundary){reject(new Error('파일 업로드 형식이 올바르지 않습니다.'));return;}
    const chunks=[];
    let size=0,settled=false;
    const fail=error=>{if(settled)return;settled=true;reject(error)};
    req.on('data',chunk=>{
      if(settled)return;
      size+=chunk.length;
      if(size>limit){fail(new Error('캡처 파일 전체 크기는 30MB 이하여야 합니다.'));req.destroy();return;}
      chunks.push(chunk);
    });
    req.on('end',()=>{
      if(settled)return;
      try{
        const raw=Buffer.concat(chunks).toString('latin1');
        const parts=raw.split(`--${boundary}`).slice(1,-1);
        const fields={},files=[];
        for(let part of parts){
          part=part.replace(/^\r\n/,'').replace(/\r\n$/,'');
          const split=part.indexOf('\r\n\r\n');
          if(split<0)continue;
          const head=part.slice(0,split),body=part.slice(split+4).replace(/\r\n$/,'');
          const name=head.match(/name="([^"]+)"/)?.[1];
          const filename=head.match(/filename="([^"]*)"/)?.[1];
          const contentType=head.match(/Content-Type:\s*([^\r\n]+)/i)?.[1]||'';
          if(!name)continue;
          if(filename)files.push({name,filename:path.basename(filename),contentType,buffer:Buffer.from(body,'latin1')});
          else fields[name]=Buffer.from(body,'latin1').toString('utf8');
        }
        settled=true;
        resolve({fields,files});
      }catch(error){fail(error)}
    });
    req.on('error',fail);
  });
}

module.exports={FORM_BODY_LIMIT,MULTIPART_BODY_LIMIT,parseBody,parseMultipart};

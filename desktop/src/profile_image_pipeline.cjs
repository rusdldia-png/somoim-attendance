'use strict';
const crypto=require('node:crypto');
const sharp=require('sharp');

const sha256=buffer=>crypto.createHash('sha256').update(buffer).digest('hex');

async function inspectImage(buffer){
  const meta=await sharp(buffer).rotate().metadata();
  if(!meta.width||!meta.height)throw new Error('이미지 크기를 읽지 못했습니다.');
  const format=String(meta.format||'').toLowerCase();if(!['jpeg','jpg','png','webp'].includes(format))throw new Error('JPG, PNG 또는 WEBP 이미지만 사용할 수 있습니다.');
  const ratio=meta.width/meta.height,screenshotLike=Math.max(meta.width,meta.height)>=1000&&(ratio<.68||ratio>1.47);
  return{width:meta.width,height:meta.height,format,ratio,screenshotLike};
}

function recommendedCrop(meta,kind='upload'){
  const {width,height}=meta;
  if(meta.screenshotLike&&height>width&&width/height>=.40&&width/height<=.58){
    const size=Math.max(32,Math.round(Math.min(width*(240/1080),height*(240/2340))));
    return{left:Math.round(width*(38/1080)),top:Math.round(height*(260/2340)),width:size,height:size,automatic:true,rule:'somoim_app_profile_1080x2340'};
  }
  const size=Math.min(width,height),left=Math.floor((width-size)/2),top=Math.floor((height-size)/2);
  return{left,top,width:size,height:size,automatic:kind!=='capture'&&!meta.screenshotLike,rule:'center_square',needsManual:kind==='capture'||meta.screenshotLike};
}

function normalizeRect(rect,meta){
  const values=['left','top','width','height'].map(key=>Number(rect?.[key]));if(values.some(value=>!Number.isFinite(value)))throw new Error('프로필 영역을 직접 선택해 주세요.');
  let [left,top,width,height]=values.map(Math.round);if(width<24||height<24)throw new Error('선택한 프로필 영역이 너무 작습니다.');
  left=Math.max(0,left);top=Math.max(0,top);width=Math.min(width,meta.width-left);height=Math.min(height,meta.height-top);if(width<24||height<24)throw new Error('선택 영역이 이미지 밖에 있습니다.');
  const size=Math.min(width,height);left+=Math.floor((width-size)/2);top+=Math.floor((height-size)/2);return{left,top,width:size,height:size};
}

async function createProfileCrop(originalBuffer,rect,options={}){
  const meta=await inspectImage(originalBuffer),crop=normalizeRect(rect,meta),areaRatio=(crop.width*crop.height)/(meta.width*meta.height);
  if(meta.screenshotLike&&areaRatio>.40)throw new Error('전체 캡처 이미지로 보입니다. 실제 프로필 사진 영역을 다시 선택해 주세요.');
  const buffer=await sharp(originalBuffer).rotate().extract(crop).resize(512,512,{fit:'cover',kernel:'lanczos3'}).flatten({background:'#fff'}).jpeg({quality:92,chromaSubsampling:'4:4:4'}).toBuffer();
  const output=await sharp(buffer).metadata();if(output.width!==512||output.height!==512)throw new Error('프로필 이미지를 정사각형으로 만들지 못했습니다.');
  return{buffer,originalHash:sha256(originalBuffer),profileHash:sha256(buffer),meta,crop,areaRatio,extraction:{...crop,source_width:meta.width,source_height:meta.height,source_kind:options.kind||'upload',rule:options.rule||'user_confirmed_crop',original_path:options.originalPath||null,preview_confirmed:true}};
}

module.exports={sha256,inspectImage,recommendedCrop,normalizeRect,createProfileCrop};

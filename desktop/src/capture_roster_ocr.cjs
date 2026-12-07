'use strict';

const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const normalize=value=>String(value||'').normalize('NFKC').trim();
const cleanName=value=>normalize(value).replace(/^[·•\s]+|[·•\s]+$/g,'');
const validName=value=>/^(?=.*[가-힣A-Za-z])[가-힣A-Za-z0-9_? -]{1,30}$/.test(cleanName(value))&&!/^(?:new|hello|가입|안녕하세요|반갑습니다|참가자|참석자|하잉)$/i.test(cleanName(value));
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const isMeta=value=>/^(?:new|premium|sponsor|가입|·|•)$/i.test(value)||/\d.*(?:[.\-/℃°]|가입)/.test(value);

function captureHeaderCount(ocr){
 const counts=(ocr.lines||[]).map(line=>normalize(line.text).match(/(?:참석자|참가자)\s*\(\s*(\d{1,4})\s*명\s*\)/)?.[1]).filter(Boolean).map(Number);
 return counts.length&&new Set(counts).size===1?counts[0]:null;
}

function captureNameCandidates(ocr){
 const lines=(ocr.lines||[]).map(line=>({text:normalize(line.text),words:(line.words||[]).map(word=>({...word,text:normalize(word.text),centerY:Number(word.y)+Number(word.height)/2}))}));
 const words=lines.flatMap(line=>line.words),textHeight=median(words.filter(w=>/가입/.test(w.text)).map(w=>Number(w.height)))||24;
 const tolerance=Math.max(14,textHeight*1.1),anchors=[];
 for(const line of lines){
  if(!/가입/.test(line.text))continue;
  const meta=line.words.filter(w=>/가입/.test(w.text));if(!meta.length)continue;
  const y=median(meta.map(w=>w.centerY));
  if(!anchors.some(old=>Math.abs(old-y)<tolerance*1.5))anchors.push(y);
 }
 anchors.sort((a,b)=>a-b);
 const rowWords=y=>words.filter(w=>Math.abs(w.centerY-y)<=tolerance).sort((a,b)=>a.x-b.x);
 const markerAt=row=>Math.min(...row.filter(w=>isMeta(w.text)).map(w=>Number(w.x)));
 const possibleStarts=anchors.flatMap(y=>{const row=rowWords(y),marker=markerAt(row);const options=row.filter(w=>w.x>=32&&w.x<marker&&validName(w.text));return options.length?[options[options.length-1].x]:[]});
 // The shared text column excludes letters that OCR picks out of profile photos.
 const nameX=median(possibleStarts)||Math.max(32,(median(words.filter(w=>/가입/.test(w.text)).map(w=>w.x))||260)-240);
 const gaps=anchors.slice(1).map((y,i)=>y-anchors[i]).filter(n=>n>textHeight*2),step=median(gaps)||textHeight*6.5;
 // Retain real rows even when their name is unreadable; never synthesize rows from a count gap.
 const result=[];
 for(const [index,anchor] of anchors.entries()){
  const row=rowWords(anchor),marker=markerAt(row),nameWords=row.filter(w=>w.x>=nameX-textHeight*.8&&w.x<marker&&!isMeta(w.text)&&validName(w.text));
  const rawName=nameWords.map(w=>w.text).join(' '),name=validName(rawName)?cleanName(rawName):'',first=nameWords[0];
  const next=anchors[index+1]??anchor+step,raw=lines.filter(l=>l.words.some(w=>w.centerY>=anchor-tolerance&&w.centerY<Math.min(next-tolerance,anchor+step*.55))).map(l=>l.text);
  result.push({name,key:name?normalize(name).toLowerCase().replace(/\s+/g,''):`unreadable:${Math.round(anchor)}`,participant_order:index,x:first?.x??nameX,y:first?.y??anchor-textHeight*.6,width:first?.width??Math.max(20,marker-nameX),height:first?.height??textHeight*1.2,row_left:Math.max(0,Math.round(nameX-textHeight*6)),row_top:Math.max(0,Math.round(anchor-textHeight*2.1)),row_width:Math.round(Math.max(560,nameX+textHeight*16)),row_height:Math.round(Math.max(100,Math.min(step-10,textHeight*6))),raw_text:[...new Set(raw)].join(' / '),name_region:{left:Math.max(0,Math.round(nameX-textHeight*.4)),top:Math.max(0,Math.round(anchor-textHeight*1.5)),width:Math.max(20,Math.round(marker-nameX)),height:Math.round(textHeight*3)},name_unreadable:!name});
 }
 return result;
}

async function refineCaptureNames(ocr,{saved,projectRoot,sharp,runOcr,runOcrBatch,isKnown}){
 const rows=captureNameCandidates(ocr);
 if(!sharp)return rows;
 const meta=await sharp(saved).metadata(),dir=path.join(projectRoot,'data','raw','screenshots','ocr');fs.mkdirSync(dir,{recursive:true});
 const retries=[];
 for(const row of rows){
  if(row.name&&isKnown(row.name))continue;
  const r=row.name_region,left=Math.max(0,r.left-12),top=Math.max(0,r.top-12),region={left,top,width:Math.min(Math.max(380,r.width+24),meta.width-left),height:Math.min(r.height+24,meta.height-top)};
  if(region.width<10||region.height<10)continue;
  const key=crypto.createHash('sha256').update(`${saved}:${JSON.stringify(region)}:v1`).digest('hex').slice(0,24),target=path.join(dir,`${key}.png`);
  if(!fs.existsSync(target))await sharp(saved).extract(region).resize({width:region.width*2}).png().toFile(target);
  retries.push({row,target});
 }
 const results=runOcrBatch&&retries.length?await runOcrBatch(retries.map(item=>item.target)):await Promise.all(retries.map(item=>runOcr(item.target)));
 for(const [index,{row}] of retries.entries()){
  const retry=results[index]||{},names=captureNameCandidates(retry).map(row=>row.name).filter(validName);
  // A name-only crop may have no join-date anchor. Accept one exact member name,
  // but never infer a person from approximate spelling or a profile score.
  if(!names.length)for(const line of retry.lines||[]){const words=(line.words||[]),marker=Math.min(...words.filter(w=>isMeta(normalize(w.text))).map(w=>w.x));const text=words.filter(w=>w.x<marker&&validName(w.text)).map(w=>normalize(w.text)).join(' ');if(validName(text))names.push(text);}
  // Only unambiguous row text can replace OCR output. No fuzzy member-name guessing.
  const distinct=[...new Set(names)],known=distinct.filter(isKnown);
  const name=known.length===1?known[0]:distinct.length===1?distinct[0]:null;
  row.name_retry_text=retry.text||'';
  if(name){row.original_name=row.name;row.name=name;row.key=normalize(name).toLowerCase().replace(/\s+/g,'');row.name_unreadable=false;row.name_recovered=true;}
 }
 return rows;
}
module.exports={captureNameCandidates,captureHeaderCount,refineCaptureNames};

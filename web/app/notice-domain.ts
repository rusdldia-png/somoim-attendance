export type Notice={id:string;title:string;content:string;created_at:string;updated_at:string;revision:number};
export const NOTICE_TITLE_MAX=100;
export const NOTICE_CONTENT_MAX=5000;
export const noticeIdValid=(id:unknown):id is string=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
export function noticeFields(body:unknown){
 if(!body||typeof body!=='object')return null;
 const {title,content}=body as {title?:unknown;content?:unknown};
 if(typeof title!=='string'||typeof content!=='string')return null;
 const fields={title:title.trim(),content:content.replace(/\r\n?/g,'\n').trim()};
 return fields.title.length>0&&fields.title.length<=NOTICE_TITLE_MAX&&fields.content.length>0&&fields.content.length<=NOTICE_CONTENT_MAX?fields:null;
}

import {validateTranscript,validateStoryRange} from './core.mjs';
const MAGIC=new TextEncoder().encode('JIALANBOOK1\n');
const HEADER=MAGIC.length+4;
const MAX_PDF=150*1024*1024,MAX_META=8*1024*1024;
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const themes=new Set(['forest','ocean','sunny','night','school']);
export const PACKAGE_EXTENSION='.jialanbook';
async function digest(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('')}
function field(value,max,name){if(typeof value!=='string'||!value.trim()||value.length>max)throw Error(name+'無效。');return value.trim()}
function manifest(raw,sha){
 if(raw?.schema!=='jialan-book-package-v1')throw Error('不支援的繪本套件版本。');
 const title=field(raw.title,150,'書名'),category=field(raw.category,40,'分類');
 if(!themes.has(raw.theme))throw Error('繪本配色無效。');
 const t=raw.transcript,total=t?.pages?.length;
 if(!Number.isSafeInteger(total)||total<1||total>1500)throw Error('朗讀稿頁數無效（最多 1500 頁）。');
 const pages=validateTranscript(t,sha,total),range=validateStoryRange(t,total);
 return {schema:raw.schema,title,category,theme:raw.theme,transcript:{schema:'jialan-transcript-v1',title,pdfSha256:sha,storyStart:range.start,storyEnd:range.end,pages}};
}
async function verifyPDF(pdf){
 if(!(pdf instanceof Blob)||pdf.size<8||pdf.size>MAX_PDF)throw Error('PDF 檔案無效或超過 150 MB。');
 const prefix=new TextDecoder().decode(await pdf.slice(0,1024).arrayBuffer());
 if(!prefix.includes('%PDF-'))throw Error('套件未包含有效 PDF。');
 return digest(pdf);
}
export async function buildPackage({pdf,title,category,theme,transcript}){
 const sha=await verifyPDF(pdf);
 const data=manifest({schema:'jialan-book-package-v1',title,category,theme,transcript},sha);
 const meta=encoder.encode(JSON.stringify(data));if(meta.length>MAX_META)throw Error('朗讀稿及書目資訊超過 8 MB。');
 const header=new Uint8Array(HEADER);header.set(MAGIC);
 new DataView(header.buffer).setUint32(MAGIC.length,meta.length,false);
 return new Blob([header,meta,pdf],{type:'application/octet-stream'});
}
export async function parsePackage(blob){
 if(!(blob instanceof Blob)||blob.size<=HEADER||blob.size>HEADER+MAX_META+MAX_PDF)throw Error('繪本套件大小無效。');
 const head=new Uint8Array(await blob.slice(0,HEADER).arrayBuffer());
 if(!MAGIC.every((n,i)=>head[i]===n))throw Error('請選擇本站匯出的 .jialanbook 繪本套件。');
 const len=new DataView(head.buffer).getUint32(MAGIC.length,false);
 if(!len||len>MAX_META||HEADER+len>=blob.size)throw Error('繪本套件損壞或不完整。');
 let raw;try{raw=JSON.parse(decoder.decode(await blob.slice(HEADER,HEADER+len).arrayBuffer()))}catch{throw Error('套件書目資料損壞。')}
 const pdf=blob.slice(HEADER+len,blob.size,'application/pdf');
 const sha=await verifyPDF(pdf);
 return {...manifest(raw,sha),pdf};
}
export function prepareLocalRecord(parsed,{actualPages,id,cover='',trustReviewed=false}){
 if(!Number.isSafeInteger(actualPages)||actualPages!==parsed.transcript.pages.length)throw Error('朗讀稿頁數與實際 PDF 頁數不相符。');
 if(typeof id!=='string'||!id)throw Error('無法建立繪本識別碼。');
 const book={id,title:parsed.title,category:parsed.category,theme:parsed.theme,kind:'local',blob:parsed.pdf,cover,pages:actualPages,added:Date.now(),description:'匯入繪本套件'};
 const prefix='local:'+id+':';
 const edits=parsed.transcript.pages.map(p=>({id:prefix+p.page,text:p.text,approved:trustReviewed===true&&p.reviewed===true,savedAt:Date.now()}));
 edits.push({id:prefix+'story-range',storyStart:parsed.transcript.storyStart,storyEnd:parsed.transcript.storyEnd});
 return {book,edits};
}

const BOPOMOFO=/[\u3105-\u312f\u31a0-\u31bf\u02c9\u02ca\u02c7\u02cb\u02d9]/u;
const MANUAL=/^[\u3105-\u312f\u31a0-\u31bf\u02c9\u02ca\u02c7\u02cb\u02d9]{1,9}$/u;
const HAN=/\p{Script=Han}/u;
export function prepareAnnotationText(input){
 const chars=Array.from(String(input??''));const out=[];const overrides=new Map();
 for(let i=0;i<chars.length;i++){
  const c=chars[i];
  if(BOPOMOFO.test(c))continue;
  if(HAN.test(c)&&chars[i+1]==='['){
   const end=chars.indexOf(']',i+2);
   if(end>i+2&&end-i<12){
    const tag=chars.slice(i+2,end).join('');
    if(MANUAL.test(tag)){overrides.set(out.length,tag);out.push(c);i=end;continue;}
   }
  }
  out.push(c);
 }
 return {text:out.join(''),overrides};
}
export function stripForSpeech(input){
 return prepareAnnotationText(input).text.replace(/\r\n?/g,'\n').replace(/([\p{Script=Han}])[ \t\u3000]+(?=[\p{Script=Han}])/gu,'$1').replace(/[ \t]+\n/g,'\n').trim();
}
export function chunkSpeech(input,max=100){
 const chars=Array.from(String(input??''));if(!Number.isInteger(max)||max<10)max=100;
 const chunks=[];let pos=0;
 while(pos<chars.length){let end=Math.min(pos+max,chars.length);
  if(end<chars.length){let good=-1;for(let i=end-1;i>=pos+Math.floor(max*.35);i--){if(/[。！？!?；;，,、\n.]/u.test(chars[i])){good=i+1;break;}}if(good>pos)end=good;}
  chunks.push(chars.slice(pos,end).join(''));pos=end;
 }
 return chunks;
}
const initialMap={b:'ㄅ',p:'ㄆ',m:'ㄇ',f:'ㄈ',d:'ㄉ',t:'ㄊ',n:'ㄋ',l:'ㄌ',g:'ㄍ',k:'ㄎ',h:'ㄏ',j:'ㄐ',q:'ㄑ',x:'ㄒ',zh:'ㄓ',ch:'ㄔ',sh:'ㄕ',r:'ㄖ',z:'ㄗ',c:'ㄘ',s:'ㄙ'};
const finalMap={a:'ㄚ',o:'ㄛ',e:'ㄜ','ê':'ㄝ',ai:'ㄞ',ei:'ㄟ',ao:'ㄠ',ou:'ㄡ',an:'ㄢ',en:'ㄣ',ang:'ㄤ',eng:'ㄥ',er:'ㄦ',i:'ㄧ',ia:'ㄧㄚ',io:'ㄧㄛ',ie:'ㄧㄝ',iao:'ㄧㄠ',iu:'ㄧㄡ',iou:'ㄧㄡ',ian:'ㄧㄢ',in:'ㄧㄣ',iang:'ㄧㄤ',ing:'ㄧㄥ',iong:'ㄩㄥ',u:'ㄨ',ua:'ㄨㄚ',uo:'ㄨㄛ',uai:'ㄨㄞ',ui:'ㄨㄟ',uei:'ㄨㄟ',uan:'ㄨㄢ',un:'ㄨㄣ',uen:'ㄨㄣ',uang:'ㄨㄤ',ueng:'ㄨㄥ',ong:'ㄨㄥ',v:'ㄩ',ve:'ㄩㄝ',van:'ㄩㄢ',vn:'ㄩㄣ'};
const yMap={yi:'i',ya:'ia',yo:'io',ye:'ie',yao:'iao',you:'iou',yan:'ian',yin:'in',yang:'iang',ying:'ing',yong:'iong',yu:'v',yue:'ve',yuan:'van',yun:'vn'};
const wMap={wu:'u',wa:'ua',wo:'uo',wai:'uai',wei:'uei',wan:'uan',wen:'uen',wang:'uang',weng:'ueng'};
export function pinyinToZhuyin(input){
 let s=String(input??'').toLowerCase().trim().replace(/u:/g,'v').replace(/ü/g,'v');
 const mt=s.match(/^(.*?)([0-5])?$/u);if(!mt)return '';s=mt[1];let tone=mt[2]||'1',initial='',fin=s;
 if(yMap[s])fin=yMap[s];else if(wMap[s])fin=wMap[s];else{
  const m=s.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])/u);if(m){initial=m[1];fin=s.slice(initial.length);}
  if(['j','q','x'].includes(initial)&&fin.startsWith('u'))fin='v'+fin.slice(1);
 }
 let base=initialMap[initial]||'';
 if(fin==='i'&&['zh','ch','sh','r','z','c','s'].includes(initial)){}
 else if(finalMap[fin])base+=finalMap[fin];else return '';
 if(!base)return '';
 if(tone==='5'||tone==='0')return '˙'+base;
 return base+({'2':'ˊ','3':'ˇ','4':'ˋ'}[tone]||'');
}
export function extractTextItems(items,pageNumber,view){
 let s='';for(const item of items||[]){if(!item||typeof item.str!=='string')continue;
  const bottom=Array.isArray(view)&&view.length===4?view[1]+(view[3]-view[1])*.08:null;
  // Only discard a matching page number in the bottom margin, never unrelated numerals in the story.
  if(bottom!==null&&Number.isFinite(item.transform?.[5])&&item.transform[5]<bottom&&item.str.trim()===String(pageNumber))continue;
  s+=item.str+(item.hasEOL?'\n':' ')}
 return s.replace(/([\p{Script=Han}])[ \t\u3000]+(?=[\p{Script=Han}])/gu,'$1').replace(/\s+([，。！？、；：])/gu,'$1').replace(/[ \t]+\n/g,'\n').replace(/\n[ \t]+/g,'\n').trim();
}
export function safeCatalogPath(raw){
 if(typeof raw!=='string')return '';const s=raw.trim();
 if(!s.startsWith('books/')||!s.toLowerCase().endsWith('.pdf')||/[\\?#%\x00-\x1f]/u.test(s))return '';
 if(s.split('/').some(x=>!x||x==='.'||x==='..'))return '';return s;
}
export function safeCoverPath(raw){if(typeof raw!=='string')return '';const s=raw.trim();if(!s.startsWith('books/')||!/(?:\.png|\.jpe?g|\.webp)$/i.test(s)||/[\\?#%\x00-\x1f]/u.test(s)||s.split('/').some(x=>!x||x==='.'||x==='..'))return '';return s;}
export function validateCatalog(raw){
 if(!Array.isArray(raw))return [];const seen=new Set(),result=[];
 for(const b of raw){if(!b||typeof b!=='object')continue;
  const path=safeCatalogPath(b.path);const id=String(b.id||'').trim();const title=String(b.title||'').trim();
  if(!path||!id||!title||seen.has(id)||id.length>100||title.length>150)continue;
  seen.add(id);const category=String(b.category||'未分類').slice(0,40),description=String(b.description||'').slice(0,200);
  const theme=['forest','ocean','sunny','night','school'].includes(b.theme)?b.theme:'forest';
  const cover=safeCoverPath(b.cover);result.push({id,title,path,category,description,theme,kind:'shared',...(cover?{cover}:{})});
 }
 return result;
}
export class ReaderGate{
 constructor(){this.book=0;this.pageEpoch=0;this.runEpoch=0;this.active=null;this.total=0;this.page=1}
 newBook(total){this.book++;this.pageEpoch++;this.stopReading();this.total=Math.max(0,Number(total)||0);this.page=1}
 pageStamp(){return this.book+':'+this.pageEpoch}
 isPage(stamp){return stamp===this.pageStamp()}
 setPage(n){this.stopReading();const dest=Math.min(this.total||1,Math.max(1,Math.floor(Number(n))||1));this.page=dest;this.pageEpoch++;return this.page}
 beginReading(){this.active=++this.runEpoch;return this.active}
 isReading(run){return this.active===run&&run!==null}
 stopReading(){this.active=null;this.runEpoch++}
 advance(run){if(!this.isReading(run)||this.page>=this.total)return false;this.page++;this.pageEpoch++;return true}
}
export async function runReadingSequence({gate,run,auto=false,getText,speak,playPage=async()=>null,prepareNext,skipBlank=()=>false,endPage=()=>gate.total}){
 while(gate.isReading(run)){
  const stamp=gate.pageStamp(),pg=gate.page;
  const value=await getText(pg,stamp);
  if(!gate.isReading(run)||!gate.isPage(stamp))return {kind:'cancelled'};
  if(value?.review)return {kind:'ocr-review',page:pg,message:value.message||'辨識結果待老師核對。'};
  const text=stripForSpeech(typeof value==='object'&&value!==null?value.text:value);
  if(!text){if(auto&&skipBlank()){if(pg>=endPage()||!gate.advance(run))return {kind:'book-complete',page:gate.page};await prepareNext(gate.page);continue}return {kind:'blank',page:pg}}
  const override=await playPage(pg,run,stamp,value);
  if(!gate.isReading(run)||!gate.isPage(stamp))return {kind:'cancelled'};
  if(override!==null){if(!override?.ok)return {kind:'speech-error',message:override?.message||'音訊未完成',page:pg}}
  else for(const chunk of chunkSpeech(text,88)){
    if(!gate.isReading(run)||!gate.isPage(stamp))return {kind:'cancelled'};
    const result=await speak(chunk,run);
    if(!gate.isReading(run)||!gate.isPage(stamp))return {kind:'cancelled'};
    if(!result?.ok)return {kind:'speech-error',message:result?.message||'語音未完成',page:pg};
  }
  if(!auto)return {kind:'page-complete',page:pg};
  if(pg>=endPage()||!gate.advance(run))return {kind:'book-complete',page:pg};
  await prepareNext(gate.page);
 }
 return {kind:'cancelled'};
}

export function assessOcr(value,confidence,mode='chinese',flags=false){
 const text=String(value??'').trim(),clean=stripForSpeech(text),chars=Array.from(clean).filter(c=>!/\s/u.test(c));
 const han=chars.filter(c=>/\p{Script=Han}/u.test(c)).length, abnormal=chars.filter(c=>/[#=<>~\^|{}\\�≈≥≤]/u.test(c)).length;
 const latin=chars.filter(c=>/[a-zA-Z]/u.test(c)).length;
 const review=!clean||!Number.isFinite(confidence)||confidence<80||flags||abnormal>0||(mode==='chinese'&&(han===0||latin>Math.max(2,han*.12)));
 return {text,review,confidence,message:review?(!clean?'OCR 沒找到文字區域，不代表本頁沒有文字。請老師核對或手動輸入。':'OCR 可能漏字或誤辨，請老師核對並儲存修訂，再繼續朗讀。'):''};
}
export function validateTranscript(data,pdfSha,total){
 if(data?.schema!=='jialan-transcript-v1'||typeof pdfSha!=='string'||!/^([a-f0-9]{64})$/i.test(pdfSha)||data.pdfSha256?.toLowerCase()!==pdfSha.toLowerCase())throw Error('朗讀稿與目前 PDF 不相符。');
 if(!Number.isSafeInteger(total)||total<1||!Array.isArray(data.pages)||data.pages.length!==total)throw Error('朗讀稿頁數與 PDF 不相符。');
 const seen=new Set(),out=[];for(const x of data.pages){if(!x||!Number.isSafeInteger(x.page)||x.page<1||x.page>total||seen.has(x.page)||typeof x.text!=='string'||x.text.length>30000)throw Error('朗讀稿有缺頁、重複頁或無效頁碼／文字。');seen.add(x.page);out.push({page:x.page,text:x.text,reviewed:x.reviewed===true});}return out.sort((a,b)=>a.page-b.page);
}
export function validateStoryRange(data,total){
 if(!Number.isSafeInteger(total)||total<1)throw Error('故事頁數無效。');
 const start=data?.storyStart??1,end=data?.storyEnd??total;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end>total||start>end)throw Error('故事起訖頁與 PDF 不相符。');
 return {start,end};
}

export function contextZhuyin(chars,i){
 const c=chars[i],prev=chars.slice(Math.max(0,i-6),i).join(''),next=chars.slice(i+1,i+5).join('');
 if(c==='還'){if(/^(給|款|錢|回|書|掉)/u.test(next)||/歸$/u.test(prev))return 'ㄏㄨㄢˊ';if(/^(有|會|要|能|在|沒|是|可|放)/u.test(next))return 'ㄏㄞˊ'}
 if(c==='地'&&/(小心翼翼|開心|飛快|迅速|安安穩穩|特別|特意|懊惱|慌張|出乎意料|抓狂|上氣不接下氣|結結巴巴|純真|專注|快樂|慢慢|輕輕|悄悄|大聲|認真|仔細|緊緊)$/u.test(prev))return '˙ㄉㄜ';
 return '';
}

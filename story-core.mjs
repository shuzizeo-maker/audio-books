// Shared schema and portable PDF/transcript builder. No network, credentials, or DOM.
const clean=(v,max,label,min=1)=>{if(typeof v!=='string'||v.trim().length<min||Array.from(v.trim()).length>max)throw Error(label+'格式或長度不正確');return v.trim()};
export function validateStory(s,expected){
 if(s?.schema!=='jialan-story-v1'||!Array.isArray(s.pages)||s.pages.length<3||s.pages.length>21||(expected!==undefined&&s.pages.length!==expected+1))throw Error('繪本稿需要封面與 2–20 頁連續故事內頁。');
 const title=clean(s.title,100,'書名'),characters=clean(s.characters,1200,'角色設定'),style=clean(s.style,100,'畫風');
 const pages=s.pages.map((p,i)=>{if(p?.page!==i+1)throw Error('頁碼不連續或重複：第 '+(i+1)+' 頁');return {page:i+1,text:i===0?title:clean(p.text,350,'第 '+(i+1)+' 頁文字'),prompt:clean(p.prompt,1200,'第 '+(i+1)+' 頁插畫提示')}});
 return {schema:'jialan-story-v1',title,characters,style,pages};
}
export function storyPrompt({topic,grade,count,style}){
 topic=clean(topic,800,'主題');grade=clean(grade,50,'適讀年級');style=clean(style,100,'畫風');if(!Number.isInteger(count)||count<2||count>20)throw Error('故事內頁數需為 2–20 頁。');
 return '你是臺灣國小原創兒童繪本作家。請以臺灣繁體中文創作全新故事，不改寫現有著作，不含真實學生個資，避免不實文化歸屬。主題：'+topic+'；讀者：'+grade+'；畫風：'+style+'。生成封面加上 '+count+' 個故事內頁，總計 '+(count+1)+' 頁，page 從 1 連續編號。每頁正文依年級控制在適合朗讀的短句，不超過 350 字；封面 text 只寫書名。先建立角色外貌、服裝、色彩的固定設定（characters），每頁 prompt 描述該頁動作、場景、構圖、表情，插畫中不要有任何文字，文字由系統另行顯示。僅輸出合法 JSON 不加 Markdown：{"schema":"jialan-story-v1","title":"書名","characters":"角色一致設定","style":"畫風","pages":[{"page":1,"text":"書名","prompt":"封面構圖"},{"page":2,"text":"正文","prompt":"插畫構圖"}]}。請完整輸出所有頁。';
}
export function illustrationPrompt(s,page){
 const p=s.pages[page-1];if(!p||p.page!==page)throw Error('頁碼不正確');
 return '原創兒童繪本，橫式 4:3，以圖為主。保持與同書角色和參考圖一致的臉部、輪廓、配色、服裝。畫風：'+s.style+'。角色設定：'+s.characters+'。本頁情境：'+p.prompt+'。請生成獨立完整插畫，不要任何文字、注音、標題、標誌、邊框或分格。適齡、溫暖、可供教學。';
}
export async function makeTranscript(s,bytes){const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');return {schema:'jialan-transcript-v1',pdfSha256:sha,title:s.title,storyStart:2,storyEnd:s.pages.length,pages:s.pages.map(p=>({page:p.page,text:p.text,reviewed:true}))}}
// JPEG raster pages only: byte-counted stream lengths and xref. Width and height in PDF points
// follow the raster ratio; no embedded image/text assets are fetched.
export function jpegPDF(pages){
 if(!Array.isArray(pages)||!pages.length||pages.length>21)throw Error('PDF 頁數不正確');
 const enc=new TextEncoder(),chunks=[],offsets=[0];let len=0;
 function add(x){const b=typeof x==='string'?enc.encode(x):x;chunks.push(b);len+=b.length}
 function obj(id,parts){offsets[id]=len;add(id+' 0 obj\n');for(const p of parts)add(p);add('\nendobj\n')}
 add('%PDF-1.4\n');add(new Uint8Array([37,226,227,207,211,10]));
 obj(1,['<< /Type /Catalog /Pages 2 0 R >>']);
 obj(2,['<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>']);
 pages.forEach(({bytes,width,height},i)=>{
  if(!(bytes instanceof Uint8Array)||bytes.length<4||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>4000||height>4000)throw Error('插畫 JPEG 或尺寸無效');
  const n=3+i*3,w=720,h=Math.round(720*height/width),stream='q\n'+w+' 0 0 '+h+' 0 0 cm\n/Im0 Do\nQ\n';
  obj(n,['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] /Resources << /XObject << /Im0 '+(n+1)+' 0 R >> >> /Contents '+(n+2)+' 0 R >>']);
  obj(n+1,['<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.length+' >>\nstream\n',bytes,'\nendstream']);
  obj(n+2,['<< /Length '+enc.encode(stream).length+' >>\nstream\n',stream,'endstream']);
 });
 const xref=len;add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');for(const o of offsets.slice(1))add(String(o).padStart(10,'0')+' 00000 n \n');add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
 const output=new Uint8Array(len);let pos=0;for(const c of chunks){output.set(c,pos);pos+=c.length;}return output;
}
// Approved original story source, separate from subsequent manual edits.
export function originalPage(book,num){const t=book?.manuscript,p=t?.pages?.[num-1];return t?.schema==='jialan-transcript-v1'&&p?.page===num&&p.reviewed===true&&typeof p.text==='string'?{text:p.text,origin:'原創繪本核對稿',manual:true}:null}

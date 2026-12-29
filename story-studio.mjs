import {validateStory,storyPrompt,illustrationPrompt,makeTranscript,jpegPDF} from './story-core.mjs';
import {TeacherAPI} from './byok-client.mjs';
const $=id=>document.getElementById(id);
const demo={schema:'jialan-story-v1',title:'小兔米米的勇氣',characters:'米米是一隻奶油白色小兔，長耳朵、粉紅鼻子、祖母綠圍巾；朋友小鳥是藍色。',style:'柔和綠色手繪童書插畫',pages:[{page:1,text:'小兔米米的勇氣',prompt:'清晨森林，小兔米米望向山丘，溫暖明亮的封面。'},{page:2,text:'米米聽見小鳥在樹下哭泣。牠停下腳步，輕聲問：「你還好嗎？」',prompt:'米米在大樹下遇見藍色小鳥，關心牠的表情。'},{page:3,text:'米米陪小鳥找到家。原來勇氣，就是願意伸出援手。',prompt:'夕陽森林，米米與小鳥在溫暖的家旁一起微笑。'}]};
function canvasBlob(c){return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('無法轉換圖片')),'image/jpeg',.88))}
async function raster(blob){
 if(!(blob instanceof Blob)||blob.size>15_000_000)throw Error('插畫上限 15 MB');
 const bm=await createImageBitmap(blob);try{if(bm.width*bm.height>45_000_000)throw Error('插畫尺寸過大');const k=Math.min(1,1500/Math.max(bm.width,bm.height)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(bm.width*k));c.height=Math.max(1,Math.round(bm.height*k));const g=c.getContext('2d',{alpha:false});g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(bm,0,0,c.width,c.height);return await canvasBlob(c)}finally{bm.close()}
}
async function fixture(page){
 const c=document.createElement('canvas');c.width=1200;c.height=900;const g=c.getContext('2d');const sky=g.createLinearGradient(0,0,0,900);sky.addColorStop(0,page===3?'#fbd3a5':'#c9e9e0');sky.addColorStop(1,'#f8eacb');g.fillStyle=sky;g.fillRect(0,0,1200,900);
 function ellipse(x,y,rx,ry,color){g.fillStyle=color;g.beginPath();g.ellipse(x,y,rx,ry,0,0,Math.PI*2);g.fill()}
 ellipse(960,160,82,82,'#f7d47c');ellipse(100,590,500,270,'#94bfa7');ellipse(900,590,570,310,'#83af91');ellipse(620,830,800,300,'#b5ce9c');ellipse(740,900,305,280,'#e9d5a5');
 for(let i=0;i<6;i++){const x=[65,185,1030,1140,310,890][i],y=400+i%3*35;g.fillStyle='#8b7657';g.fillRect(x-14,y,28,260);ellipse(x,y-65,95,135,'#60977a');ellipse(x-55,y-38,63,88,'#79a88a')}
 if(page===3){g.fillStyle='#c68b68';g.fillRect(820,450,164,136);g.fillStyle='#945d49';g.beginPath();g.moveTo(790,450);g.lineTo(902,350);g.lineTo(1015,450);g.fill();ellipse(902,505,33,37,'#f8ddb7')}
 const x=page===1?590:440,y=page===1?625:650;ellipse(x,y+120,135,24,'#8a9c77');ellipse(x+85,y+50,43,44,'#fff7e6');ellipse(x,y+55,95,115,'#fcf1db');ellipse(x-43,y-150,27,101,'#fcf1db');ellipse(x+43,y-150,27,101,'#fcf1db');ellipse(x-43,y-150,11,72,'#e8bdb3');ellipse(x+43,y-150,11,72,'#e8bdb3');ellipse(x,y-50,100,86,'#fff5e1');ellipse(x-32,y-58,8,11,'#443e39');ellipse(x+32,y-58,8,11,'#443e39');ellipse(x,y-28,11,7,'#c78c87');ellipse(x-62,y-25,16,10,'#efc4b7');ellipse(x+62,y-25,16,10,'#efc4b7');g.fillStyle='#398062';g.fillRect(x-80,y+6,160,31);g.fillRect(x+42,y+25,28,90);
 if(page!==1){const bx=page===2?755:780,by=page===2?690:510;ellipse(bx,by,62,42,'#5e9ab6');ellipse(bx+44,by-25,36,36,'#74b5cc');ellipse(bx+53,by-29,5,6,'#253943');g.fillStyle='#deac58';g.beginPath();g.moveTo(bx+78,by-24);g.lineTo(bx+106,by-14);g.lineTo(bx+78,by-4);g.fill();ellipse(bx-18,by+8,35,20,'#467d9c')}
 for(let i=0;i<24;i++){const fx=(i*131+75)%1200,fy=795+(i*19)%75;ellipse(fx,fy,7,8,i%2?'#f6e08c':'#e9aea2');}
 return canvasBlob(c)
}
function dataURL(b){return new Promise((resolve,reject)=>{const f=new FileReader();f.onload=()=>resolve(f.result);f.onerror=reject;f.readAsDataURL(b)})}
async function pageRaster(blob,text,cover){
 const img=await createImageBitmap(blob);try{
  const width=1600, pictureH=1160,pad=70,c=document.createElement('canvas');c.width=width;c.height=pictureH+210;let g=c.getContext('2d',{alpha:false});
  const font=cover?64:40,lineH=cover?84:61;g.font='600 '+font+'px "Noto Sans TC","Microsoft JhengHei",sans-serif';let lines=[];for(const para of text.split('\n')){let line='';for(const ch of Array.from(para)){if(line&&g.measureText(line+ch).width>width-2*pad){lines.push(line);line=ch}else line+=ch}lines.push(line)}
  c.height=pictureH+Math.max(140,lines.length*lineH+80);g=c.getContext('2d',{alpha:false});g.fillStyle='#fff9ed';g.fillRect(0,0,c.width,c.height);const k=Math.min(width/img.width,pictureH/img.height);g.drawImage(img,(width-img.width*k)/2,(pictureH-img.height*k)/2,img.width*k,img.height*k);g.fillStyle='#244d42';g.font='600 '+font+'px "Noto Sans TC","Microsoft JhengHei",sans-serif';g.textAlign=cover?'center':'left';g.textBaseline='top';lines.forEach((line,i)=>g.fillText(line,cover?width/2:pad,pictureH+36+i*lineH));
  const result=await canvasBlob(c);return {bytes:new Uint8Array(await result.arrayBuffer()),width:c.width,height:c.height};
 }finally{img.close()}
}
export function setupStoryStudio({config,open,save}){
 const api=new TeacherAPI(config);let story=null,images=[],approved=[],page=1,busy=false,cached=null,previewURL='',widget=null,challenge='',widgetLoad=null;
 const status=(t,k='')=>{$('studioStatus').textContent=t;$('studioStatus').dataset.kind=k};
 const fields=()=>({topic:$('studioTopic').value,grade:$('studioGrade').value,count:Number($('studioCount').value),style:$('studioStyle').value});
 function clearKey(){api.clear();$('studioKey').value='';$('studioConsent').checked=false;challenge='';try{if(widget!==null)window.turnstile?.reset(widget)}catch{}}
 $('storyDialog').addEventListener('close',clearKey);
 let fullControl=Array.from($('storyDialog').querySelectorAll('button,input,textarea,select'));
 function enable(){for(const b of [...fullControl,...$('studioPageTabs').querySelectorAll('button')])b.disabled=busy;const complete=!!story&&approved.every(Boolean)&&images.every(Boolean);
  $('studioDownloadDraft').disabled=busy||!story;for(const id of ['studioMakePDF','studioMakeTranscript','studioRead'])$(id).disabled=busy||!complete;
  for(const id of ['studioActivate','studioKey','studioGenerateStory','studioGenerateImage','studioUseReference'])$(id).disabled=busy||!api.storyReady;
  $('studioGenerateImage').disabled||=!story;$('studioApprove').disabled=busy||!images[page-1];$('studioPageText').readOnly=page===1;
 }
 async function run(fn){if(busy)return;busy=true;enable();try{await fn()}catch(e){status(e.message||'操作未完成。','warn')}finally{busy=false;enable()}}
 function revoke(){if(previewURL)URL.revokeObjectURL(previewURL);previewURL=''}
 function render(){
  $('studioEditor').hidden=!story;if(!story){enable();return}
  $('studioBookTitle').value=story.title;$('studioBookStyle').value=story.style;$('studioCharacters').value=story.characters;
  const tabs=$('studioPageTabs');tabs.replaceChildren();story.pages.forEach((p,i)=>{const b=document.createElement('button');b.type='button';b.textContent=i===0?'封面':'第 '+(i+1)+' 頁';b.setAttribute('aria-pressed',String(page===i+1));b.classList.toggle('approved',approved[i]);b.disabled=busy;b.onclick=()=>{if(!busy){page=i+1;render()}};tabs.append(b)});
  const p=story.pages[page-1];$('studioPageText').value=p.text;$('studioPagePrompt').value=p.prompt;$('studioApprove').checked=approved[page-1];revoke();const t=$('studioPreview');t.replaceChildren();if(images[page-1]){const img=document.createElement('img');previewURL=URL.createObjectURL(images[page-1]);img.src=previewURL;img.alt='第 '+page+' 頁插畫';t.append(img)}else t.textContent='本頁尚無插畫（請上傳或生成）';
  $('studioSummary').textContent=story.title+'｜'+story.pages.length+' 頁（含封面）｜插畫 '+images.filter(Boolean).length+'／'+images.length+'｜核對 '+approved.filter(Boolean).length+'／'+approved.length;
  enable();
 }
 function setStory(s){story=validateStory(s);page=1;images=Array(story.pages.length).fill(null);approved=images.map(()=>false);cached=null;render()}
 function changed(all=false){cached=null;if(all)approved.fill(false);else approved[page-1]=false;$('studioApprove').checked=false;render()}
 function replaceOK(){return !story||confirm('載入新故事會取代本視窗的未儲存故事與插畫。是否繼續？')}
 function loadDraft(s){setStory(s);$('studioJSON').value=JSON.stringify(story,null,2);status('故事已載入。請逐頁選擇插畫並核對。')}
 for(const id of ['storyNav','storyLaunch'])$(id).onclick=()=>{open('storyDialog');$('studioAPIState').textContent=api.storyReady?'已配置正式安全後端；請先驗證、確認可能費用，再逐次生成。':'生成 API 尚未啟用。本機示範、外部 AI JSON 與插畫匯入仍可完整測試。';render()};
 const copy=async(t)=>{try{await navigator.clipboard.writeText(t);status('已複製提示詞。')}catch{window.prompt('請手動複製下列提示詞：',t);status('可手動複製提示詞。')}};
 $('studioCopy').onclick=()=>run(()=>copy(storyPrompt(fields())));
 $('studioCopyImage').onclick=()=>run(()=>copy(illustrationPrompt(validateStory(story),page)));
 $('studioImport').onclick=()=>run(async()=>{const s=validateStory(JSON.parse($('studioJSON').value));if(replaceOK())loadDraft(s)});
 $('studioJSONFile').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)run(async()=>{if(f.size>300000)throw Error('故事 JSON 過大');const s=validateStory(JSON.parse(await f.text()));if(replaceOK())loadDraft(s)})};
 $('studioDemo').onclick=()=>run(async()=>{if(!replaceOK())return;loadDraft(demo);for(let i=0;i<3;i++)images[i]=await fixture(i+1);render();status('已載入免費原創示例：「小兔米米的勇氣」。插畫為本機示意，未呼叫 AI。逐頁核對後即可閱讀。')});
 $('studioImageFile').onchange=e=>{const f=e.target.files[0];e.target.value='';if(!f||!story)return;run(async()=>{if(!['image/jpeg','image/png','image/webp'].includes(f.type))throw Error('僅支援 JPG、PNG、WebP');images[page-1]=await raster(f);changed();status('已匯入本頁插畫，請核對。')})};
 // Text changes retain the current images, but revoke approval. Do not redraw on each keystroke.
 function dirty(all=false){cached=null;if(all)approved.fill(false);else approved[page-1]=false;$('studioApprove').checked=false;for(const [i,b] of Array.from($('studioPageTabs').children).entries())b.classList.toggle('approved',approved[i]);$('studioSummary').textContent=story.title+'｜'+story.pages.length+' 頁｜插畫 '+images.filter(Boolean).length+'／'+images.length+'｜核對 '+approved.filter(Boolean).length+'／'+approved.length;enable()}
 $('studioBookTitle').oninput=e=>{story.title=e.target.value;story.pages[0].text=story.title;if(page===1)$('studioPageText').value=story.title;dirty(true)};
 $('studioBookStyle').oninput=e=>{story.style=e.target.value;dirty(true)};$('studioCharacters').oninput=e=>{story.characters=e.target.value;dirty(true)};
 $('studioPageText').oninput=e=>{story.pages[page-1].text=e.target.value;dirty()};$('studioPagePrompt').oninput=e=>{story.pages[page-1].prompt=e.target.value;dirty()};
 $('studioApprove').onchange=e=>{try{validateStory(story);if(!images[page-1])throw Error('缺少插畫');approved[page-1]=e.target.checked;cached=null;render();status('已核對 '+approved.filter(Boolean).length+'／'+approved.length+' 頁。')}catch(err){e.target.checked=false;status(err.message,'warn');enable()}};
 async function build(){if(cached)return cached;if(!story||!approved.every(Boolean)||!images.every(Boolean))throw Error('需逐頁核對所有文字及插畫。');const s=validateStory(story),r=[];for(let i=0;i<s.pages.length;i++){status('整理圖文第 '+(i+1)+'／'+s.pages.length+' 頁…');r.push(await pageRaster(images[i],s.pages[i].text,i===0))}const bytes=jpegPDF(r);return cached={story:s,bytes,transcript:await makeTranscript(s,bytes),blob:new Blob([bytes],{type:'application/pdf'}),cover:await dataURL(images[0])}}
 function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),3000)}
 $('studioDownloadDraft').onclick=()=>run(async()=>{const s=validateStory(story);download(new Blob([JSON.stringify(s,null,2)],{type:'application/json'}),s.title+'-故事稿.json');status('已下載故事稿，不含圖片。')});
 $('studioMakePDF').onclick=()=>run(async()=>{const b=await build();download(b.blob,b.story.title+'.pdf');status('已下載 PDF，請一併下載配對朗讀 JSON。')});
 $('studioMakeTranscript').onclick=()=>run(async()=>{const b=await build();download(new Blob([JSON.stringify(b.transcript,null,2)],{type:'application/json'}),b.story.title+'-朗讀稿.json');status('已下載與本 PDF 完全配對的朗讀稿。')});
 $('studioRead').onclick=()=>run(async()=>{const b=await build();await save(b);status('已加入本機書架並開啟閱讀器。')});
 async function setupChallenge(){if(!api.storyReady)throw Error('安全後端尚未啟用。');if(!window.turnstile){widgetLoad??=new Promise((resolve,reject)=>{const tag=document.createElement('script');tag.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';tag.onload=resolve;tag.onerror=reject;document.head.append(tag)});await widgetLoad}if(widget===null)widget=window.turnstile.render('#studioChallenge',{sitekey:config.turnstileSiteKey,action:'teacher-ocr',callback:t=>{challenge=t},'expired-callback':()=>{challenge=''}});else window.turnstile.reset(widget)}
 $('studioActivate').onclick=()=>run(async()=>{if(!challenge){await setupChallenge();status('請完成驗證，再按一次啟用。');return}const t=challenge;challenge='';await api.activate(t);status('已完成安全驗證，15 分鐘內可使用。')});
 $('studioClear').onclick=()=>{clearKey();status('已清除金鑰及驗證。')};
 async function call(body,description){if(!api.storyReady||!api.session||Date.now()>=api.session.expires||!$('studioConsent').checked||$('studioKey').value.trim().length<20)throw Error('請先完成驗證、填金鑰及勾選外送與可能費用。');if(!confirm(description+'，使用 '+body.model+'，最多一次 API 請求，可能計費。確定送出？'))return null;let key=$('studioKey').value.trim();try{return await api.create({...body,apiKey:key,consent:true})}finally{key=''}}
 $('studioGenerateStory').onclick=()=>run(async()=>{const b=fields();storyPrompt(b);if(!replaceOK())return;const s=await call({kind:'story',model:$('studioTextModel').value.trim(),...b},'生成 '+b.count+' 頁故事稿及封面');if(s)loadDraft(validateStory(s,b.count))});
 $('studioGenerateImage').onclick=()=>run(async()=>{const s=validateStory(story);let reference;if($('studioUseReference').checked){if(page===1||!approved[0]||!images[0])throw Error('請先核對封面，再用於其他頁參考');reference=await dataURL(images[0]);if(reference.length>2_000_000)throw Error('封面參考圖過大，請壓縮後重試。')}if(images[page-1]&&!confirm('以新插畫取代本頁原圖？'))return;const result=await call({kind:'image',model:$('studioImageModel').value,prompt:illustrationPrompt(s,page),...(reference?{reference}:{})},'生成第 '+page+' 頁插畫'+(reference?'（外送封面參考圖）':''));if(result){const m=result.image?.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);if(!m||result.image.length>8_000_000)throw Error('返回圖片無效');const bytes=Uint8Array.from(atob(m[2]),c=>c.charCodeAt(0));images[page-1]=await raster(new Blob([bytes],{type:m[1]}));changed();status('已取得本頁插畫，待教師核對。')}});
 enable();
}

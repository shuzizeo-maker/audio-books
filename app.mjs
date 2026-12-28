import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
import {pinyin} from './vendor/pinyin/index.mjs';
import {stripForSpeech,chunkSpeech,pinyinToZhuyin,prepareAnnotationText,extractTextItems,safeCatalogPath,safeCoverPath,validateCatalog,ReaderGate,runReadingSequence} from './core.mjs';

const $=id=>document.getElementById(id);
const asset=path=>new URL(path,import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc=asset('./vendor/pdfjs/pdf.worker.min.mjs');
const PDF_OPTIONS={cMapUrl:asset('./vendor/pdfjs/cmaps/'),cMapPacked:true,standardFontDataUrl:asset('./vendor/pdfjs/standard_fonts/'),wasmUrl:asset('./vendor/pdfjs/wasm/'),iccUrl:asset('./vendor/pdfjs/iccs/'),isEvalSupported:false,enableXfa:false};
const themes={forest:'森林綠',ocean:'海洋藍',sunny:'暖陽橘',night:'星空紫',school:'花漾粉'};
const themeGlyph={forest:'♧',ocean:'≈',sunny:'☀',night:'☾',school:'✿'};
const demos=[
 {id:'seed-text',title:'小種子的旅行',description:'原創三頁示範｜文字型電子繪本，可直接朗讀。',category:'自然生態',theme:'forest',kind:'demo',url:'./demo/seed-text.pdf',cover:'./demo/seed-cover.webp',label:'文字型 PDF'},
 {id:'seed-scan',title:'小種子的旅行・掃描版',description:'同一本原創示範的純圖片 PDF，試用掃描文字辨識。',category:'自然生態',theme:'ocean',kind:'demo',url:'./demo/seed-scan.pdf',cover:'./demo/seed-cover.webp',label:'掃描型 PDF'}
];
let shared=[],localBooks=[],filterKind='all',uploadFile=null,book=null,pdf=null,loadingTask=null,loadEpoch=0;
let pageTexts=new Map(),pendingPage=Promise.resolve(),visualEpoch=0,renderTask=null,resizeTimer=null,editTimer=null;
let speechResolve=null,activeUtterance=null,ttsBusy=false,ttsPaused=false,autoMode=false,currentRun=null,voiceList=[];
let ocrWorker=null,ocrWorkerMode='',ocrQueue=Promise.resolve(),ocrJobs=new Map(),ocrStamp=null;
let catalogDraft=[];
const gate=new ReaderGate();
const STORE='jialan-audio-books-v3';
let dbPromise=null;
function getDB(){
 if(dbPromise)return dbPromise;
 dbPromise=new Promise((resolve,reject)=>{if(!('indexedDB'in window)){reject(Error('此瀏覽器不支援本機書架'));return}
 const req=indexedDB.open(STORE,1);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('books'))db.createObjectStore('books',{keyPath:'id'});if(!db.objectStoreNames.contains('edits'))db.createObjectStore('edits',{keyPath:'id'})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||Error('無法開啟本機書架'));req.onblocked=()=>reject(Error('本機書架正在其他分頁使用'));});
 dbPromise.catch(()=>{dbPromise=null});return dbPromise;
}
async function idb(op,store,record){
 const db=await getDB();return new Promise((resolve,reject)=>{const tx=db.transaction(store,op==='get'||op==='getAll'?'readonly':'readwrite');const s=tx.objectStore(store);const q=op==='getAll'?s.getAll():op==='get'?s.get(record):op==='put'?s.put(record):s.delete(record);
 let value;q.onsuccess=()=>{value=q.result};q.onerror=()=>reject(q.error);tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('儲存被中斷'));});
}
function themeFor(title){let h=0;for(const c of Array.from(title))h=(h*31+c.codePointAt(0))>>>0;return Object.keys(themes)[h%Object.keys(themes).length]}
function msg(id,text,kind=''){const e=$(id);if(!e)return;e.textContent=text??'';e.dataset.kind=kind}
function status(text,kind=''){msg('playerStatus',text,kind)}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
function showDialog(id){const dialog=$(id);if(!dialog.open){if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','')}}
function closeDialog(id){const d=$(id);if(d.open&&d.close)d.close();else d.removeAttribute('open')}
document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>closeDialog(b.dataset.close)));
for(const dlg of document.querySelectorAll('dialog'))dlg.addEventListener('click',e=>{if(e.target===dlg)closeDialog(dlg.id)});

async function loadShared(){
 try{const r=await fetch(asset('./books/catalog.json'),{cache:'no-cache'});if(!r.ok)throw Error('無法取得館藏');shared=validateCatalog(await r.json());}
 catch(e){shared=[];msg('catalogNotice','目前無法載入共用館藏清單；可直接上傳 PDF 或閱讀操作示範。請確認網站透過 HTTPS／本機 HTTP 執行，而非直接雙擊 file://。','warn')}
 renderShelf();
}
async function loadLocal(){try{localBooks=(await idb('getAll','books')).filter(b=>b&&b.blob instanceof Blob).map(b=>({...b,kind:'local'})).sort((a,b)=>(b.added||0)-(a.added||0));}
 catch(e){localBooks=[];msg('catalogNotice','本機書架暫時無法存取，仍可上傳 PDF 直接閱讀。','warn')}renderShelf()}
function allBooks(){return [...shared,...localBooks,...demos]}
function renderShelf(){
 const grid=$('bookGrid');const raw=allBooks();const select=$('categoryFilter');const old=select.value;
 const categories=[...new Set(raw.map(x=>x.category||'未分類'))].sort((a,b)=>a.localeCompare(b,'zh-Hant-TW'));
 select.replaceChildren(el('option','', '所有分類'));select.firstChild.value='';
 for(const c of categories){const o=el('option','',c);o.value=c;select.append(o)}select.value=categories.includes(old)?old:'';
 const query=$('bookSearch').value.trim().toLocaleLowerCase('zh-Hant-TW');
 let books=raw.filter(b=>(filterKind==='all'||b.kind===filterKind)&&(!$('categoryFilter').value||b.category===$('categoryFilter').value)&&(!query||[b.title,b.category,b.description].filter(Boolean).join(' ').toLocaleLowerCase('zh-Hant-TW').includes(query)));
 if($('sortBooks').value==='title')books=books.slice().sort((a,b)=>a.title.localeCompare(b.title,'zh-Hant-TW'));
 $('catalogCount').textContent=books.length+' 本繪本｜學校館藏 '+shared.length+' 本 · 本機 '+localBooks.length+' 本 · 示範 '+demos.length+' 本';
 grid.replaceChildren();if(!books.length){const empty=el('div','empty-shelf');empty.append(el('strong','',filterKind==='shared'?'學校館藏等你加入':filterKind==='local'?'本機書架還沒有書':'沒有符合搜尋的繪本'),el('p','',filterKind==='shared'?'管理者可添加有權分享的 PDF 與書目清單。':'調整搜尋條件，或上傳 PDF 開始閱讀。'));grid.append(empty);return;}
 for(const b of books){
  const card=el('article','book-card');card.dataset.theme=themes[b.theme]?b.theme:'forest';
  const cover=el('div','book-cover'),kind=el('span','book-kind',b.kind==='shared'?'學校館藏':b.kind==='local'?'本機繪本':'原創示範');
  if((b.kind==='demo'&&b.cover)||(b.kind==='shared'&&safeCoverPath(b.cover))||(b.kind==='local'&&typeof b.cover==='string'&&b.cover.startsWith('data:image/'))){
   const img=el('img');img.alt=b.title+' 封面';img.loading='lazy';img.src=b.kind==='local'?b.cover:asset(b.cover);img.onerror=()=>{img.remove();const fake=el('div','book-cover-placeholder');fake.append(el('span','',themeGlyph[b.theme]||'▤'),el('strong','',b.title),el('small','','有聲繪本'));cover.insertBefore(fake,kind)};cover.append(img);
  }else{const fake=el('div','book-cover-placeholder');fake.append(el('span','',themeGlyph[b.theme]||'▤'),el('strong','',b.title),el('small','','有聲繪本'));cover.append(fake)}cover.append(kind);
  const body=el('div','book-body');body.append(el('h3','',b.title),el('p','book-desc',b.description||'翻開這本繪本，開始閱讀與朗讀。'));
  const meta=el('div','book-meta');meta.append(el('span','',b.category||'未分類'),el('span','',themes[b.theme]||themes.forest));if(b.label)meta.append(el('span','',b.label));if(Number.isInteger(b.pages))meta.append(el('span','',b.pages+' 頁'));
  const actions=el('div','book-actions'),read=el('button','read-btn','▶ 開始閱讀');read.type='button';read.setAttribute('aria-label','閱讀 '+b.title);read.addEventListener('click',()=>openBook(b));actions.append(read);
  if(b.kind==='local'){const remove=el('button','remove-btn','移除');remove.type='button';remove.setAttribute('aria-label','移除本機繪本 '+b.title);remove.addEventListener('click',async()=>{if(!confirm('只移除此裝置的本機繪本「'+b.title+'」？原始 PDF 與學校館藏不受影響。'))return;try{await idb('delete','books',b.id);await loadLocal();msg('catalogNotice','已移除本機繪本。')}catch(e){msg('catalogNotice','移除失敗，請稍後再試。','warn')}});actions.append(remove)}
  body.append(meta,actions);card.append(cover,body);grid.append(card);
 }
}
function gotoCatalog(){showHome(false);$('catalog').scrollIntoView({behavior:'smooth',block:'start'});$('navCatalog').classList.add('active');$('navHome').classList.remove('active')}
function showHome(scroll=true){closeReader();$('homeView').hidden=false;$('siteHeader').hidden=false;$('siteFooter').hidden=false;document.body.classList.remove('reader-mode');$('navHome').classList.add('active');$('navCatalog').classList.remove('active');if(scroll)window.scrollTo({top:0,behavior:'smooth'});}
$('navHome').addEventListener('click',()=>showHome());$('brandHome').addEventListener('click',e=>{e.preventDefault();showHome()});$('navCatalog').addEventListener('click',gotoCatalog);$('browseBooks').addEventListener('click',gotoCatalog);
$('shelfTabs').addEventListener('click',e=>{const b=e.target.closest('button[data-kind]');if(!b)return;filterKind=b.dataset.kind;document.querySelectorAll('#shelfTabs button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));renderShelf()});
for(const id of ['bookSearch','categoryFilter','sortBooks'])$(id).addEventListener(id==='bookSearch'?'input':'change',renderShelf);
function openUpload(){uploadFile=null;$('uploadForm').reset();$('fileLabel').textContent='點選或拖曳 PDF 到這裡';msg('uploadStatus','');showDialog('uploadDialog')}
for(const id of ['openUpload','heroUpload','catalogUpload'])$(id).addEventListener('click',openUpload);
function chooseFile(f){if(!f)return;if(!/\.pdf$/i.test(f.name)&&f.type!=='application/pdf'){msg('uploadStatus','請選擇 PDF 檔。','warn');uploadFile=null;return}if(f.size>150*1024*1024){msg('uploadStatus','這份 PDF 超過 150 MB。請先壓縮或拆成數冊，避免裝置記憶體不足。','warn');uploadFile=null;return}uploadFile=f;$('fileLabel').textContent=f.name+'（'+(f.size/1024/1024).toFixed(1)+' MB）';if(!$('uploadTitle').value)$('uploadTitle').value=f.name.replace(/\.pdf$/i,'');msg('uploadStatus','')}
$('pdfFile').addEventListener('change',e=>chooseFile(e.target.files[0]));
for(const event of ['dragenter','dragover'])$('dropzone').addEventListener(event,e=>{e.preventDefault();$('dropzone').classList.add('dragover')});
for(const event of ['dragleave','drop'])$('dropzone').addEventListener(event,e=>{e.preventDefault();$('dropzone').classList.remove('dragover')});
$('dropzone').addEventListener('drop',e=>chooseFile(e.dataTransfer.files[0]));
$('uploadForm').addEventListener('submit',async e=>{e.preventDefault();if(!uploadFile){msg('uploadStatus','請先選擇一份 PDF。','warn');return}const title=$('uploadTitle').value.trim()||uploadFile.name.replace(/\.pdf$/i,'');const save=$('saveLocal').checked;
 const record={id:(crypto.randomUUID?.()||'book-'+Date.now()+'-'+Math.random().toString(36).slice(2)),title,category:$('uploadCategory').value,theme:$('uploadTheme').value==='auto'?themeFor(title):$('uploadTheme').value,kind:save?'local':'temp',blob:uploadFile,fileName:uploadFile.name,added:Date.now(),saveRequested:save};
 closeDialog('uploadDialog');await openBook(record);
});
for(const id of ['navGuide','guideBanner','footerAbout'])$(id).addEventListener('click',()=>showDialog('guideDialog'));

// A static GitHub Pages site cannot write to the repository automatically.
// This editor produces a replacement manifest, never sends a file or changes GitHub.
function catalogToJSON(){return JSON.stringify(catalogDraft.map(({id,title,path,category,theme,description,cover})=>({id,title,path,category,theme,description,...(cover?{cover}:{})})),null,2)+'\n'}
$('manageCatalog').addEventListener('click',()=>{catalogDraft=shared.map(b=>({...b}));$('catalogOutput').value=catalogToJSON();$('catalogForm').reset();msg('catalogEditStatus','已載入目前 '+catalogDraft.length+' 本共用館藏。');showDialog('catalogDialog')});
$('catalogForm').addEventListener('submit',e=>{e.preventDefault();const title=$('catalogTit').value.trim();const raw=$('catalogPath').value.trim();const path=safeCatalogPath(raw.startsWith('books/')?raw:'books/'+raw);
 if(!title||!path){msg('catalogEditStatus','請填寫書名及 books/ 底下有效的 PDF 相對路徑。','warn');return}if(catalogDraft.some(b=>b.path===path)){msg('catalogEditStatus','清單已經有相同 PDF 路徑。','warn');return}
 const cov=$('catalogCover').value.trim();const cover=cov?safeCoverPath(cov.startsWith('books/')?cov:'books/'+cov):'';if(cov&&!cover){msg('catalogEditStatus','封面請使用 books/ 內的 PNG、JPG 或 WebP 圖片。','warn');return}
 catalogDraft.push({id:'book-'+Date.now()+'-'+Math.random().toString(36).slice(2,7),title,path,category:$('catalogCat').value.trim()||'未分類',theme:$('catalogTheme').value,description:'',...(cover?{cover}:{})});$('catalogOutput').value=catalogToJSON();msg('catalogEditStatus','已加入編輯清單，尚未更新 GitHub。');$('catalogTit').value='';$('catalogPath').value='';$('catalogCover').value='';
});
$('copyCatalog').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('catalogOutput').value);msg('catalogEditStatus','已複製完整 JSON。')}catch{$('catalogOutput').focus();$('catalogOutput').select();msg('catalogEditStatus','請手動複製選取文字。')}});
$('downloadCatalog').addEventListener('click',()=>{const u=URL.createObjectURL(new Blob([$('catalogOutput').value],{type:'application/json'}));const a=el('a');a.href=u;a.download='catalog.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);msg('catalogEditStatus','已產生 catalog.json；請確認內容後自行更新 GitHub。')});

// PDF viewer: per-book and per-page epochs prevent stale rendering/recognition from
// advancing a different book or speaking an old page.
function resetReaderUI(){ $('readingText').replaceChildren(el('span','','正在準備本頁文字…'));$('readingText').classList.add('empty');$('pageEditor').value='';msg('ocrStatus','');msg('editStatus','');$('textOrigin').textContent='準備文字';$('textNote').textContent='原始 PDF 頁面保留；朗讀文字可由老師修正。'}
function showReader(record){
 $('homeView').hidden=true;$('siteHeader').hidden=true;$('siteFooter').hidden=true;document.body.classList.add('reader-mode');$('readerView').hidden=false;
 $('readerView').dataset.theme=themes[record.theme]?record.theme:'forest';$('readerTheme').textContent=(themes[record.theme]||themes.forest)+'主題';
 $('readerTitle').textContent=record.title;$('bookMeta').textContent='正準備 PDF…';$('pictureOnly').setAttribute('aria-pressed','false');$('readerView').classList.remove('picture-only');
 $('readerWorkspace').classList.remove('picture-only');$('teacherEdits').open=false;$('pdfCanvas').width=1;$('pdfCanvas').height=1;
 window.scrollTo(0,0);resetReaderUI();updateControls();
}
async function openBook(record){
 const myLoad=++loadEpoch;stopReading(false);visualEpoch++;if(renderTask){try{renderTask.cancel()}catch{}renderTask=null}
 if(loadingTask){try{await loadingTask.destroy()}catch{}loadingTask=null}
 if(myLoad!==loadEpoch)return;
 pdf=null;book=record;gate.newBook(0);pageTexts=new Map();ocrJobs=new Map();showReader(record);status('正在開啟 PDF…');$('pageBusy').hidden=false;$('pageBusyText').textContent='正在載入 PDF';setNavigationDisabled(true);
 try{
  let source;if(record.blob){source={data:new Uint8Array(await record.blob.arrayBuffer())};}else if(record.kind==='demo'){source={url:asset(record.url)}}else{const path=safeCatalogPath(record.path);if(!path)throw Error('館藏路徑無效');source={url:asset('./'+path)}}
  if(myLoad!==loadEpoch)return;
  const task=pdfjs.getDocument({...PDF_OPTIONS,...source});loadingTask=task;
  task.onPassword=(callback,reason)=>{if(myLoad!==loadEpoch){try{task.destroy()}catch{}return}const password=prompt(reason===2?'密碼不正確，請重新輸入 PDF 密碼。':'這份 PDF 有密碼，請輸入密碼（僅在本機使用）。');if(password===null){task.destroy();return}callback(password)};
  task.onProgress=p=>{if(myLoad===loadEpoch&&p.total)status('PDF 載入 '+Math.round(p.loaded/p.total*100)+'%')};
  const result=await task.promise;if(myLoad!==loadEpoch){await task.destroy();return;}
  pdf=result;gate.newBook(pdf.numPages);$('bookMeta').textContent=pdf.numPages+' 頁｜原始 PDF 版面';setNavigationDisabled(false);
  await preparePage();if(myLoad!==loadEpoch)return;
  if(record.saveRequested){
   try{const cover=await makeCover(pdf);const saved={id:record.id,title:record.title,category:record.category,theme:record.theme,blob:record.blob,cover,pages:pdf.numPages,added:record.added,description:'本機繪本',kind:'local'};
    if(myLoad===loadEpoch){await idb('put','books',saved);book={...saved};await loadLocal();status('已加入本機書架，可開始閱讀。')}
   }catch(e){record.kind='temp';book=record;status('繪本已開啟，但裝置儲存失敗；仍可正常閱讀。','warn')}
  }
 }catch(e){if(myLoad!==loadEpoch)return;pdf=null;$('pageBusy').hidden=true;setNavigationDisabled(true);status('PDF 無法開啟：請確認檔案未損壞，或密碼正確。','warn');$('readingText').classList.add('empty');$('readingText').textContent='無法載入 PDF。可返回書目後重新選擇檔案。';$('bookMeta').textContent='開啟失敗';}
}
function closeReader(){
 if($('readerView').hidden)return;loadEpoch++;stopReading(false);visualEpoch++;if(renderTask){try{renderTask.cancel()}catch{}renderTask=null}if(loadingTask){const task=loadingTask;loadingTask=null;task.destroy().catch(()=>{})}pdf=null;book=null;gate.newBook(0);$('readerView').hidden=true;
 if(document.fullscreenElement=== $('readerView'))document.exitFullscreen?.().catch(()=>{});$('readerView').classList.remove('presentation');$('readerFullscreen').textContent='⛶ 全螢幕';document.body.style.overflow='';
}
$('backToShelf').addEventListener('click',()=>{showHome(false);gotoCatalog()});
function setNavigationDisabled(disabled){for(const id of ['pageInput','prevBtn','nextBtn','prevOverlay','nextOverlay','readPageBtn','autoPlayBtn','ocrBtn','reloadText','saveEdit'])$(id).disabled=disabled;updateControls()}
function updateControls(){
 const total=gate.total||0,pg=gate.page||1,available=!!pdf&&total>0;
 $('pageInput').value=pg;$('pageInput').max=total||1;$('pageTotal').textContent='/ '+(total||'—')+' 頁';$('stagePage').textContent='第 '+pg+' 頁';
 $('progressFill').style.width=total?(pg/total*100)+'%':'0%';
 for(const id of ['prevBtn','prevOverlay'])$(id).disabled=!available||pg<=1;
 for(const id of ['nextBtn','nextOverlay'])$(id).disabled=!available||pg>=total;
 for(const id of ['readPageBtn','autoPlayBtn','pageInput','ocrBtn','reloadText','saveEdit'])$(id).disabled=!available;
 $('pauseBtn').disabled=!ttsBusy;$('stopBtn').disabled=!ttsBusy;$('pauseBtn').textContent=ttsPaused?'繼續':'暫停';
 $('autoPlayBtn').setAttribute('aria-pressed',String(ttsBusy&&autoMode));$('autoPlayBtn').textContent=ttsBusy&&autoMode?'■ 停止自動朗讀':'⏵ 自動朗讀';
}
async function renderVisual(page,stamp){
 const v=++visualEpoch;if(renderTask){try{renderTask.cancel()}catch{}renderTask=null}
 const frame=$('pageFrame');let width=Math.max(180,frame.clientWidth),height=Math.max(180,frame.clientHeight);const base=page.getViewport({scale:1});
 const display=Math.min(width/base.width,height/base.height);const dpi=Math.min(window.devicePixelRatio||1,2);const scale=Math.min(display*dpi,2600/Math.max(base.width,base.height));const vp=page.getViewport({scale:Math.max(.2,scale)});
 const scratch=document.createElement('canvas');scratch.width=Math.ceil(vp.width);scratch.height=Math.ceil(vp.height);const ctx=scratch.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,scratch.width,scratch.height);
 const task=page.render({canvasContext:ctx,viewport:vp});renderTask=task;
 try{await task.promise;if(v!==visualEpoch||!gate.isPage(stamp))return;const target=$('pdfCanvas');target.width=scratch.width;target.height=scratch.height;target.style.width=Math.round(base.width*display)+'px';target.style.height=Math.round(base.height*display)+'px';target.getContext('2d',{alpha:false}).drawImage(scratch,0,0);$('pageBusy').hidden=true;}
 catch(e){if(v===visualEpoch&&gate.isPage(stamp)&&e?.name!=='RenderingCancelledException'){status('這一頁顯示失敗，請嘗試翻頁後再返回。','warn');$('pageBusy').hidden=true}}
 finally{if(renderTask===task)renderTask=null;scratch.width=1;scratch.height=1}
}
async function makeCover(doc){const p=await doc.getPage(1);const base=p.getViewport({scale:1});const vp=p.getViewport({scale:Math.min(400/base.width,300/base.height,1)});const c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);await p.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;return c.toDataURL('image/jpeg',.8)}
function editKey(pageNum){return (book?.kind==='temp'?'temp':book?.kind||'book')+':'+book?.id+':'+pageNum}
async function preparePage(){
 if(!pdf)return;const doc=pdf,stamp=gate.pageStamp(),num=gate.page;updateControls();resetReaderUI();$('pageBusy').hidden=false;$('pageBusyText').textContent='準備第 '+num+' 頁';if(!ttsBusy)status('正在準備第 '+num+' 頁…');
 const job=(async()=>{try{
  const page=await doc.getPage(num);if(!gate.isPage(stamp)||pdf!==doc)return;
  const visual=renderVisual(page,stamp);
  let record=pageTexts.get(num);
  if(!record){
   let edit=null;if(book?.kind!=='temp'){try{edit=await idb('get','edits',editKey(num))}catch{}}
   if(!gate.isPage(stamp)||pdf!==doc)return;
   if(edit&&typeof edit.text==='string'){record={text:edit.text,origin:'老師修正',manual:true}}
   else{let content;try{content=await page.getTextContent()}catch{}const text=extractTextItems(content?.items||[],num,page.view);record={text,origin:stripForSpeech(text)?'PDF 文字層':'掃描頁／待 OCR',manual:false}}
   pageTexts.set(num,record);
  }
  if(!gate.isPage(stamp)||pdf!==doc)return;
  displayRecord(record);await visual;
  if(gate.isPage(stamp)&&!ttsBusy)status(stripForSpeech(record.text)?'第 '+num+' 頁已就緒，可以朗讀。':'第 '+num+' 頁沒有可擷取文字。朗讀時將自動 OCR，或可手動輸入。');
 }catch(e){if(gate.isPage(stamp)){status('此頁文字讀取失敗，仍可嘗試 OCR 或手動輸入。','warn');$('pageBusy').hidden=true;pageTexts.set(num,{text:'',origin:'待 OCR',manual:false});displayRecord(pageTexts.get(num));}}})();
 pendingPage=job;return job;
}
function goPage(value){if(!pdf)return;const n=Math.min(gate.total,Math.max(1,Math.floor(Number(value))||1));if(n===gate.page){updateControls();return}stopReading(false);gate.setPage(n);preparePage()}
for(const id of ['prevBtn','prevOverlay'])$(id).addEventListener('click',()=>goPage(gate.page-1));
for(const id of ['nextBtn','nextOverlay'])$(id).addEventListener('click',()=>goPage(gate.page+1));
$('pageInput').addEventListener('change',e=>goPage(e.target.value));$('pageInput').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();goPage(e.target.value);e.target.blur()}});
document.addEventListener('keydown',e=>{if($('readerView').hidden||e.altKey||e.ctrlKey||e.metaKey||e.target.closest('input,textarea,select,button,dialog,[contenteditable]'))return;if(e.key==='ArrowLeft'){e.preventDefault();goPage(gate.page-1)}else if(e.key==='ArrowRight'){e.preventDefault();goPage(gate.page+1)}else if(e.code==='Space'){e.preventDefault();ttsBusy?stopReading():startReading(false)}else if(e.key==='Escape'&&$('readerView').classList.contains('presentation'))exitPresentation()});
let touchStart=null;$('pageStage').addEventListener('touchstart',e=>{const t=e.changedTouches[0];touchStart={x:t.clientX,y:t.clientY}},{passive:true});$('pageStage').addEventListener('touchend',e=>{if(!touchStart)return;const t=e.changedTouches[0],dx=t.clientX-touchStart.x,dy=t.clientY-touchStart.y;touchStart=null;if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5)goPage(gate.page+(dx<0?1:-1))},{passive:true});
function resizeReader(){clearTimeout(resizeTimer);resizeTimer=setTimeout(async()=>{if(!pdf||$('readerView').hidden)return;const doc=pdf,stamp=gate.pageStamp();try{const page=await doc.getPage(gate.page);if(gate.isPage(stamp))await renderVisual(page,stamp)}catch{}},160)}
window.addEventListener('resize',resizeReader);if('ResizeObserver'in window)new ResizeObserver(resizeReader).observe($('pageFrame'));
$('pictureOnly').addEventListener('click',()=>{const next=!$('readerView').classList.contains('picture-only');$('readerView').classList.toggle('picture-only',next);$('pictureOnly').setAttribute('aria-pressed',String(next));$('pictureOnly').textContent=next?'還原文字區':'圖片模式';resizeReader()});
async function exitPresentation(){if(document.fullscreenElement){try{await document.exitFullscreen()}catch{}}$('readerView').classList.remove('presentation');document.body.style.overflow='';$('readerFullscreen').textContent='⛶ 全螢幕';resizeReader()}
$('readerFullscreen').addEventListener('click',async()=>{if(document.fullscreenElement||$('readerView').classList.contains('presentation')){await exitPresentation();return}const v=$('readerView');try{if(v.requestFullscreen){await v.requestFullscreen();if(document.fullscreenElement!==v)throw Error('fullscreen unavailable');$('readerFullscreen').textContent='⛶ 退出全螢幕';}else throw Error('no fullscreen');}catch{v.classList.add('presentation');document.body.style.overflow='hidden';$('readerFullscreen').textContent='⛶ 退出投影';}resizeReader()});
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&!$('readerView').classList.contains('presentation'))$('readerFullscreen').textContent='⛶ 全螢幕';resizeReader()});

// Text with optional Bopomofo. Manual notation 漢[ㄏㄢˋ] overrides one character.
function renderReading(value){
 const target=$('readingText');target.replaceChildren();const raw=String(value||''),plain=stripForSpeech(raw);
 if(!plain){target.classList.add('empty');target.textContent='這頁沒有可朗讀的文字。可按朗讀自動辨識掃描頁，或展開教師校正手動輸入。';return}
 target.classList.remove('empty');if(!$('zhuyinToggle').checked){target.textContent=plain;return}
 const {text,overrides}=prepareAnnotationText(raw);let index=0;
 let list;try{list=pinyin(text,{toneType:'num',type:'all',nonZh:'consecutive'})}catch{target.textContent=plain;return}
 const frag=document.createDocumentFragment();
 for(const item of list){const origin=item.origin||'';const count=Array.from(origin).length;const manual=overrides.get(index);index+=count;const z=manual||(item.isZh?pinyinToZhuyin(item.pinyin):'');if(!z||(!item.isZh&&!manual)){frag.append(document.createTextNode(origin));continue}
  const node=el('span','zh-unit'),han=el('span','han',origin),annot=el('span','annot');node.setAttribute('aria-label',origin+' '+z);const letters=Array.from(z);
  for(const ch of letters){if(ch==='˙')annot.append(el('span','neutral','˙'));else if(/[ˉˊˇˋ]/u.test(ch))annot.append(el('span','tone',ch));else annot.append(el('span','',ch))}node.append(han,annot);frag.append(node);
 }target.append(frag)
}
function displayRecord(record){if(!record)return;$('pageEditor').value=record.text||'';renderReading(record.text);$('textOrigin').textContent=record.origin||'本頁文字';$('textNote').textContent=record.origin?.includes('OCR')?'掃描文字由 OCR 自動辨識；請老師先核對再朗讀。':record.manual?'這是老師修正後的文字。PDF 原圖不受影響。':'注音為自動產生，請核對臺灣讀法與破音字。PDF 原圖保留。'}
$('zhuyinToggle').addEventListener('change',()=>renderReading($('pageEditor').value));
$('pageEditor').addEventListener('input',()=>{const stamp=gate.pageStamp(),n=gate.page;const text=$('pageEditor').value;pageTexts.set(n,{text,origin:'老師修正（未儲存）',manual:true});$('textOrigin').textContent='老師修正（未儲存）';clearTimeout(editTimer);editTimer=setTimeout(()=>{if(gate.isPage(stamp))renderReading(text)},100);msg('editStatus','尚未儲存')});
$('saveEdit').addEventListener('click',async()=>{if(!book||!pdf)return;const n=gate.page,text=$('pageEditor').value;pageTexts.set(n,{text,origin:'老師修正',manual:true});displayRecord(pageTexts.get(n));if(book.kind==='temp'){msg('editStatus','本次閱讀已更新；暫時繪本不跨工作階段保存。');return}try{await idb('put','edits',{id:editKey(n),text,savedAt:Date.now()});msg('editStatus','已儲存在這台裝置。')}catch(e){msg('editStatus','已更新本次閱讀；本機儲存失敗。','warn')}});
$('reloadText').addEventListener('click',async()=>{if(!pdf)return;if(pageTexts.get(gate.page)?.manual&&!confirm('恢復 PDF 擷取文字，取代本頁修正？原 PDF 不會變更。'))return;stopReading(false);const n=gate.page,stamp=gate.pageStamp();pageTexts.delete(n);try{await idb('delete','edits',editKey(n))}catch{}if(gate.isPage(stamp))await preparePage()});

// OCR uses this website's locally bundled Tesseract worker, WASM and traineddata.
function ocrModeConfig(mode){if(mode==='vertical')return {langs:['chi_tra_vert'],psm:'5'};if(mode==='english')return {langs:['eng'],psm:'3'};return {langs:['chi_tra','eng'],psm:'3'}}
function ocrMessage(event){const m=event.status||'',progress=Math.round((event.progress||0)*100);const labels={'loading tesseract core':'載入文字辨識引擎','initializing tesseract':'初始化辨識引擎','loading language traineddata':'載入語言模型','initializing api':'準備辨識','recognizing text':'辨識本頁文字'};return (labels[m]||'準備 OCR')+' '+progress+'%'}
let ocrLibPromise=null;
function loadOcrLibrary(){if(window.Tesseract?.createWorker)return Promise.resolve();if(ocrLibPromise)return ocrLibPromise;ocrLibPromise=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=asset('./vendor/ocr/tesseract.min.js');script.onload=()=>window.Tesseract?.createWorker?resolve():reject(Error('OCR API unavailable'));script.onerror=()=>reject(Error('OCR library unavailable'));document.head.append(script)});ocrLibPromise.catch(()=>{ocrLibPromise=null});return ocrLibPromise}
async function getOcrWorker(mode){
 await loadOcrLibrary();if(!window.Tesseract?.createWorker)throw Error('OCR 元件載入失敗');
 if(ocrWorker&&ocrWorkerMode===mode)return ocrWorker;
 if(ocrWorker){try{await ocrWorker.terminate()}catch{}ocrWorker=null;ocrWorkerMode=''}
 const c=ocrModeConfig(mode);
 ocrWorker=await window.Tesseract.createWorker(c.langs,1,{workerPath:asset('./vendor/ocr/worker.min.js'),corePath:asset('./vendor/ocr/core/'),langPath:asset('./vendor/ocr/lang/'),workerBlobURL:false,legacyCore:false,legacyLang:false,logger:m=>{if(ocrStamp&&gate.isPage(ocrStamp))msg('ocrStatus',ocrMessage(m))},errorHandler:()=>{}});
 ocrWorkerMode=mode;return ocrWorker;
}
async function recognizePage(force=false){
 if(!pdf)return '';const doc=pdf,bookId=gate.book,n=gate.page,stamp=gate.pageStamp(),mode=$('ocrLang').value,key=bookId+':'+n+':'+mode;
 const existing=pageTexts.get(n);
 if(!force&&stripForSpeech(existing?.text))return existing.text;
 if(ocrJobs.has(key))return ocrJobs.get(key);
 if(gate.isPage(stamp)){msg('ocrStatus','正在準備掃描文字辨識…');$('ocrBtn').disabled=true;status('第 '+n+' 頁：文字辨識中…')}
 const execute=async()=>{
  if(pdf!==doc||gate.book!==bookId)return '';
  let scratch;try{
   ocrStamp=stamp;const p=await doc.getPage(n),base=p.getViewport({scale:1});
   const scale=Math.min(3.2,2200/Math.max(base.width,base.height));const view=p.getViewport({scale});
   scratch=document.createElement('canvas');scratch.width=Math.ceil(view.width);scratch.height=Math.ceil(view.height);let ctx=scratch.getContext('2d',{alpha:false,willReadFrequently:true});ctx.fillStyle='#fff';ctx.fillRect(0,0,scratch.width,scratch.height);await p.render({canvasContext:ctx,viewport:view}).promise;
   if(pdf!==doc||gate.book!==bookId)return '';
   const worker=await getOcrWorker(mode);await worker.setParameters({tessedit_pageseg_mode:ocrModeConfig(mode).psm,preserve_interword_spaces:'1'});
   const result=await worker.recognize(scratch);const text=String(result?.data?.text||'').trim();if(pdf!==doc||gate.book!==bookId)return '';
   // If teacher edited while OCR was running, preserve their newer correction.
   const latest=pageTexts.get(n);if(latest?.manual&&latest!==existing)return latest.text;
   const resultRecord={text,origin:'OCR 文字辨識',manual:false};pageTexts.set(n,resultRecord);
   if(gate.isPage(stamp)){displayRecord(resultRecord);msg('ocrStatus',text?'已完成辨識，請核對文字及注音。':'此頁未辨識到文字，可手動輸入或略過。');if(!ttsBusy)status(text?'本頁 OCR 已完成；可以朗讀。':'沒有可朗讀文字；可手動輸入。','warn')}
   return text;
  }catch(e){if(gate.isPage(stamp)){msg('ocrStatus','OCR 失敗。請重新辨識、切換直／橫排，或在下方輸入文字。','warn');status('掃描辨識未完成；可手動修正後再朗讀。','warn')}return ''}
  finally{if(scratch){scratch.width=1;scratch.height=1}if(gate.isPage(stamp))$('ocrBtn').disabled=false;ocrStamp=null}
 };
 const promise=ocrQueue.then(execute,execute);ocrQueue=promise.catch(()=>{});ocrJobs.set(key,promise);try{return await promise}finally{ocrJobs.delete(key)}
}
$('ocrBtn').addEventListener('click',async()=>{if(!pdf)return;const current=pageTexts.get(gate.page);if(current?.manual&&!confirm('重新辨識將取代本頁修正，是否繼續？'))return;stopReading(false);$('teacherEdits').open=true;await recognizePage(true)});
$('ocrLang').addEventListener('change',()=>{msg('ocrStatus','新辨識設定只會在下一次 OCR 使用。')});

// Speech synthesis: run token + cancellation settlement prevents old onend events
// from starting the next page after a stop, flip, or another PDF is loaded.
const synth=window.speechSynthesis;
function fillVoices(){
 if(!synth)return;const voices=synth.getVoices();voiceList=voices;
 const old=$('speechVoice').value;const selected=voices.filter(v=>/^zh(-|_|$)|cmn/i.test(v.lang)).sort((a,b)=>scoreVoice(b)-scoreVoice(a));
 const english=voices.filter(v=>/^en(-|_|$)/i.test(v.lang)).slice(0,15);const opts=selected.concat(english);
 $('speechVoice').replaceChildren();const defaultOption=el('option','','自動選擇繁中語音');defaultOption.value='';$('speechVoice').append(defaultOption);
 for(const v of opts){const o=el('option','',v.name+'（'+v.lang+(v.localService?' · 本機':'')+'）');o.value=v.voiceURI;$('speechVoice').append(o)}
 if(opts.some(v=>v.voiceURI===old))$('speechVoice').value=old;
}
function scoreVoice(v){const lang=(v.lang||'').replace('_','-').toLowerCase();return (lang==='zh-tw'?100:lang==='zh-hk'?60:lang.startsWith('zh')?40:0)+(v.localService?10:0)}
if(synth){fillVoices();synth.addEventListener?.('voiceschanged',fillVoices);}
function chooseVoice(text){const chosen=voiceList.find(v=>v.voiceURI===$('speechVoice').value);if(chosen)return chosen;const hasHan=/\p{Script=Han}/u.test(text);const candidates=voiceList.filter(v=>hasHan?/^zh(-|_|$)|cmn/i.test(v.lang):/^en(-|_|$)/i.test(v.lang));return candidates.sort((a,b)=>scoreVoice(b)-scoreVoice(a))[0]||null}
function resolveSpeech(result){const f=speechResolve;speechResolve=null;if(f)f(result)}
function stopReading(notify=true){gate.stopReading();currentRun=null;ttsBusy=false;ttsPaused=false;autoMode=false;resolveSpeech({ok:false,cancelled:true});try{synth?.cancel()}catch{}updateControls();if(notify&&pdf)status('已停止朗讀。')}
function speakChunk(text,run){
 return new Promise(resolve=>{
  if(!gate.isReading(run)){resolve({ok:false,cancelled:true});return}
  if(!synth||typeof SpeechSynthesisUtterance==='undefined'){resolve({ok:false,message:'此瀏覽器不支援語音朗讀，請使用 Chrome 或 Edge。'});return}
  const utter=new SpeechSynthesisUtterance(text);activeUtterance=utter;const voice=chooseVoice(text);utter.lang=voice?.lang||(/\p{Script=Han}/u.test(text)?'zh-TW':'en-US');if(voice)utter.voice=voice;utter.rate=Number($('speechRate').value)||1;utter.pitch=1;utter.volume=1;
  let settled=false,watchdog=null,started=false;const finish=result=>{if(settled)return;settled=true;clearInterval(watchdog);if(speechResolve===finish)speechResolve=null;if(activeUtterance===utter)activeUtterance=null;resolve(result)};let ticks=0;watchdog=setInterval(()=>{if(!gate.isReading(run)){finish({ok:false,cancelled:true});return}if(ttsPaused)return;ticks++;if((!started&&ticks>12)||(started&&ticks>Math.max(45,Array.from(text).length*1.4))){try{synth.cancel()}catch{}finish({ok:false,message:'語音播放未回應；請檢查裝置語音或再次朗讀。'})}},1000);
  speechResolve=finish;utter.onend=()=>finish({ok:true});utter.onerror=e=>finish({ok:false,message:e.error==='not-allowed'?'瀏覽器尚未允許播放；請再次點選朗讀。':['voice-unavailable','language-unavailable','synthesis-failed','synthesis-unavailable','audio-hardware'].includes(e.error)?'此裝置語音引擎目前不可用。請確認系統有繁體中文語音，或改用 Edge／Chrome 再試。':'語音播放未完成：'+(e.error||'未知錯誤')});
  utter.onstart=()=>{started=true;ticks=0;if(gate.isReading(run))status((autoMode?'自動朗讀':'朗讀中')+'：第 '+gate.page+' 頁')};
  try{synth.speak(utter)}catch(e){finish({ok:false,message:'語音播放失敗，請確認裝置設定。'})}
 });
}
async function startReading(auto){
 if(!pdf)return;if(ttsBusy&&auto&&autoMode){stopReading();return}stopReading(false);if(!synth){status('此瀏覽器不支援朗讀，請改用 Edge 或 Chrome。','warn');return}
 const run=gate.beginReading();currentRun=run;ttsBusy=true;ttsPaused=false;autoMode=auto;updateControls();
 try{
  const outcome=await runReadingSequence({gate,run,auto,skipBlank:()=>$('skipBlank').checked,prepareNext:()=>preparePage(),
    getText:async(n,stamp)=>{await pendingPage;if(!gate.isReading(run)||!gate.isPage(stamp))return '';const record=pageTexts.get(n);const clean=stripForSpeech(record?.text);if(clean||record?.manual)return record?.text||'';return await recognizePage(false);},
    speak:(chunk,r)=>speakChunk(chunk,r)});
  if(!gate.isReading(run))return;
  if(outcome.kind==='blank')status('本頁沒有可朗讀文字。請手動輸入／辨識，或勾選略過無文字頁。','warn');
  else if(outcome.kind==='speech-error')status(outcome.message,'warn');
  else if(outcome.kind==='page-complete')status('第 '+outcome.page+' 頁朗讀完成。');
  else if(outcome.kind==='book-complete')status('這本繪本已朗讀完畢！');
 }catch(e){if(gate.isReading(run))status('朗讀未完成，請重新點選本頁朗讀。','warn')}
 finally{if(currentRun===run){gate.stopReading();currentRun=null;ttsBusy=false;ttsPaused=false;autoMode=false;resolveSpeech({ok:false,cancelled:true});updateControls()}}
}
$('readPageBtn').addEventListener('click',()=>startReading(false));$('autoPlayBtn').addEventListener('click',()=>startReading(true));$('stopBtn').addEventListener('click',()=>stopReading());$('pauseBtn').addEventListener('click',()=>{if(!ttsBusy||!synth)return;try{if(ttsPaused){synth.resume();ttsPaused=false;status('繼續朗讀第 '+gate.page+' 頁。')}else if(synth.speaking){synth.pause();ttsPaused=true;status('已暫停朗讀。')}else{status('正在準備文字，尚未開始語音。')}}catch{}updateControls()});
window.addEventListener('pagehide',()=>{try{synth?.cancel();ocrWorker?.terminate()}catch{}});
renderShelf();loadShared();loadLocal();updateControls();

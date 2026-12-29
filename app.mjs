import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
import {pinyin} from './vendor/pinyin/index.mjs';
import {originalPage} from './story-core.mjs';
import {buildPackage,parsePackage,prepareLocalRecord} from './book-package.mjs?v=4.1.0';
import {makeOfflineHTML,selectOfflineNarration,packExecutable,offlineChunks} from './offline-book.mjs?v=4.2.0';
import {setupStoryStudio} from './story-studio.mjs';
import {TeacherAPI} from './byok-client.mjs';
import {setManualZhuyin,validZhuyin} from './zhuyin-edit.mjs';
import {setupAudioStudio} from './audio-studio.mjs';
import {trackDecision} from './audio-track.mjs';
import {BYOK_CONFIG} from './byok-config.mjs';
import {Converter as ConvertForPhonetics} from './vendor/vision/opencc-t2cn.mjs';
const simplifyPhonetics=ConvertForPhonetics({from:'tw',to:'cn'});
import {stripForSpeech,chunkSpeech,pinyinToZhuyin,prepareAnnotationText,extractTextItems,safeCatalogPath,safeCoverPath,validateCatalog,ReaderGate,runReadingSequence,assessOcr,validateTranscript,validateStoryRange,contextZhuyin} from './core.mjs';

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
let audioStudio=null;const tempAudio=new Map();const pdfHashes=new WeakMap();
let pageTexts=new Map(),pendingPage=Promise.resolve(),visualEpoch=0,renderTask=null,resizeTimer=null,editTimer=null;
let speechResolve=null,activeUtterance=null,ttsBusy=false,ttsPaused=false,autoMode=false,currentRun=null,voiceList=[];
let ocrWorker=null,ocrWorkerMode='',ocrQueue=Promise.resolve(),ocrJobs=new Map(),ocrStamp=null;
let catalogDraft=[],storyRange={start:1,end:1};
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
async function savePackageRecord(data){
 const db=await getDB();
 return new Promise((resolve,reject)=>{const tx=db.transaction(['books','edits'],'readwrite');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||Error('套件儲存失敗。'));tx.onabort=()=>reject(tx.error||Error('套件儲存已中斷。'));
 try{tx.objectStore('books').add(data.book);const edits=tx.objectStore('edits');for(const record of data.edits)edits.add(record);}catch(e){try{tx.abort()}catch{}reject(e);}
 });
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
let packageInput=null,packageEpoch=0,packageBusy=false;
function refreshPackageSave(){ $('packageSave').disabled=packageBusy||!packageInput||!$('packageRights').checked; }
$('importPackage').addEventListener('click',()=>{if(packageBusy)return;packageEpoch++;packageInput=null;$('packageFile').value='';$('packageRights').checked=false;$('packageTrust').checked=false;msg('packagePreview','選取本站匯出的繪本套件。');msg('packageStatus','');refreshPackageSave();showDialog('packageDialog')});
$('packageRights').addEventListener('change',refreshPackageSave);
$('packageDialog').addEventListener('close',()=>{packageEpoch++;packageInput=null;refreshPackageSave()});
$('packageFile').addEventListener('change',async e=>{
 const epoch=++packageEpoch,file=e.target.files?.[0];packageInput=null;$('packageRights').checked=false;$('packageTrust').checked=false;refreshPackageSave();msg('packageStatus','');
 if(!file){msg('packagePreview','請選取繪本套件。');return;}
 msg('packagePreview','正在核對 PDF 與朗讀稿…');
 try{const parsed=await parsePackage(file);if(epoch!==packageEpoch||!$('packageDialog').open)return;packageInput=parsed;const n=parsed.transcript.pages.length,approved=parsed.transcript.pages.filter(p=>p.reviewed).length;
 msg('packagePreview',parsed.title+'｜'+parsed.category+'｜'+n+' 頁｜原核對標記 '+approved+' / '+n+' 頁。PDF 與朗讀稿雜湊值吻合。');refreshPackageSave();
 }catch(e){if(epoch===packageEpoch){msg('packagePreview',e.message||'無法讀取繪本套件。','warn');refreshPackageSave()}}
});
$('packageSave').addEventListener('click',async()=>{
 const parsed=packageInput,epoch=packageEpoch,trust=$('packageTrust').checked;if(!parsed||packageBusy||!$('packageRights').checked)return;
 packageBusy=true;$('packageFile').disabled=true;$('packageRights').disabled=true;$('packageTrust').disabled=true;refreshPackageSave();msg('packageStatus','正在檢查實際 PDF 頁數及封面…');
 let task;try{
  task=pdfjs.getDocument({...PDF_OPTIONS,data:new Uint8Array(await parsed.pdf.arrayBuffer())});
  task.onPassword=()=>{task.destroy().catch(()=>{})};
  const doc=await task.promise;if(epoch!==packageEpoch||!$('packageDialog').open)return;
  if(doc.numPages!==parsed.transcript.pages.length)throw Error('朗讀稿頁數與實際 PDF 頁數不相符。');
  const cover=await makeCover(doc);if(epoch!==packageEpoch||!$('packageDialog').open)return;
  const data=prepareLocalRecord(parsed,{actualPages:doc.numPages,id:crypto.randomUUID(),cover,trustReviewed:trust});
  await savePackageRecord(data);
  await loadLocal();filterKind='local';document.querySelectorAll('#shelfTabs button').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.kind==='local')));
  $('bookSearch').value='';$('categoryFilter').value='';renderShelf();closeDialog('packageDialog');gotoCatalog();msg('catalogNotice','已加入本機書架：'+data.book.title+'。'+(trust?'已採用原有核對標記；未核對頁仍需確認。':'朗讀稿已保存為待核對草稿。'));
 }catch(e){if(epoch===packageEpoch)msg('packageStatus',e.message||'套件匯入失敗，原有書架不受影響。','warn');}
 finally{if(task)try{await task.destroy()}catch{}packageBusy=false;$('packageFile').disabled=false;$('packageRights').disabled=false;$('packageTrust').disabled=false;refreshPackageSave();}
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
function resetReaderUI(){msg('audioTrackBadge',''); $('readingText').replaceChildren(el('span','','正在準備本頁文字…'));$('readingText').classList.add('empty');$('pageEditor').value='';msg('ocrStatus','');msg('editStatus','');$('textOrigin').textContent='準備文字';$('textNote').textContent='原始 PDF 頁面保留；朗讀文字可由老師修正。'}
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
 pdf=null;book=record;storyRange={start:1,end:1};gate.newBook(0);tempAudio.clear();pageTexts=new Map();ocrJobs=new Map();showReader(record);setBookURL(record);status('正在開啟 PDF…');$('pageBusy').hidden=false;$('pageBusyText').textContent='正在載入 PDF';setNavigationDisabled(true);
 try{
  let source;if(record.blob){source={data:new Uint8Array(await record.blob.arrayBuffer())};}else if(record.kind==='demo'){source={url:asset(record.url)}}else{const path=safeCatalogPath(record.path);if(!path)throw Error('館藏路徑無效');source={url:asset('./'+path)}}
  if(myLoad!==loadEpoch)return;
  const task=pdfjs.getDocument({...PDF_OPTIONS,...source});loadingTask=task;
  task.onPassword=(callback,reason)=>{if(myLoad!==loadEpoch){try{task.destroy()}catch{}return}const password=prompt(reason===2?'密碼不正確，請重新輸入 PDF 密碼。':'這份 PDF 有密碼，請輸入密碼（僅在本機使用）。');if(password===null){task.destroy();return}callback(password)};
  task.onProgress=p=>{if(myLoad===loadEpoch&&p.total)status('PDF 載入 '+Math.round(p.loaded/p.total*100)+'%')};
  const result=await task.promise;if(myLoad!==loadEpoch){await task.destroy();return;}
  pdf=result;gate.newBook(pdf.numPages);storyRange=record.manuscript?validateStoryRange(record.manuscript,pdf.numPages):{start:1,end:pdf.numPages};if(record.kind!=='temp'){try{const meta=await idb('get','edits',editKey('story-range'));if(myLoad!==loadEpoch)return;if(meta)storyRange=validateStoryRange(meta,pdf.numPages)}catch{}}$('bookMeta').textContent=pdf.numPages+' 頁｜原始 PDF 版面';setNavigationDisabled(false);
  await preparePage();if(myLoad!==loadEpoch)return;
  if(record.saveRequested){
   try{const cover=await makeCover(pdf);const saved={id:record.id,title:record.title,category:record.category,theme:record.theme,blob:record.blob,cover,pages:pdf.numPages,added:record.added,description:'本機繪本',kind:'local'};
    if(myLoad===loadEpoch){await idb('put','books',saved);book={...saved};await loadLocal();status('已加入本機書架，可開始閱讀。')}
   }catch(e){record.kind='temp';book=record;status('繪本已開啟，但裝置儲存失敗；仍可正常閱讀。','warn')}
  }
 }catch(e){if(myLoad!==loadEpoch)return;pdf=null;$('pageBusy').hidden=true;setNavigationDisabled(true);status('PDF 無法開啟：請確認檔案未損壞，或密碼正確。','warn');$('readingText').classList.add('empty');$('readingText').textContent='無法載入 PDF。可返回書目後重新選擇檔案。';$('bookMeta').textContent='開啟失敗';}
}
function closeReader(){
 if($('readerView').hidden)return;loadEpoch++;stopReading(false);visualEpoch++;if(renderTask){try{renderTask.cancel()}catch{}renderTask=null}if(loadingTask){const task=loadingTask;loadingTask=null;task.destroy().catch(()=>{})}pdf=null;book=null;gate.newBook(0);$('readerView').hidden=true;setBookURL(null);
 if(document.fullscreenElement=== $('readerView'))document.exitFullscreen?.().catch(()=>{});$('readerView').classList.remove('presentation');$('readerFullscreen').textContent='⛶ 全螢幕';document.body.style.overflow='';
}
$('backToShelf').addEventListener('click',()=>{showHome(false);gotoCatalog()});
// ---- 直接開書連結：?book=書目編號；從「班級閱讀成果牆」過來時另帶 &wall=成果牆網址 ----
function setBookURL(record){try{const u=new URL(location.href);if(record&&(record.kind==='shared'||record.kind==='demo'))u.searchParams.set('book',record.id);else u.searchParams.delete('book');history.replaceState(null,'',u)}catch{}}
const wallURL=(()=>{try{const u=new URL(new URLSearchParams(location.search).get('wall')||'');return u.protocol==='https:'&&u.hostname.endsWith('.pages.dev')?u.href:''}catch{return ''}})();
if(wallURL){const b=$('backToWall');b.hidden=false;b.addEventListener('click',()=>{stopReading(false);window.close();setTimeout(()=>{location.href=wallURL},400)})}
async function openFromLink(){
 const id=new URLSearchParams(location.search).get('book');if(!id)return;
 const record=[...shared,...demos].find(b=>b.id===id);
 if(record)await openBook(record);else msg('catalogNotice','找不到連結指定的繪本，可能已經下架或改名，請從下方書架選書。','warn');
}
function setNavigationDisabled(disabled){for(const id of ['pageInput','prevBtn','nextBtn','prevOverlay','nextOverlay','readPageBtn','autoPlayBtn','ocrBtn','reloadText','saveEdit'])$(id).disabled=disabled;updateControls()}
function updateControls(){
 const total=gate.total||0,pg=gate.page||1,available=!!pdf&&total>0;
 $('pageInput').value=pg;$('pageInput').max=total||1;$('pageTotal').textContent='/ '+(total||'—')+' 頁';$('stagePage').textContent='第 '+pg+' 頁';
 $('progressFill').style.width=total?(pg/total*100)+'%':'0%';
 for(const id of ['prevBtn','prevOverlay'])$(id).disabled=!available||pg<=1;
 for(const id of ['nextBtn','nextOverlay'])$(id).disabled=!available||pg>=total;
 for(const id of ['readPageBtn','autoPlayBtn','pageInput','ocrBtn','reloadText','saveEdit'])$(id).disabled=!available;
 $('storyStartBtn').hidden=!available||storyRange.start===1;$('storyStartBtn').textContent='從故事開始（第 '+storyRange.start+' 頁）';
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
   if(edit&&typeof edit.text==='string'){record=edit.approved===false?{text:edit.text,origin:'OCR 待核對',manual:false,review:true,message:'此頁為整本辨識草稿，請核對並儲存本頁後朗讀。'}:{text:edit.text,origin:'老師修正',manual:true}}
   else if(originalPage(book,num)){record=originalPage(book,num);}
   else{let content;try{content=await page.getTextContent()}catch{}const text=extractTextItems(content?.items||[],num,page.view);record=!stripForSpeech(text)&&num===1&&book?.kind!=='demo'?{text:book.title,origin:'封面書名（可修正）',manual:false}:{text,origin:stripForSpeech(text)?'PDF 文字層':'掃描頁／待文字稿',manual:false}}
   pageTexts.set(num,record);
  }
  if(!gate.isPage(stamp)||pdf!==doc)return;
  displayRecord(record);await visual;
  if(gate.isPage(stamp)&&!ttsBusy)status(record.review?'OCR 草稿待老師核對；尚未允許朗讀。':stripForSpeech(record.text)?'第 '+num+' 頁已就緒，可以朗讀。':'第 '+num+' 頁為掃描圖像，尚無文字稿；請匯入 AI 朗讀稿或辨識。');
 }catch(e){if(gate.isPage(stamp)){status('此頁文字讀取失敗，仍可嘗試 OCR 或手動輸入。','warn');$('pageBusy').hidden=true;pageTexts.set(num,{text:'',origin:'待 OCR',manual:false});displayRecord(pageTexts.get(num));}}})();
 pendingPage=job;return job;
}
$('storyStartBtn').addEventListener('click',()=>goPage(storyRange.start));
$('setStoryStart').addEventListener('click',async()=>{if(!pdf||batchBusy)return;storyRange={start:gate.page,end:Math.max(gate.page,storyRange.end)};updateControls();if(book.kind!=='temp')try{await idb('put','edits',{id:editKey('story-range'),storyStart:storyRange.start,storyEnd:storyRange.end})}catch{}msg('ocrStatus','已設定第 '+storyRange.start+' 頁為故事開始。')});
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
 if(!plain){target.classList.add('empty');target.textContent='本頁尚未建立文字稿。可匯入 AI 朗讀稿或展開教師辨識／校正。';return}
 target.classList.remove('empty');if(!$('zhuyinToggle').checked){target.textContent=plain;return}
 const {text,overrides}=prepareAnnotationText(raw);let index=0;const sourceChars=Array.from(text);let phoneticText=text;try{const v=simplifyPhonetics(text);if(Array.from(v).length===sourceChars.length)phoneticText=v}catch{}
 let list;try{list=pinyin(phoneticText,{toneType:'num',type:'all',nonZh:'consecutive'})}catch{target.textContent=plain;return}
 const frag=document.createDocumentFragment();
 for(const item of list){const count=Array.from(item.origin||'').length;const origin=sourceChars.slice(index,index+count).join('');const manual=overrides.get(index)||contextZhuyin(sourceChars,index);index+=count;const z=manual||(item.isZh?pinyinToZhuyin(item.pinyin):'');if(!z||(!item.isZh&&!manual)){frag.append(document.createTextNode(origin));continue}
  const node=el('span','zh-unit'),han=el('span','han',origin),annot=el('span','annot');node.setAttribute('aria-label',origin+' '+z);const letters=Array.from(z);
  for(const ch of letters){if(ch==='˙')annot.append(el('span','neutral','˙'));else if(/[ˉˊˇˋ]/u.test(ch))annot.append(el('span','tone',ch));else annot.append(el('span','',ch))}node.append(han,annot);frag.append(node);
 }target.append(frag)
}
function renderRecord(record){if(record?.review){const t=$('readingText');t.replaceChildren(el('span','','本頁為 OCR 草稿，待教師核對後才能朗讀。'));t.classList.add('empty')}else renderReading(record?.text||'')}
function displayRecord(record){if(!record)return;refreshAudioBadge();$('pageEditor').value=record.text||'';renderRecord(record);$('textOrigin').textContent=record.origin||'本頁文字';$('textNote').textContent=record.review?(record.message||'OCR 草稿需核對後才可朗讀。'):record.origin?.includes('OCR')?'掃描文字由 OCR 自動辨識；請老師先核對再朗讀。':record.manual?'這是老師修正後的文字。PDF 原圖不受影響。':'注音為自動產生，請核對臺灣讀法與破音字。PDF 原圖保留。'}
$('zhuyinToggle').addEventListener('change',()=>renderRecord(pageTexts.get(gate.page)));
$('pageEditor').addEventListener('input',()=>{const stamp=gate.pageStamp(),n=gate.page;const text=$('pageEditor').value;pageTexts.set(n,{text,origin:'老師修正（未儲存）',manual:true,review:true,message:'請先核對並儲存本頁。'});$('textOrigin').textContent='老師修正（未儲存）';clearTimeout(editTimer);editTimer=setTimeout(()=>{if(gate.isPage(stamp))renderRecord(pageTexts.get(n))},100);msg('editStatus','尚未儲存')});
$('saveEdit').addEventListener('click',async()=>{if(!book||!pdf)return;const n=gate.page,text=$('pageEditor').value;pageTexts.set(n,{text,origin:'老師修正',manual:true});displayRecord(pageTexts.get(n));if(book.kind==='temp'){msg('editStatus','本次閱讀已更新；暫時繪本不跨工作階段保存。');return}try{await idb('put','edits',{id:editKey(n),text,approved:true,savedAt:Date.now()});msg('editStatus','已儲存在這台裝置。')}catch(e){msg('editStatus','已更新本次閱讀；本機儲存失敗。','warn')}});
$('reloadText').addEventListener('click',async()=>{if(!pdf)return;if(pageTexts.get(gate.page)?.manual&&!confirm('恢復 PDF 擷取文字，取代本頁修正？原 PDF 不會變更。'))return;stopReading(false);const n=gate.page,stamp=gate.pageStamp();pageTexts.delete(n);try{await idb('delete','edits',editKey(n))}catch{}if(gate.isPage(stamp))await preparePage()});

// Teacher-only correction dialog: stage each occurrence independently until explicit page save.
let zhDraft='',zhIndex=-1,zhStamp=null,zhOriginal='';
function zhCandidates(ch,current){
 let list=[];try{list=pinyin(simplifyPhonetics(ch),{toneType:'num',type:'array',multiple:true,toneSandhi:false}).map(pinyinToZhuyin)}catch{}
 return [...new Set([current,...list].filter(z=>z&&validZhuyin(z)))];
}
function zhContext(raw){
 const a=prepareAnnotationText(raw),chars=Array.from(a.text),out=new Map();let ix=0,phonetic=a.text;
 try{const t=simplifyPhonetics(a.text);if(Array.from(t).length===chars.length)phonetic=t}catch{}
 try{for(const q of pinyin(phonetic,{toneType:'num',type:'all',nonZh:'consecutive'})){const n=Array.from(q.origin||'').length;const z=a.overrides.get(ix)||contextZhuyin(chars,ix)||(q.isZh?pinyinToZhuyin(q.pinyin):'');if(z)out.set(ix,z);ix+=n}}catch{}
 return {chars,overrides:a.overrides,current:out};
}
function chooseZh(index){
 zhIndex=index;const {chars,overrides,current}=zhContext(zhDraft),ch=chars[index];const z=current.get(index)||'';
 document.querySelectorAll('#zhuyinTokens button').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.index)===index)));
 $('zhuyinSelection').textContent='選擇「'+ch+'」・目前 '+(z||'未辨識')+(overrides.has(index)?'（已手動校正）':'（自動）');
 $('zhuyinCustom').value=z||'';$('zhuyinOptions').replaceChildren();
 for(const option of zhCandidates(ch,z)){const b=el('button','button secondary small',option);b.type='button';b.addEventListener('click',()=>applyZh(option));$('zhuyinOptions').append(b)}
 $('zhuyinApply').disabled=false;$('zhuyinReset').disabled=!overrides.has(index);
}
function drawZh(){
 const {chars,overrides,current}=zhContext(zhDraft),target=$('zhuyinTokens');target.replaceChildren();
 chars.forEach((ch,index)=>{if(!/\p{Script=Han}/u.test(ch)){target.append(document.createTextNode(ch));return}const b=el('button','zhuyin-token'+(overrides.has(index)?' corrected':''));b.type='button';b.dataset.index=String(index);b.setAttribute('aria-pressed',String(index===zhIndex));b.setAttribute('aria-label',ch+' '+(current.get(index)||'未辨識')+'，第 '+(index+1)+' 個字');b.append(el('span','zhuyin-token-han',ch),el('small','zhuyin-token-reading',current.get(index)||'—'));b.addEventListener('click',()=>chooseZh(index));target.append(b)});
 if(zhIndex>=0)chooseZh(zhIndex);
}
function applyZh(value){
 if(!gate.isPage(zhStamp)||zhIndex<0)return;
 try{zhDraft=setManualZhuyin(zhDraft,zhIndex,value);drawZh();$('zhuyinStatus').textContent='已套用校正，請核對並儲存本頁。'}catch{$('zhuyinStatus').textContent='請輸入有效注音，如 ㄩㄝˋ 或 ㄌㄜˋ。'}
}
$('openZhuyinEdit').addEventListener('click',()=>{
 if(!pdf||batchBusy)return;
 const raw=$('pageEditor').value;if(!/\p{Script=Han}/u.test(raw)){msg('editStatus','請先匯入、辨識或輸入本頁文字。','warn');$('teacherEdits').open=true;return}
 stopReading(false);zhStamp=gate.pageStamp();zhDraft=zhOriginal=raw;zhIndex=-1;$('zhuyinSelection').textContent='請選擇一個中文字。';$('zhuyinOptions').replaceChildren();$('zhuyinCustom').value='';$('zhuyinStatus').textContent='';$('zhuyinApply').disabled=true;$('zhuyinReset').disabled=true;drawZh();showDialog('zhuyinDialog');
});
$('zhuyinApply').addEventListener('click',()=>applyZh($('zhuyinCustom').value.trim()));
$('zhuyinReset').addEventListener('click',()=>applyZh(null));
$('zhuyinSave').addEventListener('click',()=>{
 if(!gate.isPage(zhStamp)||$('pageEditor').value!==zhOriginal){$('zhuyinStatus').textContent='本頁文字已變更，請關閉後重新開啟校正。';return}
 $('pageEditor').value=zhDraft;closeDialog('zhuyinDialog');$('teacherEdits').open=true;$('saveEdit').click();
});

// OCR uses this website's locally bundled Tesseract worker, WASM and traineddata.
function ocrModeConfig(mode){if(mode==='vertical')return {langs:['chi_tra_vert'],psm:'5'};if(mode==='english')return {langs:['eng'],psm:'3'};if(mode==='horizontal')return {langs:['chi_tra','eng'],psm:'3'};return {langs:['chi_tra'],psm:'3'}}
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
let visionModule;
async function nativeScanCanvas(p){
 try{
  const op=await p.getOperatorList(),paint=op.fnArray.map((fn,i)=>fn===pdfjs.OPS.paintImageXObject?i:-1).filter(i=>i>=0);
  if(paint.length!==1)return null;
  const idx=paint[0],id=op.argsArray[idx]?.[0];if(!id)return null;
  // Only use the native embedded image when the painting matrix covers the page.
  let matrix=null;for(let j=idx-1;j>=0;j--){if(op.fnArray[j]===pdfjs.OPS.transform){matrix=op.argsArray[j];break}}
  const vp=p.getViewport({scale:1});if(!matrix||Math.abs(matrix[0]*matrix[3]-matrix[1]*matrix[2])<vp.width*vp.height*.80)return null;
  const obj=await Promise.race([new Promise(resolve=>p.objs.get(id,resolve)),new Promise(resolve=>setTimeout(()=>resolve(null),1600))]);
  if(!obj||obj.width<700||obj.height<500)return null;
  const c=document.createElement('canvas');c.width=obj.width;c.height=obj.height;const cx=c.getContext('2d',{alpha:false,willReadFrequently:true});
  if(obj.bitmap){cx.drawImage(obj.bitmap,0,0);return c}
  if(!obj.data)return null;const src=obj.data,rgba=new Uint8ClampedArray(obj.width*obj.height*4);
  if(src.length===rgba.length)rgba.set(src);else if(src.length===obj.width*obj.height*3){for(let i=0,j=0;i<src.length;i+=3,j+=4){rgba[j]=src[i];rgba[j+1]=src[i+1];rgba[j+2]=src[i+2];rgba[j+3]=255}}else return null;
  cx.putImageData(new ImageData(rgba,obj.width,obj.height),0,0);return c;
 }catch{return null}
}
async function getOcrCanvas(p,mode){
 if(mode==='chinese'||mode==='horizontal'){const n=await nativeScanCanvas(p);if(n)return n}
 const base=p.getViewport({scale:1}),scale=Math.min(4,3000/Math.max(base.width,base.height)),vp=p.getViewport({scale});const c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);const cx=c.getContext('2d',{alpha:false,willReadFrequently:true});cx.fillStyle='#fff';cx.fillRect(0,0,c.width,c.height);await p.render({canvasContext:cx,viewport:vp}).promise;return c;
}
async function ocrCanvas(c,mode){
 if(mode==='chinese'||mode==='horizontal'){try{visionModule??=import('./vision.mjs');const vision=await visionModule;return await vision.recognizeVision(c,mode==='chinese'?'chinese':'mixed')}catch(e){console.warn('Vision OCR fallback:',e);visionModule=null;}}
 const worker=await getOcrWorker(mode);await worker.setParameters({tessedit_pageseg_mode:ocrModeConfig(mode).psm,preserve_interword_spaces:'1'});const r=await worker.recognize(c);return {text:r?.data?.text||'',confidence:r?.data?.confidence,review:true};
}
async function recognizePage(force=false){
 if(!pdf)return '';const doc=pdf,bookId=gate.book,n=gate.page,stamp=gate.pageStamp(),mode=$('ocrLang').value,key=bookId+':'+n+':'+mode;
 const existing=pageTexts.get(n);
 if(!force&&existing?.review)return existing;if(!force&&stripForSpeech(existing?.text))return existing.text;
 if(ocrJobs.has(key))return ocrJobs.get(key);
 if(gate.isPage(stamp)){msg('ocrStatus','正在準備掃描文字辨識…');$('ocrBtn').disabled=true;status('第 '+n+' 頁：文字辨識中…')}
 const execute=async()=>{
  if(pdf!==doc||gate.book!==bookId)return '';
  let scratch;try{
   ocrStamp=stamp;const p=await doc.getPage(n);scratch=await getOcrCanvas(p,mode);
   if(pdf!==doc||gate.book!==bookId)return '';
   const result=await ocrCanvas(scratch,mode);const text=String(result?.text||'').trim();if(pdf!==doc||gate.book!==bookId)return '';
   // If teacher edited while OCR was running, preserve their newer correction.
   const latest=pageTexts.get(n);if(latest?.manual&&latest!==existing)return latest.text;
   const quality=assessOcr(text,result.confidence,mode==='chinese'?'chinese':'mixed',result.review);const resultRecord={...quality,review:true,message:quality.review?quality.message:'智慧辨識已完成，請核對並儲存本頁，再進行朗讀。',origin:'OCR 待核對',manual:false};pageTexts.set(n,resultRecord);
   if(gate.isPage(stamp)){displayRecord(resultRecord);msg('ocrStatus',resultRecord.message,'warn');$('teacherEdits').open=true;if(!ttsBusy)status(resultRecord.message,'warn')}
   return resultRecord;
  }catch(e){if(gate.isPage(stamp)){msg('ocrStatus','OCR 失敗。請重新辨識、切換直／橫排，或在下方輸入文字。','warn');status('掃描辨識未完成；可手動修正後再朗讀。','warn')}return {review:true,text:'',message:'掃描辨識失敗，請核對或手動輸入。'}}
  finally{if(scratch){scratch.width=1;scratch.height=1}if(gate.isPage(stamp))$('ocrBtn').disabled=false;ocrStamp=null}
 };
 const promise=ocrQueue.then(execute,execute);ocrQueue=promise.catch(()=>{});ocrJobs.set(key,promise);try{return await promise}finally{ocrJobs.delete(key)}
}
$('ocrBtn').addEventListener('click',async()=>{if(!pdf||batchBusy)return;const current=pageTexts.get(gate.page);if(current?.manual&&!confirm('重新辨識將取代本頁修正，是否繼續？'))return;stopReading(false);$('teacherEdits').open=true;await recognizePage(true)});
let batchBusy=false;
$('batchOcr').addEventListener('click',async()=>{
 if(!pdf||batchBusy)return;stopReading(false);const doc=pdf,id=gate.book,mode=$('ocrLang').value,recordBook=book;batchBusy=true;$('batchOcr').disabled=true;
 let count=0;try{for(let n=1;n<=doc.numPages;n++){
  if(pdf!==doc||gate.book!==id)break;
  const previous=pageTexts.get(n);if(originalPage(recordBook,n)||previous?.manual&&!previous.review){count++;continue;}
  let stored=null;if(recordBook?.kind!=='temp')try{stored=await idb('get','edits',editKey(n))}catch{}
  if(stored&&stored.approved!==false){count++;continue} 
  if(pdf!==doc||gate.book!==id)break;
  msg('ocrStatus','整本辨識：'+n+' / '+doc.numPages+'（請保持頁面開啟）');
  const page=await doc.getPage(n);let scratch;
  try{
   const tc=await page.getTextContent(),native=extractTextItems(tc?.items||[],n,page.view);let text=native;
   if(n===1&&recordBook.kind!=='demo'&&!stripForSpeech(native)){text=recordBook.title}else if(!stripForSpeech(native)){scratch=await getOcrCanvas(page,mode);const r=await ocrCanvas(scratch,mode);text=String(r.text||'').trim()}
   if(pdf!==doc||gate.book!==id)break;if(pageTexts.get(n)?.manual)continue;
   const draft={text,origin:'OCR 待核對',manual:false,review:true,message:'整本辨識草稿，確認後按「核對並儲存本頁」才會朗讀。'};pageTexts.set(n,draft);
   if(recordBook.kind!=='temp')try{await idb('put','edits',{id:editKey(n),text,approved:false,savedAt:Date.now()})}catch{}
   if(gate.page===n)displayRecord(draft);count++;
  }finally{if(scratch){scratch.width=1;scratch.height=1}}
 }}catch(e){msg('ocrStatus','整本辨識遇到錯誤；已處理 '+count+' 頁，請重新嘗試。','warn')}finally{batchBusy=false;$('batchOcr').disabled=false;if(pdf===doc&&gate.book===id){msg('ocrStatus','已準備 '+count+' / '+doc.numPages+' 頁；逐頁核對並儲存。');$('teacherEdits').open=true;}}
});
async function pdfHash(doc){const buffer=await doc.getData();return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('')}
$('importTranscript').addEventListener('click',()=>{if(pdf&&!batchBusy)$('transcriptFile').click()});
$('transcriptFile').addEventListener('change',async e=>{
 const file=e.target.files?.[0];e.target.value='';if(!pdf||!file||batchBusy)return;if(file.size>8*1024*1024){msg('ocrStatus','朗讀稿檔案太大，無法安全讀取。','warn');return;}
 try{await importTranscriptData(JSON.parse(await file.text()))}catch(err){msg('ocrStatus',err.message||'無法匯入朗讀稿。','warn')}
});
async function importTranscriptData(parsed,confirmReview=(msg)=>window.confirm(msg)){
 if(!pdf||batchBusy)return;const doc=pdf,id=gate.book;stopReading(false);
  const sha=await pdfHash(doc);if(pdf!==doc||gate.book!==id)return;
  const pages=validateTranscript(parsed,sha,doc.numPages),range=validateStoryRange(parsed,doc.numPages);const approveReviewed=pages.some(x=>x.reviewed)&&confirmReview('朗讀稿含 AI 已逐頁視讀核對的頁面。是否確認將這些頁面直接設為可朗讀？取消則全部作為待核對草稿。');
  let imported=0,skipped=0;
  for(const x of pages){
   if(pdf!==doc||gate.book!==id)break;
   const previous=pageTexts.get(x.page);let stored=null;if(book?.kind!=='temp')try{stored=await idb('get','edits',editKey(x.page))}catch{}
   if(pdf!==doc||gate.book!==id)break;
   if(originalPage(book,x.page)||previous?.manual||stored&&stored.approved!==false){skipped++;continue;}
   const approved=approveReviewed&&x.reviewed;const record={text:x.text,origin:approved?'老師核對朗讀稿':'AI 朗讀稿待核對',manual:approved,review:!approved,message:'AI 朗讀稿請核對並儲存本頁。'};
   pageTexts.set(x.page,record);if(book.kind!=='temp')await idb('put','edits',{id:editKey(x.page),text:x.text,approved,savedAt:Date.now()});imported++;
  }
  if(pdf===doc&&gate.book===id){storyRange=range;updateControls();if(book.kind!=='temp')await idb('put','edits',{id:editKey('story-range'),storyStart:range.start,storyEnd:range.end});displayRecord(pageTexts.get(gate.page));msg('ocrStatus','已匯入 '+imported+' 頁，保留已核對 '+skipped+' 頁；'+(approveReviewed?'已核對標記頁可朗讀，其餘待核對。':'尚待核對。'));}
}
async function collectTranscript(doc,record,id){
 const snapshot=new Map(pageTexts),range={...storyRange};const sha=await pdfHash(doc),pages=[];
 for(let n=1;n<=doc.numPages;n++){
  if(pdf!==doc||gate.book!==id)throw Error('繪本已切換，請重新匯出。');
  let r=snapshot.get(n);if(!r&&record.kind!=='temp')try{const e=await idb('get','edits',editKey(n));if(e)r={text:e.text,manual:e.approved!==false,review:e.approved===false}}catch{}
  if(!r)r=originalPage(record,n);if(pdf!==doc||gate.book!==id)throw Error('繪本已切換，請重新匯出。');pages.push({page:n,text:r?.text||'',reviewed:r?.manual===true&&!r.review});
 }
 return {schema:'jialan-transcript-v1',pdfSha256:sha,title:record.title,storyStart:range.start,storyEnd:range.end,pages};
}
function downloadBookFile(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
$('exportTranscript').addEventListener('click',async()=>{
 if(!pdf||batchBusy)return;const doc=pdf,id=gate.book,record=book;
 try{const data=await collectTranscript(doc,record,id);downloadBookFile(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),(record.title||'繪本')+'-朗讀稿.json');msg('ocrStatus','已匯出逐頁朗讀稿（含待核對標記）。');}catch(e){msg('ocrStatus',e.message||'匯出朗讀稿失敗。','warn');}
});
$('exportPackage').addEventListener('click',async()=>{
 if(!pdf||batchBusy)return;const doc=pdf,id=gate.book,record=book;const button=$('exportPackage');button.disabled=true;
 try{
  const transcript=await collectTranscript(doc,record,id),pending=transcript.pages.filter(p=>!p.reviewed).length;
  if(!confirm('匯出「'+record.title+'」的原 PDF 及朗讀稿？'+(pending?'其中 '+pending+' 頁尚未核對，將保留為草稿。':'所有頁面均有核對標記。')+' 請確認具有使用及分享權限。音檔及獨立配音用稿不包含在此套件。'))return;
  const blob=await buildPackage({pdf:new Blob([await doc.getData()],{type:'application/pdf'}),title:record.title,category:record.category||'未分類',theme:themes[record.theme]?record.theme:'forest',transcript});
  if(pdf!==doc||gate.book!==id)throw Error('繪本已切換，請重新匯出。');
  downloadBookFile(blob,(record.title||'繪本').replace(/[<>:"/\\|?*]/g,'_')+'.jialanbook');msg('ocrStatus','已匯出繪本套件：原 PDF、逐頁稿、書名、分類、配色及故事範圍。未上傳資料。');
 }catch(e){msg('ocrStatus',e.message||'無法匯出繪本套件。','warn');}finally{button.disabled=false;}
});
let offlineExportBusy=false;
function offlineAnnotations(raw){
 const {text,overrides}=prepareAnnotationText(raw);let phoneticText=text,index=0;const chars=Array.from(text);try{const v=simplifyPhonetics(text);if(Array.from(v).length===chars.length)phoneticText=v}catch{}
 try{return pinyin(phoneticText,{toneType:'num',type:'all',nonZh:'consecutive'}).map(item=>{const count=Array.from(item.origin||'').length,t=chars.slice(index,index+count).join(''),manual=overrides.get(index)||contextZhuyin(chars,index);index+=count;return {t,z:manual||(item.isZh?pinyinToZhuyin(item.pinyin):'')}})}catch{return [{t:stripForSpeech(raw),z:''}]}
}
const OFFLINE_LAUNCHER_SHA='dbf185b9a88810d2d865ab7352fb36539ad77b14f5c2769c398b596bc2340d89';
async function getOfflineLauncher(){
 const res=await fetch(asset('./assets/offline-launcher-x64.dat?v=4.2.0'),{cache:'force-cache'});if(!res.ok)throw Error('Windows 啟動器載入失敗，HTML 仍可獨立匯出。');
 const b=await res.blob(),sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
 if(sha!==OFFLINE_LAUNCHER_SHA)throw Error('Windows 啟動器完整性核對失敗。');return b;
}
async function inlineAudio(track){
 if(!track?.blob||track.blob.size>50*1024*1024)return '';
 const known={mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',aac:'audio/aac',ogg:'audio/ogg',oga:'audio/ogg',webm:'audio/webm',flac:'audio/flac'};
 const typ=/^audio\/(mpeg|mp3|wav|x-wav|wave|mp4|aac|ogg|webm|x-m4a|flac)$/i.test(track.blob.type||'')?track.blob.type.toLowerCase():known[(track.name||'').split('.').pop().toLowerCase()];
 if(!typ)return '';
 const blob=track.blob.slice(0,track.blob.size,typ);return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(Error('無法讀取核可配音。'));reader.readAsDataURL(blob);});
}
async function exportOffline(kind){
 if(!pdf||batchBusy||offlineExportBusy)return;const doc=pdf,record=book,id=gate.book;
 if(doc.numPages>250){msg('ocrStatus','單檔離線繪本最多 250 頁，請拆冊。','warn');return}
 const whole=kind==='exe'?'Windows x64 EXE（未簽章；解包至暫存目錄後用預設瀏覽器開啟）':'單一離線 HTML';
 if(!confirm('匯出「'+record.title+'」為'+whole+'？請確認有權使用及分享；已核對文字及配音會由本機內嵌，其餘頁不直接朗讀。未內嵌音檔需本地中文語音。'))return;
 offlineExportBusy=true;for(const x of ['exportOfflineHTML','exportOfflineEXE'])$(x).disabled=true;
 try{
  stopReading(false);const transcript=await collectTranscript(doc,record,id),pages=[];let totalSize=0;
  const guard=()=>{if(pdf!==doc||gate.book!==id)throw Error('已切換繪本，請重新匯出。')};guard();
  for(const entry of transcript.pages){
   guard();msg('ocrStatus','正在準備離線繪本 '+entry.page+' / '+doc.numPages+' 頁…');
   const p=await doc.getPage(entry.page),base=p.getViewport({scale:1}),vp=p.getViewport({scale:Math.min(2.5,1920/Math.max(base.width,base.height))});
   const canvas=document.createElement('canvas');canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);
   await p.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;const picture=canvas.toDataURL('image/jpeg',.88);canvas.width=canvas.height=1;guard();
   const c={page:entry.page,raw:entry.text,pdfSha:transcript.pdfSha256,reviewed:entry.reviewed,temp:record.kind==='temp',storageId:(record.kind==='temp'?'temp':record.kind)+':'+record.id+':voice-'+entry.page};
   const [track,plan]=await Promise.all([readAudio(c,'audio'),readAudio(c,'plan')]);guard();
   const narr=selectOfflineNarration(c,track,plan),audio=narr.track?await inlineAudio(narr.track):'';guard();
   const display=stripForSpeech(entry.text);const annotations=narr.state==='ready'?offlineAnnotations(entry.text):[];
   totalSize+=picture.length+audio.length+display.length+JSON.stringify(annotations).length;if(totalSize>195*1024*1024)throw Error('離線檔案過大，請拆成數冊。');
   pages.push({page:entry.page,image:picture,text:display,annotations,state:narr.state,chunks:offlineChunks(narr.spoken),audio});
   await new Promise(r=>setTimeout(r,0));
  }
  const html=makeOfflineHTML({title:record.title,theme:themes[record.theme]?record.theme:'forest',storyStart:transcript.storyStart,storyEnd:transcript.storyEnd,pages});
  const filename=(record.title||'繪本').replace(/[<>:"/\\|?*]/g,'_')+'-離線';
  const blob=kind==='exe'?await packExecutable(await getOfflineLauncher(),html):new Blob([html],{type:'text/html;charset=utf-8'});guard();
  downloadBookFile(blob,filename+(kind==='exe'?'.exe':'.html'));
  const a=pages.filter(p=>p.audio).length,pending=pages.filter(p=>p.state==='pending').length;msg('ocrStatus','已匯出 '+whole+'｜內嵌核可音檔 '+a+' 頁｜待核對 '+pending+' 頁；未上傳繪本。');
 }catch(e){msg('ocrStatus',e.message||'離線繪本匯出失敗。','warn')}finally{offlineExportBusy=false;for(const x of ['exportOfflineHTML','exportOfflineEXE'])$(x).disabled=false}
}
$('exportOfflineHTML').addEventListener('click',()=>exportOffline('html'));
$('exportOfflineEXE').addEventListener('click',()=>exportOffline('exe'));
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
function chooseVoice(text){const chosen=voiceList.find(v=>v.voiceURI===$('speechVoice').value);if(chosen)return chosen;const english=$('ocrLang').value==='english';const candidates=voiceList.filter(v=>english?/^en(-|_|$)/i.test(v.lang):/^zh(-|_|$)|cmn/i.test(v.lang));return candidates.sort((a,b)=>scoreVoice(b)-scoreVoice(a))[0]||null}
function resolveSpeech(result){const f=speechResolve;speechResolve=null;if(f)f(result)}
function stopReading(notify=true){audioStudio?.cancelPlaying();gate.stopReading();currentRun=null;ttsBusy=false;ttsPaused=false;autoMode=false;resolveSpeech({ok:false,cancelled:true});try{synth?.cancel()}catch{}updateControls();if(notify&&pdf)status('已停止朗讀。')}
function speakChunk(text,run){
 return new Promise(resolve=>{
  if(!gate.isReading(run)){resolve({ok:false,cancelled:true});return}
  if(!synth||typeof SpeechSynthesisUtterance==='undefined'){resolve({ok:false,message:'此瀏覽器不支援語音朗讀，請使用 Chrome 或 Edge。'});return}
  const utter=new SpeechSynthesisUtterance(text);activeUtterance=utter;const voice=chooseVoice(text);utter.lang=voice?.lang||($('ocrLang').value==='english'?'en-US':'zh-TW');if(voice)utter.voice=voice;utter.rate=Number($('speechRate').value)||1;utter.pitch=1;utter.volume=1;
  let settled=false,watchdog=null,started=false;const finish=result=>{if(settled)return;settled=true;clearInterval(watchdog);if(speechResolve===finish)speechResolve=null;if(activeUtterance===utter)activeUtterance=null;resolve(result)};let ticks=0;watchdog=setInterval(()=>{if(!gate.isReading(run)){finish({ok:false,cancelled:true});return}if(ttsPaused)return;ticks++;if((!started&&ticks>12)||(started&&ticks>Math.max(45,Array.from(text).length*1.4))){try{synth.cancel()}catch{}finish({ok:false,message:'語音播放未回應；請檢查裝置語音或再次朗讀。'})}},1000);
  speechResolve=finish;utter.onend=()=>finish({ok:true});utter.onerror=e=>finish({ok:false,message:e.error==='not-allowed'?'瀏覽器尚未允許播放；請再次點選朗讀。':['voice-unavailable','language-unavailable','synthesis-failed','synthesis-unavailable','audio-hardware'].includes(e.error)?'此裝置語音引擎目前不可用。請確認系統有繁體中文語音，或改用 Edge／Chrome 再試。':'語音播放未完成：'+(e.error||'未知錯誤')});
  utter.onstart=()=>{started=true;ticks=0;if(gate.isReading(run))status((autoMode?'自動朗讀':'朗讀中')+'：第 '+gate.page+' 頁')};
  try{synth.speak(utter)}catch(e){finish({ok:false,message:'語音播放失敗，請確認裝置設定。'})}
 });
}
async function startReading(auto){
 if(!pdf||batchBusy){if(batchBusy)status('整本辨識正在準備草稿；完成後再朗讀。');return}if(ttsBusy&&auto&&autoMode){stopReading();return}stopReading(false);
 const run=gate.beginReading();currentRun=run;ttsBusy=true;ttsPaused=false;autoMode=auto;updateControls();
 try{
  const outcome=await runReadingSequence({gate,run,auto,endPage:()=>storyRange.end,skipBlank:()=>$('skipBlank').checked||(gate.page>1&&gate.page<storyRange.start),prepareNext:()=>preparePage(),
    getText:async(n,stamp)=>{await pendingPage;if(!gate.isReading(run)||!gate.isPage(stamp))return '';const record=pageTexts.get(n);if(record?.review)return record;const clean=stripForSpeech(record?.text);if(clean||record?.manual)return record?.text||'';return await recognizePage(false);},
    playPage:async(n,r,stamp,value)=>{const c=await getAudioContext();if(!c||c.review||!gate.isReading(r)||!gate.isPage(stamp))return null;return await audioStudio.pageOverride(c,r,x=>gate.isReading(x))},
    speak:(chunk,r)=>speakChunk(chunk,r)});
  if(!gate.isReading(run))return;
  if(outcome.kind==='blank')status('本頁沒有可朗讀文字。請手動輸入／辨識，或勾選略過無文字頁。','warn');
  else if(outcome.kind==='ocr-review'){$('teacherEdits').open=true;status(outcome.message,'warn')}
  else if(outcome.kind==='speech-error')status(outcome.message,'warn');
  else if(outcome.kind==='page-complete')status('第 '+outcome.page+' 頁朗讀完成。');
  else if(outcome.kind==='book-complete')status('這本繪本已朗讀完畢！');
 }catch(e){if(gate.isReading(run))status('朗讀未完成，請重新點選本頁朗讀。','warn')}
 finally{if(currentRun===run){gate.stopReading();currentRun=null;ttsBusy=false;ttsPaused=false;autoMode=false;resolveSpeech({ok:false,cancelled:true});updateControls()}}
}
$('readPageBtn').addEventListener('click',()=>startReading(false));$('autoPlayBtn').addEventListener('click',()=>startReading(true));$('stopBtn').addEventListener('click',()=>stopReading());$('pauseBtn').addEventListener('click',()=>{if(!ttsBusy)return;try{if(audioStudio?.hasActiveAudio()){if(ttsPaused){audioStudio.resumePlaying();ttsPaused=false;status('繼續本頁配音。')}else{audioStudio.pausePlaying();ttsPaused=true;status('已暫停本頁配音。')}}else if(ttsPaused&&synth){synth.resume();ttsPaused=false;status('繼續朗讀第 '+gate.page+' 頁。')}else if(synth?.speaking){synth.pause();ttsPaused=true;status('已暫停朗讀。')}else status('正在準備文字，尚未開始語音。')}catch{}updateControls()});
window.addEventListener('pagehide',()=>{audioStudio?.cancelPlaying();try{synth?.cancel();ocrWorker?.terminate()}catch{}});
// Optional BYOK uses only the configured Worker URL; keys remain in one async request scope.
const teacherAPI=new TeacherAPI(BYOK_CONFIG);let widgetId=null,challengeToken='',widgetLoad;
function byokStatus(t,k=''){msg('byokStatus',t,k)}
function clearByok(){teacherAPI.clear();$('byokKey').value='';challengeToken='';$('byokConsent').checked=false;try{if(widgetId!==null)window.turnstile?.reset(widgetId)}catch{}}
async function prepareChallenge(){
 if(!teacherAPI.ready)return;
 if(!window.turnstile){widgetLoad??=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.onload=resolve;script.onerror=reject;document.head.append(script)});await widgetLoad}
 if(widgetId!==null){window.turnstile.reset(widgetId);return}
 widgetId=window.turnstile.render('#byokChallenge',{sitekey:BYOK_CONFIG.turnstileSiteKey,action:'teacher-ocr',callback:t=>{challengeToken=t},'expired-callback':()=>{challengeToken=''}});
}
$('openByok').addEventListener('click',async()=>{if(!pdf||batchBusy)return;clearByok();$('byokFrom').value=gate.page;$('byokTo').value=gate.page;$('byokFrom').max=pdf.numPages;$('byokTo').max=pdf.numPages;for(const id of ['byokKey','activateByok','runByok'])$(id).disabled=!teacherAPI.ready;$('byokSetupState').textContent=teacherAPI.ready?'請先完成安全驗證，再使用自己的 API 金鑰。':'此模式正在開發，安全後端尚未正式開通。請繼續使用 AI 朗讀稿匯入。';byokStatus('');showDialog('byokDialog');if(teacherAPI.ready)try{await prepareChallenge()}catch{byokStatus('安全驗證載入失敗。','warn')}});
$('closeByok').addEventListener('click',()=>{clearByok();closeDialog('byokDialog')});
$('byokDialog').addEventListener('close',clearByok);
$('clearByok').addEventListener('click',()=>{clearByok();byokStatus('金鑰已清除，驗證已結束。')});
$('activateByok').addEventListener('click',async()=>{if(!challengeToken){byokStatus('請先完成安全驗證。','warn');return}try{const t=challengeToken;challengeToken='';await teacherAPI.activate(t);byokStatus('安全驗證完成，15 分鐘內可辨識。')}catch(e){byokStatus(e.message,'warn');try{await prepareChallenge()}catch{}}});
$('runByok').addEventListener('click',async()=>{
 if(!pdf||batchBusy||!teacherAPI.ready)return;const from=Number($('byokFrom').value),to=Number($('byokTo').value),provider=$('byokProvider').value,model=$('byokModel').value.trim();let key=$('byokKey').value.trim();
 if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<1||to>pdf.numPages||from>to||to-from>=20){byokStatus('請設定有效頁碼，每批最多 20 頁。','warn');return}
 if(!$('byokConsent').checked||!model||!key){byokStatus('請填寫模型與金鑰，並同意影像外送及可能費用。','warn');return}
 if(!confirm('最多 '+(to-from+1)+' 次 AI API 請求，可能產生費用。確定使用您自己的金鑰辨識？'))return;
 $('byokKey').value='';stopReading(false);const doc=pdf,id=gate.book;batchBusy=true;$('runByok').disabled=true;let count=0;
 try{for(let n=from;n<=to;n++){
  if(pdf!==doc||gate.book!==id||!teacherAPI.session)break;
  if(originalPage(book,n)||pageTexts.get(n)?.manual&&!pageTexts.get(n)?.review)continue;
  if(book.kind!=='temp'){const old=await idb('get','edits',editKey(n));if(old&&old.approved!==false)continue;}
  if(pdf!==doc||gate.book!==id)break;
  byokStatus('正在辨識第 '+n+' 頁（'+count+' 頁完成）…');const page=await doc.getPage(n),canvas=await getOcrCanvas(page,'chinese');let image;try{image=canvas.toDataURL('image/jpeg',.85);if(image.length>2_900_000){const c=document.createElement('canvas'),scale=Math.min(1,1800/Math.max(canvas.width,canvas.height));c.width=Math.floor(canvas.width*scale);c.height=Math.floor(canvas.height*scale);c.getContext('2d').drawImage(canvas,0,0,c.width,c.height);image=c.toDataURL('image/jpeg',.75);c.width=1;c.height=1}}finally{canvas.width=1;canvas.height=1}
  if(pdf!==doc||gate.book!==id)break;const result=await teacherAPI.page({provider,model,apiKey:key,image,page:n,consent:true});
  if(pdf!==doc||gate.book!==id||pageTexts.get(n)?.manual)continue;
  const draft={text:result.text,origin:'多模態 AI 待核對',manual:false,review:true,message:result.uncertain?'AI 標示有不確定內容，請核對。':'多模態 AI 草稿已完成，核對並儲存後朗讀。'};pageTexts.set(n,draft);if(book.kind!=='temp')await idb('put','edits',{id:editKey(n),text:result.text,approved:false,savedAt:Date.now()});if(gate.page===n)displayRecord(draft);count++;
 }byokStatus('完成 '+count+' 頁 AI 草稿，原有核對稿保留。')}catch(e){byokStatus('已完成 '+count+' 頁；'+e.message+' 沒有自動重試。','warn')}
 finally{key='';batchBusy=false;$('runByok').disabled=!teacherAPI.ready;if(pdf===doc&&gate.book===id)$('teacherEdits').open=true}
});

// Private, exact-PDF-bound per-page audio and spoken-text records.
async function getAudioContext(){
 if(!pdf||!book)return null;const doc=pdf,stamp=gate.pageStamp(),n=gate.page,rec=pageTexts.get(n);
 if(!rec||typeof rec.text!=='string')return null;
 let h=pdfHashes.get(doc);if(!h){h=pdfHash(doc);pdfHashes.set(doc,h);h.catch(()=>pdfHashes.delete(doc));}
 const sha=await h;if(pdf!==doc||!gate.isPage(stamp)||pageTexts.get(n)?.text!==rec.text)return null;
 return {doc,stamp,page:n,bookId:gate.book,title:book.title,pdfSha:sha,raw:rec.text,plain:stripForSpeech(rec.text),review:!!rec.review,temp:book.kind==='temp',storageId:editKey('voice-'+n)};
}
function isAudioContext(c){return !!c&&pdf===c.doc&&gate.isPage(c.stamp)&&gate.book===c.bookId&&pageTexts.get(c.page)?.text===c.raw&&!pageTexts.get(c.page)?.review}
function audioStoreKey(c,kind){return c.storageId+':'+kind}
async function readAudio(c,kind){if(c.temp)return tempAudio.get(audioStoreKey(c,kind))||null;try{return await idb('get','edits',audioStoreKey(c,kind))}catch{return null}}
async function writeAudio(c,kind,value){if(!isAudioContext(c))throw Error('頁面已變更。');const id=audioStoreKey(c,kind);if(c.temp){tempAudio.set(id,value);return}await idb('put','edits',{id,...value})}
async function removeAudio(c,kind){if(!isAudioContext(c))throw Error('頁面已變更。');const id=audioStoreKey(c,kind);if(c.temp){tempAudio.delete(id);return}await idb('delete','edits',id)}
async function refreshAudioBadge(){try{const c=await getAudioContext();if(!isAudioContext(c))return;const a=await readAudio(c,'audio');if(!isAudioContext(c))return;msg('audioTrackBadge',{approved:'♫ 已有核可配音：優先播放',stale:'⚠ 配音待重新核對（原稿或注音已改）',draft:'配音待核可',none:''}[trackDecision(a,c)])}catch{}}
const ttsAPI=new TeacherAPI(BYOK_CONFIG);
audioStudio=setupAudioStudio({getContext:getAudioContext,isCurrent:isAudioContext,read:readAudio,write:writeAudio,remove:removeAudio,stopMain:()=>stopReading(false),speakNative:speakChunk,api:ttsAPI,turnstileSiteKey:BYOK_CONFIG.turnstileSiteKey,report:(t,k)=>{status(t,k);refreshAudioBadge()}});

setupStoryStudio({config:BYOK_CONFIG,open:showDialog,save:async b=>{
 const record={id:crypto.randomUUID(),title:b.story.title,category:'原創繪本',theme:themeFor(b.story.title),kind:'local',blob:b.blob,cover:b.cover,pages:b.story.pages.length,added:Date.now(),description:'教師核對原創繪本',manuscript:b.transcript};
 await idb('put','books',record);await loadLocal();closeDialog('storyDialog');await openBook(record);
}});
renderShelf();loadShared().then(openFromLink);loadLocal();updateControls();

import {stripForSpeech,chunkSpeech} from './core.mjs';
import {trackDecision,parseRoleScript,buildSpokenText} from './audio-track.mjs';
const MAX_HTML=220*1024*1024,MAX_PAGES=250,MAX_TEXT=30000;
const MAGIC=new TextEncoder().encode('JIALAN-OFFLINE1!'),FOOTER=56;
const mediaImage=/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const mediaAudio=/^data:audio\/(?:mpeg|mp3|wav|x-wav|wave|mp4|aac|ogg|webm|x-m4a|flac);base64,[A-Za-z0-9+/]+={0,2}$/;
export function selectOfflineNarration(c,track,plan){
 if(!c.reviewed)return {state:'pending',track:null,spoken:''};
 const raw=stripForSpeech(c.raw);if(!raw)return {state:'blank',track:null,spoken:''};
 let spoken=raw,planValid=false;
 if(plan){if(plan.raw!==c.raw||plan.pdfSha!==c.pdfSha||plan.page!==c.page)return {state:'pending',track:null,spoken:''};
  try{spoken=buildSpokenText(parseRoleScript(plan.script,c.raw));planValid=true}catch{return {state:'pending',track:null,spoken:''}}}
 const accepted=trackDecision(track,c)==='approved'&&(!planValid||(Number.isFinite(track.savedAt)&&Number.isFinite(plan.savedAt)&&track.savedAt>=plan.savedAt));
 return {state:'ready',track:accepted?track:null,spoken};
}
function string(v,max,name){if(typeof v!=='string'||v.length>max)throw Error(name+'無效。');return v}
function safePayload(v){
 if(!v||!Array.isArray(v.pages)||v.pages.length<1||v.pages.length>MAX_PAGES)throw Error('離線繪本需 1 至 250 頁。');
 const n=v.pages.length,title=string(v.title,150,'書名').trim();if(!title)throw Error('書名不可空白。');
 if(!['forest','ocean','sunny','night','school'].includes(v.theme))throw Error('繪本配色無效。');
 if(!Number.isSafeInteger(v.storyStart)||!Number.isSafeInteger(v.storyEnd)||v.storyStart<1||v.storyEnd>n||v.storyStart>v.storyEnd)throw Error('故事頁碼無效。');
 let size=0;const pages=v.pages.map((p,i)=>{
  if(!p||p.page!==i+1||typeof p.image!=='string'||!mediaImage.test(p.image)||p.image.length>12*1024*1024)throw Error('第 '+(i+1)+' 頁圖片無效。');
  if(!['ready','blank','pending'].includes(p.state))throw Error('頁面核對狀態無效。');
  const text=p.state==='ready'?string(p.text,MAX_TEXT,'文字'):'';
  const annotations=p.state==='ready'&&Array.isArray(p.annotations)?p.annotations.map(a=>({t:string(a.t,MAX_TEXT,'文字'),z:string(a.z,16,'注音')})):[];
  const chunks=p.state==='ready'&&Array.isArray(p.chunks)?p.chunks.map(c=>string(c,240,'朗讀段落')):[];
  const audio=p.state==='ready'&&p.audio?string(p.audio,72*1024*1024,'音檔'):'';
  if(audio&&!mediaAudio.test(audio))throw Error('音檔格式無效。');
  size+=p.image.length+audio.length+text.length+JSON.stringify(annotations).length+JSON.stringify(chunks).length;if(size>MAX_HTML)throw Error('離線檔案過大，請縮小圖片或拆成數冊。');
  return {page:p.page,image:p.image,text,annotations,state:p.state,chunks,audio};
 });
 return {title,theme:v.theme,storyStart:v.storyStart,storyEnd:v.storyEnd,pages};
}
function offlineRuntime(){
 'use strict';
 const d=JSON.parse(document.getElementById('book-data').textContent),$=id=>document.getElementById(id);
 let page=1,token=0,player=null,speaking=false,paused=false,auto=false;
 const synth=window.speechSynthesis;
 document.title=d.title+'｜離線有聲繪本';$('title').textContent=d.title;document.body.dataset.theme=d.theme;
 function report(s){$('status').textContent=s}
 function stop(message='已停止朗讀。'){token++;auto=false;speaking=false;paused=false;if(player){player.pause();player.removeAttribute('src');player=null}if(synth)try{synth.cancel()}catch{}$('pause').textContent='暫停';if(message)report(message)}
 function display(){const p=d.pages[page-1];$('picture').src=p.image;$('picture').alt='第 '+page+' 頁原始繪本圖像';$('page').value=page;$('pages').textContent='/ '+d.pages.length+' 頁';$('progress').value=page;$('progress').max=d.pages.length;$('prev').disabled=page<=1;$('next').disabled=page>=d.pages.length;$('story').hidden=d.storyStart===1;
  const t=$('text');t.replaceChildren();if(p.state==='pending'){t.textContent='此頁朗讀稿尚未核對，請回原網站修正後重新匯出。';report('本頁待核對，不自動朗讀。')}else if(p.state==='blank'){t.textContent='本頁無朗讀文字。';report('本頁無朗讀文字。')}else{
   if($('zhuyin').checked&&p.annotations.length){for(const a of p.annotations){if(!a.z){t.append(document.createTextNode(a.t));continue}const ruby=document.createElement('ruby'),rt=document.createElement('rt');ruby.append(document.createTextNode(a.t));rt.textContent=a.z;ruby.append(rt);t.append(ruby)}}else t.textContent=p.text;report(p.audio?'本頁包含核可配音，可離線播放。':'本頁使用裝置本地中文語音。');
  }
 }
 function jump(n){stop('');page=Math.min(d.pages.length,Math.max(1,Math.floor(Number(n))||1));display()}
 function nextAuto(run){if(run!==token||!speaking)return;if(!auto||page>=d.storyEnd){stop(auto?'故事朗讀完畢。':'本頁朗讀完畢。');return}page=page<d.storyStart?d.storyStart:page+1;display();playCurrent(run)}
 function voice(){const v=synth?.getVoices()||[];const local=v.filter(v=>v.localService===true&&/^zh(?:-|_)/i.test(v.lang));return local.find(v=>/^zh[-_]TW$/i.test(v.lang))||local[0]}
 function playChunks(chunks,run){const v=voice();if(!v){stop('此裝置未提供本地中文語音。請使用內嵌配音版，或安裝中文語音後重試。');return}
  let i=0;function step(){if(run!==token||!speaking)return;if(i>=chunks.length){nextAuto(run);return}const u=new SpeechSynthesisUtterance(chunks[i++]);u.voice=v;u.lang=v.lang;u.rate=Number($('speed').value);u.onend=step;u.onerror=()=>{if(run===token)stop('裝置語音無法播放。')};synth.speak(u)}step();
 }
 function playCurrent(run){if(run!==token||!speaking)return;const p=d.pages[page-1];if(p.state==='pending'){stop('第 '+page+' 頁尚未核對，已停止。');return}if(p.state==='blank'){if(auto){setTimeout(()=>nextAuto(run),120);return}stop('本頁無朗讀文字。');return}
  if(p.audio){const a=new Audio(p.audio);player=a;a.playbackRate=Number($('speed').value);a.onended=()=>{if(run!==token)return;player=null;nextAuto(run)};a.onerror=()=>{if(run===token)stop('內嵌音檔無法播放。')};a.play().catch(()=>{if(run===token)stop('無法自動播放，請再按朗讀。')});report('正在播放核可配音');return}
  if(!p.chunks.length||!synth){stop('本頁無可播放的語音。');return}report('正在使用本地中文語音');playChunks(p.chunks,run);
 }
 function start(all){stop('');speaking=true;auto=all;const run=++token;playCurrent(run)}
 $('prev').onclick=()=>jump(page-1);$('next').onclick=()=>jump(page+1);$('page').onchange=()=>jump($('page').value);$('story').onclick=()=>jump(d.storyStart);
 $('read').onclick=()=>start(false);$('auto').onclick=()=>start(true);$('stop').onclick=()=>stop();
 $('pause').onclick=()=>{if(!speaking)return;paused=!paused;if(player){if(paused)player.pause();else player.play().catch(()=>stop('音檔無法繼續播放。'))}else if(synth){if(paused)synth.pause();else synth.resume()}$('pause').textContent=paused?'繼續':'暫停';report(paused?'已暫停。':'繼續朗讀。')};
 $('speed').onchange=()=>{if(player)player.playbackRate=Number($('speed').value)};$('zhuyin').onchange=display;
 $('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else document.body.classList.toggle('project')}catch{document.body.classList.toggle('project')}};
 $('imageOnly').onclick=()=>{document.body.classList.toggle('image-only');$('imageOnly').textContent=document.body.classList.contains('image-only')?'顯示文字':'圖片模式'};
 document.addEventListener('keydown',e=>{if(e.target.closest('input,select,button'))return;if(e.key==='ArrowLeft'){e.preventDefault();jump(page-1)}else if(e.key==='ArrowRight'){e.preventDefault();jump(page+1)}else if(e.code==='Space'){e.preventDefault();speaking?stop():start(false)}});
 let touch=null;$('stage').addEventListener('touchstart',e=>{touch=e.changedTouches[0].clientX},{passive:true});$('stage').addEventListener('touchend',e=>{if(touch===null)return;const dx=e.changedTouches[0].clientX-touch;touch=null;if(Math.abs(dx)>65)jump(page+(dx<0?1:-1))},{passive:true});
 window.addEventListener('pagehide',()=>stop(''));display();
}
export function makeOfflineHTML(book){
 const data=safePayload(book),json=JSON.stringify(data).replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
 const html='<!doctype html>\n<html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; media-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; connect-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'"><title>離線有聲繪本</title><style>'+CSS+'</style></head><body>'+
 '<header><div><small>嘉蘭國小｜離線有聲繪本</small><h1 id="title">繪本</h1></div><div class="buttons"><button id="story">從故事開始</button><button id="imageOnly">圖片模式</button><button id="full">⛶ 全螢幕</button></div></header><main><section id="stage"><img id="picture" alt="原始繪本圖像"></section><aside><label><input id="zhuyin" type="checkbox" checked> 注音</label><div id="text" aria-live="polite"></div></aside></main><footer><div id="status" role="status">準備中</div><progress id="progress"></progress><div class="buttons controls"><button id="prev">◀ 上一頁</button><label>第 <input id="page" type="number" min="1" value="1" aria-label="頁碼"> <span id="pages"></span></label><button id="next">下一頁 ▶</button><button id="read" class="primary">♫ 朗讀本頁</button><button id="auto" class="primary">自動朗讀</button><button id="pause">暫停</button><button id="stop">停止</button><label>語速 <select id="speed"><option>.8</option><option selected>1</option><option>1.2</option></select></label></div><small>本機閱讀｜無網路請求。未內嵌核可配音時需裝置已安裝本地中文語音。</small></footer><script id="book-data" type="application/json">'+json+'</script><script>('+offlineRuntime.toString()+')();</script></body></html>';
 if(new TextEncoder().encode(html).length>MAX_HTML)throw Error('離線檔案超過 220 MB，請拆冊。');return html;
}
const CSS=`*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#f3f1e7;color:#243c34;font-family:system-ui,"Microsoft JhengHei","PingFang TC",sans-serif;--accent:#226758;display:flex;flex-direction:column}body[data-theme=ocean]{--accent:#246b95}body[data-theme=sunny]{--accent:#a75e24}body[data-theme=night]{--accent:#68478c}body[data-theme=school]{--accent:#a84b74}header,footer{padding:12px clamp(12px,3vw,36px);background:white;display:flex;align-items:center;justify-content:space-between;gap:12px}header{border-bottom:4px solid var(--accent);flex-wrap:wrap}h1{font-size:clamp(1.2rem,2.6vw,2rem);margin:4px 0}small{color:#596e67}main{display:grid;grid-template-columns:minmax(0,3fr) minmax(240px,1fr);gap:14px;padding:14px;flex:1;min-height:0}#stage{background:#182b27;border-radius:18px;display:flex;justify-content:center;align-items:center;min-width:0;min-height:280px}#picture{width:100%;height:100%;max-height:68vh;object-fit:contain}aside{border-radius:18px;background:white;padding:18px;min-width:0;overflow:auto;max-height:70vh}#text{font-size:clamp(1.3rem,2vw,2rem);line-height:2.1;white-space:pre-wrap;overflow-wrap:anywhere}ruby{ruby-align:center}rt{font-size:.45em;color:var(--accent)}button,select,input{font:inherit}button{border:1px solid #d7e0dc;background:white;color:#263f37;border-radius:10px;padding:10px 13px;font-weight:700;cursor:pointer}button:disabled{opacity:.4;cursor:default}.primary{background:var(--accent);color:white;border-color:var(--accent)}.buttons{display:flex;flex-wrap:wrap;align-items:center;gap:8px}footer{flex-direction:column;align-items:stretch}#status{font-weight:600}progress{width:100%;accent-color:var(--accent);height:8px}#page{width:3.5em}.image-only main{grid-template-columns:1fr}.image-only aside{display:none}:fullscreen #picture,.project #picture{max-height:76vh}@media(max-width:740px){main{grid-template-columns:1fr;padding:8px;gap:8px}#picture{max-height:48vh}aside{max-height:none;padding:12px}#text{font-size:1.35rem}header,footer{padding:10px}button{padding:9px}.image-only #picture{max-height:72vh}}`;
export async function packExecutable(stub,html){
 if(!(stub instanceof Blob)||stub.size<4)throw Error('Windows 啟動器無效。');const head=new Uint8Array(await stub.slice(0,2).arrayBuffer());if(head[0]!==77||head[1]!==90)throw Error('Windows 啟動器無效。');
 const payload=new TextEncoder().encode(html);if(!html.startsWith('<!doctype html>')||payload.length>MAX_HTML)throw Error('HTML 無效或過大。');
 const footer=new Uint8Array(FOOTER);footer.set(MAGIC);new DataView(footer.buffer).setBigUint64(16,BigInt(payload.length),true);footer.set(new Uint8Array(await crypto.subtle.digest('SHA-256',payload)),24);
 return new Blob([stub,payload,footer],{type:'application/octet-stream'});
}
export async function unpackExecutable(exe){
 if(!(exe instanceof Blob)||exe.size<FOOTER+4)throw Error('檔案不完整。');const footer=new Uint8Array(await exe.slice(-FOOTER).arrayBuffer());if(!MAGIC.every((v,i)=>footer[i]===v))throw Error('套件尾端無效。');
 const length=Number(new DataView(footer.buffer).getBigUint64(16,true));if(!Number.isSafeInteger(length)||length<=0||length>MAX_HTML||length>exe.size-FOOTER-4)throw Error('套件長度無效。');
 const payload=await exe.slice(exe.size-FOOTER-length,exe.size-FOOTER).arrayBuffer(),digest=new Uint8Array(await crypto.subtle.digest('SHA-256',payload));if(!digest.every((b,i)=>b===footer[i+24]))throw Error('HTML 雜湊不相符。');
 const html=new TextDecoder('utf-8',{fatal:true}).decode(payload);if(!html.startsWith('<!doctype html>'))throw Error('HTML 無效。');return html;
}
export function offlineChunks(text){return chunkSpeech(text,88)}

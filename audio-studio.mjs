import {parseRoleScript,buildSpokenText,defaultRoleScript,trackDecision,joinWav,validAudioFile,ROLE_NAMES} from './audio-track.mjs';
import {chunkSpeech} from './core.mjs';
const $=id=>document.getElementById(id);
const SUGGESTED=['Sulafat','Charon','Kore','Puck','Leda','Gacrux','Vindemiatrix'];
const styles=['warm and gentle','natural and friendly','warm and friendly','excited and clear','bright and clear','calm and measured','warm and measured'];
function make(tag,text=''){const x=document.createElement(tag);if(text)x.textContent=text;return x}
function download(blob,name){const a=make('a');const u=URL.createObjectURL(blob);a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000)}
export function setupAudioStudio({getContext,isCurrent,read,write,remove,stopMain,speakNative,api,turnstileSiteKey,report}){
 let context=null,candidate=null,previewUrl='',previewReady=false,oldTrack=null,voiceFields=new Map(),challenge='',widgetId=null,widgetPromise=null,runGeneration=0,clipCache=new Map(),busy=false;
 let activeAudio=null,activeResolve=null;
 const dialog=$('audioStudioDialog'),preview=$('audioPreview');
 function status(t,kind=''){const n=$('audioStudioStatus');n.textContent=t;n.dataset.kind=kind}
 function closePreview(){preview.pause();preview.removeAttribute('src');preview.load();if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl='';previewReady=false;$('approveAudio').disabled=true;$('audioApproval').checked=false}
 function showCandidate(blob,name,source){
  closePreview();candidate={blob,name,source};previewUrl=URL.createObjectURL(blob);preview.src=previewUrl;preview.load();status('音檔尚未核可。請試聽、核對與本頁原文一致後勾選確認。');
 }
 preview.addEventListener('loadedmetadata',()=>{if(!candidate||!Number.isFinite(preview.duration)||preview.duration<=0)return;previewReady=true;$('approveAudio').disabled=false;status('配音長度 '+preview.duration.toFixed(1)+' 秒。請試聽並核對。')});
 preview.addEventListener('error',()=>{if(candidate){previewReady=false;$('approveAudio').disabled=true;status('此裝置無法解碼音檔。請改用 MP3 或 WAV。','warn')}});
 function voiceInputs(){
  $('roleVoices').replaceChildren();voiceFields.clear();
  ROLE_NAMES.forEach((r,i)=>{const row=make('div');row.className='role-voice-row';const label=make('label',r),voice=make('input'),style=make('input');voice.type=style.type='text';voice.value=SUGGESTED[i];voice.maxLength=120;voice.setAttribute('aria-label',r+'聲線 ID');style.value=styles[i];style.maxLength=120;style.setAttribute('aria-label',r+'語氣');row.append(label,voice,style);$('roleVoices').append(row);voiceFields.set(r,{voice,style})});
 }
 function voiceConfig(){return Object.fromEntries([...voiceFields].map(([r,v])=>[r,{voice:v.voice.value.trim(),style:v.style.value.trim()}]))}
 function close(){runGeneration++;candidate=null;context=null;oldTrack=null;clipCache.clear();closePreview();api.clear();$('ttsKey').value='';$('ttsConsent').checked=false;challenge='';try{if(widgetId!==null)window.turnstile?.reset(widgetId)}catch{};try{window.speechSynthesis?.cancel()}catch{}}
 dialog.addEventListener('close',close);
 function readRows(){if(!context||!isCurrent(context))throw Error('已離開原頁，請重新開啟。');return parseRoleScript($('roleScript').value,context.raw)}
 async function open(){
  if(busy)return;stopMain();const c=await getContext();if(!c)return;
  if(c.review||!c.raw.trim()){report('請先建立並核對本頁朗讀文字，再設定配音。','warn');return}
  if(!isCurrent(c))return;close();context=c;
  const [track,plan]=await Promise.all([read(c,'audio'),read(c,'plan')]);if(!isCurrent(c)||context!==c)return;
  oldTrack=track;$('audioPageTitle').textContent='第 '+c.page+' 頁｜'+c.title;$('audioOriginal').textContent=c.plain;
  $('roleScript').value=plan?.raw===c.raw&&plan?.pdfSha===c.pdfSha?plan.script:defaultRoleScript(c.raw);
  $('simpleSpoken').value=c.plain;try{if(plan?.raw===c.raw&&plan?.pdfSha===c.pdfSha)$('simpleSpoken').value=buildSpokenText(parseRoleScript(plan.script,c.raw))}catch{}
  voiceInputs();if(plan?.pdfSha===c.pdfSha&&plan.raw===c.raw&&plan.voices)for(const [r,v] of Object.entries(plan.voices)){if(voiceFields.has(r)){voiceFields.get(r).voice.value=v.voice;voiceFields.get(r).style.value=v.style}}
  const decision=trackDecision(track,c);$('audioTrackState').textContent={none:'尚無本頁配音；可匯入音檔或設定朗讀用文字。',approved:'本頁已有核可配音；學生會優先播放。',stale:'原文或注音已變更，舊配音停止使用，需重新試聽核可。',draft:'本頁配音待核可。'}[decision];
  if(track?.blob)showCandidate(track.blob,track.name||'page.wav',track.source||'import');else status('');
  $('audioUpload').value='';$('ttsKey').disabled=$('generateAudio').disabled=$('activateAudio').disabled=!api.ttsReady;
  $('ttsSetupState').textContent=api.ttsReady?'請完成安全驗證，使用自己有權使用的 Gemini API 專案。':'AI 配音後端目前是開發稿，未開通。音檔匯入與朗讀校正可獨立試用。';
  dialog.showModal();if(api.ttsReady)try{await prepareChallenge()}catch{status('安全驗證元件載入失敗。','warn')}
 }
 $('openAudioStudio').addEventListener('click',()=>open().catch(e=>report(e.message,'warn')));
 $('audioUpload').addEventListener('change',()=>{const f=$('audioUpload').files[0];if(!context||!isCurrent(context)||!f)return;if(!validAudioFile(f)){status('請選取小於 50 MB 的支援音檔（MP3 或 WAV 建議）。','warn');return}showCandidate(f,f.name,'import')});
 $('approveAudio').addEventListener('click',async()=>{
  if(!context||!isCurrent(context)||!candidate||!previewReady||!$('audioApproval').checked){status('請先播放、核對音檔及勾選確認。','warn');return}
  if(oldTrack&&oldTrack.blob!==candidate.blob&&!confirm('取代本頁既有配音？原 PDF、原文及注音不會變更。'))return;
  const c=context,record={pdfSha:c.pdfSha,page:c.page,raw:c.raw,blob:candidate.blob,name:candidate.name,source:candidate.source,approved:true,savedAt:Date.now()};
  try{await write(c,'audio',record);if(context!==c||!isCurrent(c))return;oldTrack=record;$('audioTrackState').textContent='本頁配音已核可，學生優先播放。';status('已儲存本頁配音。');report('本頁核可配音已儲存。')}catch(e){status('儲存失敗：'+e.message,'warn')}
 });
 $('removeAudio').addEventListener('click',async()=>{if(!context||!isCurrent(context)||!oldTrack)return;if(!confirm('只移除本頁儲存的配音？其他頁、原 PDF 與老師注音不變。'))return;const c=context;try{await remove(c,'audio');if(context===c){oldTrack=null;candidate=null;closePreview();$('audioTrackState').textContent='本頁沒有配音，會使用已核對的裝置朗讀稿。';status('已移除本頁配音。')}}catch(e){status(e.message,'warn')}});
 $('downloadAudio').addEventListener('click',()=>{if(candidate)download(candidate.blob,candidate.name||'page.wav');else status('請先匯入或生成音檔。','warn')});
 $('applySimpleSpoken').addEventListener('click',()=>{if(!context||!isCurrent(context))return;const original=context.plain.replace(/\r?\n/g,' '),spoken=$('simpleSpoken').value.replace(/\r?\n/g,' ');if(!spoken.trim()||Array.from(original).length>240||Array.from(spoken).length>240||[original,spoken].some(t=>t.includes('｜')))return status('快速校正每頁最多 240 字，較長文字請在下方分段。','warn');$('roleScript').value='旁白｜'+original+'｜'+spoken;status('已套用到朗讀用稿。請試聽後按「核對並儲存朗讀稿」。');});
 $('previewSpoken').addEventListener('click',()=>{try{const rows=readRows(),text=buildSpokenText(rows);if(!window.speechSynthesis||!window.SpeechSynthesisUtterance)throw Error('此裝置不支援文字朗讀。');window.speechSynthesis.cancel();preview.pause();const u=new SpeechSynthesisUtterance(text);u.lang='zh-TW';const voice=window.speechSynthesis.getVoices().find(v=>v.lang==='zh-TW')||window.speechSynthesis.getVoices().find(v=>/^zh/i.test(v.lang));if(voice)u.voice=voice;u.rate=.9;u.onend=()=>status('裝置朗讀試聽結束，請確認正確讀音。');u.onerror=()=>status('此裝置無法播放語音；仍可匯入正確音檔。','warn');window.speechSynthesis.speak(u);status('正在試聽朗讀用文字，不改變畫面原稿。')}catch(e){status(e.message,'warn')}});
 $('saveSpoken').addEventListener('click',async()=>{try{const rows=readRows(),c=context;await write(c,'plan',{pdfSha:c.pdfSha,page:c.page,raw:c.raw,rows,script:$('roleScript').value,voices:voiceConfig(),savedAt:Date.now()});if(context===c&&isCurrent(c)){status('已儲存獨立朗讀稿，原字及注音保持不變；裝置聲線仍依語音引擎。');report('本頁獨立朗讀稿已儲存。')}}catch(e){status(e.message,'warn')}});
 $('clearSpoken').addEventListener('click',async()=>{const c=context;if(!c||!isCurrent(c)||!confirm('恢復本頁原漢字朗讀？原稿及配音檔不變。'))return;try{await remove(c,'plan');if(context===c){$('roleScript').value=defaultRoleScript(c.raw);status('已恢復預設朗讀稿。')}}catch(e){status(e.message,'warn')}});
 async function prepareChallenge(){
  if(!window.turnstile){widgetPromise??=new Promise((res,rej)=>{const script=make('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.onload=res;script.onerror=rej;document.head.append(script)});await widgetPromise}
  if(widgetId!==null){window.turnstile.reset(widgetId);return}
  widgetId=window.turnstile.render('#audioChallenge',{sitekey:turnstileSiteKey,action:'teacher-ocr',callback:t=>{challenge=t},'expired-callback':()=>{challenge=''}});
 }
 $('activateAudio').addEventListener('click',async()=>{if(!api.ttsReady||!challenge)return status('請先完成安全驗證。','warn');const t=challenge;challenge='';try{await api.activate(t);status('已完成安全驗證，15 分鐘內可生成配音。')}catch(e){status(e.message,'warn');try{await prepareChallenge()}catch{}}});
 $('generateAudio').addEventListener('click',async()=>{
  if(!api.ttsReady||!context||busy)return;
  let rows,voices,key=$('ttsKey').value.trim();
  try{rows=readRows();voices=voiceConfig();if(!api.session||Date.now()>=api.session.expires||!key||!$('ttsConsent').checked)throw Error('請完成驗證、輸入 API 金鑰並同意外送與可能費用。');for(const r of rows)if(!/^[A-Za-z0-9][A-Za-z0-9_-]{1,119}$/.test(voices[r.role].voice))throw Error('請輸入 '+r.role+' 的有效 voice ID。')}catch(e){status(e.message,'warn');return}
  const model=$('ttsModel').value,fp=r=>JSON.stringify({model,voice:voices[r.role].voice,style:voices[r.role].style,text:r.spoken});
  const count=new Set(rows.map(fp).filter(f=>!clipCache.has(f))).size;
  if(!confirm('最多 '+count+' 次 Google Gemini TTS 請求（已完成段落可重用），可能消耗免費額度或產生費用。確定送出？'))return;
  const c=context,g=++runGeneration;busy=true;$('generateAudio').disabled=true;$('ttsKey').value='';let done=0;
  try{
   for(const r of rows){if(g!==runGeneration||context!==c||!isCurrent(c))return;const id=fp(r);if(!clipCache.has(id)){status('正在生成 '+r.role+'（'+(done+1)+'/'+rows.length+'）…');const a=await api.tts({model,voice:voices[r.role].voice,style:voices[r.role].style,text:r.spoken,apiKey:key,consent:true});if(g!==runGeneration||context!==c||!isCurrent(c))return;clipCache.set(id,a)}done++}
   const wave=joinWav(rows.map(r=>clipCache.get(fp(r))));showCandidate(new Blob([wave],{type:'audio/wav'}),'第'+c.page+'頁-角色配音.wav','ai');
  }catch(e){if(g===runGeneration)status('已完成 '+done+' 段；'+e.message+'。本視窗保留完成段落，可確認後重試剩餘段落。','warn')}
  finally{key='';busy=false;$('generateAudio').disabled=!api.ttsReady}
 });
 function cancelPlaying(){const finish=activeResolve;activeResolve=null;if(activeAudio){try{activeAudio.pause()}catch{}activeAudio=null}if(finish)finish({ok:false,cancelled:true})}
 function playBlob(blob,run,isRunning){
  if(!isRunning(run))return Promise.resolve({ok:false,cancelled:true});
  return new Promise(resolve=>{const url=URL.createObjectURL(blob),a=new Audio(url);activeAudio=a;let ended=false;
   const finish=result=>{if(ended)return;ended=true;try{a.pause();a.removeAttribute('src');a.load()}catch{}URL.revokeObjectURL(url);if(activeAudio===a)activeAudio=null;if(activeResolve===finish)activeResolve=null;resolve(result)};
   a.playbackRate=Number(document.getElementById('speechRate')?.value)||1;activeResolve=finish;a.onended=()=>finish({ok:true});a.onerror=()=>finish({ok:false,message:'配音音檔無法解碼，請老師重新匯入。'});a.play().catch(()=>finish({ok:false,message:'裝置尚未允許播放配音，請再按一次朗讀。'}));
  });
 }
 async function pageOverride(c,run,isRunning){
  const [track,plan]=await Promise.all([read(c,'audio'),read(c,'plan')]);if(!isCurrent(c)||!isRunning(run))return {ok:false,cancelled:true};
  const state=trackDecision(track,c);
  if(state==='approved'){report('播放核可配音：第 '+c.page+' 頁');return await playBlob(track.blob,run,isRunning)}
  if(state==='stale'||state==='draft')return {ok:false,message:'本頁配音與目前原稿不符或待核可。請重新核可或移除音檔，避免讀錯。'};
  if(plan&&(plan.raw!==c.raw||plan.pdfSha!==c.pdfSha||plan.page!==c.page))return {ok:false,message:'本頁朗讀用稿已過期，請重新核對或恢復原文朗讀。'};
  if(plan&&plan.raw===c.raw&&plan.pdfSha===c.pdfSha&&plan.page===c.page){const rows=parseRoleScript(plan.script,c.raw);for(const t of chunkSpeech(buildSpokenText(rows),88)){if(!isRunning(run))return {ok:false,cancelled:true};const r=await speakNative(t,run);if(!r?.ok)return r}return {ok:true}}
  return null;
 }
 return {pageOverride,cancelPlaying,hasActiveAudio:()=>!!activeAudio,pausePlaying:()=>activeAudio?.pause(),resumePlaying:()=>activeAudio?.play().catch(()=>{}),close};
}

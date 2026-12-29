export class TeacherAPI {
 constructor(config,fetchImpl=fetch){this.config=config;this.fetch=fetchImpl;this.session=null;}
 get ready(){return typeof this.config.endpoint==='string'&&/^https:\/\/[a-z0-9][a-z0-9.-]+\.workers\.dev$/i.test(this.config.endpoint)&&!!this.config.turnstileSiteKey}
 async activate(turnstileToken){if(!this.ready)throw Error('教師 API 功能尚未開通。');const q=await this.fetch(this.config.endpoint+'/v1/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:turnstileToken}),cache:'no-store',redirect:'error'});if(!q.ok)throw Error('安全驗證未成功。');const v=await q.json();if(typeof v.token!=='string'||!Number.isFinite(v.expiresIn))throw Error('驗證結果不完整。');this.session={token:v.token,expires:Date.now()+v.expiresIn*1000};}
 clear(){this.session=null;}
 async page({provider,model,apiKey,image,page,consent}){
  if(!this.ready||!this.session||Date.now()>=this.session.expires)throw Error('請先完成教師辨識安全驗證。');
  if(consent!==true)throw Error('請先確認本頁影像外送與可能的 API 費用。');
  if(typeof apiKey!=='string'||apiKey.length<20)throw Error('請輸入自己的有效 API 金鑰。');
  const r=await this.fetch(this.config.endpoint+'/v1/recognize',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.session.token,'X-Provider-Key':apiKey},body:JSON.stringify({provider,model,image,page}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(65000)});
  if(!r.ok){const t=await r.json().catch(()=>({}));throw Error(t.error||'AI 此次辨識失敗，不會自動重試。')}
  const d=await r.json();if(d.page!==page||typeof d.text!=='string'||d.reviewed!==false)throw Error('AI 回傳格式不正確。');return d;
 }
 get ttsReady(){return this.ready&&this.config.ttsEnabled===true;}
 async tts({model,voice,text,style='',apiKey,consent}){
  if(!this.ttsReady||!this.session||Date.now()>=this.session.expires)throw Error('AI 配音尚未開通或未完成安全驗證。');
  if(consent!==true)throw Error('請確認朗讀稿外送與可能費用。');
  if(typeof apiKey!=='string'||apiKey.length<20)throw Error('請輸入自己的 API 金鑰。');
  const r=await this.fetch(this.config.endpoint+'/v1/tts',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.session.token,'X-Provider-Key':apiKey},body:JSON.stringify({model,voice,text,style}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(65000)});
  if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||'AI 配音未完成，不會自動重試。')}
  if(r.headers.get('Content-Type')!=='audio/wav')throw Error('配音格式錯誤。');
  const b=await r.arrayBuffer();if(b.byteLength<44||b.byteLength>2_000_000)throw Error('配音大小不正確。');return b;
 }
 get storyReady(){return this.ready&&this.config.storyEnabled===true}
 async create({apiKey,consent,...body}){
  if(!this.storyReady||!this.session||Date.now()>=this.session.expires)throw Error('AI 原創生成尚未開通或未完成安全驗證。');
  if(consent!==true||typeof apiKey!=='string'||apiKey.length<20)throw Error('請確認資料外送與費用，並輸入有效 API 金鑰。');
  const r=await this.fetch(this.config.endpoint+'/v1/create',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.session.token,'X-Provider-Key':apiKey},body:JSON.stringify(body),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(135000)});
  if(!r.ok){const t=await r.json().catch(()=>({}));throw Error(t.error||'此次生成失敗，不會自動重試。')}
  return r.json();
 }

}

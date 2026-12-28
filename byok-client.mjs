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
}

import {stripForSpeech} from './core.mjs';
export const ROLE_NAMES=Object.freeze(['旁白','男生','女生','男童','女童','爺爺','奶奶']);
const norm=x=>String(x??'').replace(/\s+/gu,'');
export function parseRoleScript(script,raw){
 const lines=String(script??'').split(/\r?\n/u).filter(x=>x.trim());
 if(!lines.length||lines.length>10)throw Error('每頁請設定 1 至 10 段配音。');
 const rows=lines.map((l,i)=>{
  const fields=l.split('｜');if(fields.length<2||fields.length>3)throw Error('第 '+(i+1)+' 段格式需為 角色｜原文｜朗讀用文字。');
  const [role,original,spoken='']=fields.map(x=>x.trim());
  if(!ROLE_NAMES.includes(role)||!original||Array.from(original).length>240||Array.from(spoken).length>240)throw Error('第 '+(i+1)+' 段需有效角色及 1 至 240 字。');
  return {role,original,spoken:spoken||original};
 });
 if(norm(rows.map(x=>x.original).join(''))!==norm(stripForSpeech(raw)))throw Error('每段原文合併後必須與已核對頁面完全相同，包含標點；發音替代請放在第三欄。');
 return rows;
}
export function buildSpokenText(rows){return rows.map(x=>x.spoken).join('\n')}
export function defaultRoleScript(raw){const s=stripForSpeech(raw);if(!s)return '';const out=[];for(const line of s.split(/\r?\n/u).filter(x=>x.trim())){for(let i=0;i<Array.from(line).length;i+=240)out.push('旁白｜'+Array.from(line).slice(i,i+240).join('')+'｜')}return out.join('\n')}
export function trackDecision(track,context){
 if(!track?.blob||!(track.blob instanceof Blob))return 'none';
 if(track.raw!==context.raw||track.pdfSha!==context.pdfSha||track.page!==context.page)return 'stale';
 return track.approved===true?'approved':'draft';
}
export function validAudioFile(f){
 if(!f||!Number.isFinite(f.size)||f.size<=0||f.size>50*1024*1024)return false;
 if(f.type&&!/^audio\/(mpeg|mp3|wav|x-wav|wave|mp4|aac|ogg|webm|x-m4a|flac)$/i.test(f.type))return false;
 return /\.(mp3|wav|m4a|aac|ogg|oga|webm|flac)$/i.test(f.name||'');
}
export function makeWav(pcm){
 const pcmBytes=pcm instanceof Uint8Array?pcm:new Uint8Array(pcm);
 if(!pcmBytes.length||pcmBytes.length%2)throw Error('無效 PCM。');
 const buf=new ArrayBuffer(44+pcmBytes.length),d=new DataView(buf),b=new Uint8Array(buf),put=(p,s)=>{for(let i=0;i<s.length;i++)b[p+i]=s.charCodeAt(i)};
 put(0,'RIFF');d.setUint32(4,36+pcmBytes.length,true);put(8,'WAVE');put(12,'fmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,24000,true);d.setUint32(28,48000,true);d.setUint16(32,2,true);d.setUint16(34,16,true);put(36,'data');d.setUint32(40,pcmBytes.length,true);b.set(pcmBytes,44);return buf;
}
function readPcm(buf){
 const b=new Uint8Array(buf),d=new DataView(buf),id=p=>String.fromCharCode(...b.slice(p,p+4));if(b.length<44||id(0)!=='RIFF'||id(8)!=='WAVE'||d.getUint32(4,true)+8>b.length)throw Error('不完整 WAV。');
 let fmt=false,pcm=null;for(let p=12;p+8<=b.length;){const n=d.getUint32(p+4,true),start=p+8;if(start+n>b.length)throw Error('WAV 區塊不完整。');
 if(id(p)==='fmt '){fmt=n>=16&&d.getUint16(start,true)===1&&d.getUint16(start+2,true)===1&&d.getUint32(start+4,true)===24000&&d.getUint16(start+14,true)===16;}
 if(id(p)==='data'){if(n<=0||n%2)throw Error('WAV PCM 無效。');pcm=b.slice(start,start+n)}
 p=start+n+(n%2);}
 if(!fmt||!pcm)throw Error('需要 24 kHz 單聲道 16-bit PCM WAV。');return pcm;
}
export function joinWav(buffers){
 if(!Array.isArray(buffers)||!buffers.length||buffers.length>10)throw Error('配音段落數不正確。');
 const a=buffers.map(readPcm),n=a.reduce((sum,x)=>sum+x.length,0);if(n>24*1024*1024)throw Error('頁面配音過大。');const joined=new Uint8Array(n);let pos=0;for(const p of a){joined.set(p,pos);pos+=p.length}return makeWav(joined);
}

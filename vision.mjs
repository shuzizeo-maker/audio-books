import * as ort from './vendor/vision/ort.wasm.min.mjs';
import {ocrImage} from './vendor/vision/engine.mjs';
import {Converter} from './vendor/vision/opencc-cn2t.mjs';
const convert=Converter({from:'cn',to:'tw'});
const base=new URL('./vendor/vision/',import.meta.url);
let engine;
async function bytes(manifest,name){
 const r=manifest[name]; if(!r||!Number.isSafeInteger(r.size)||r.size<1||r.size>25000000||!Array.isArray(r.parts))throw Error('辨識模型資訊無效');
 const buffer=new Uint8Array(r.size),chunks=await Promise.all(r.parts.map(async part=>{if(!/^[A-Za-z0-9._-]+$/.test(part))throw Error('辨識模型路徑無效');const q=await fetch(new URL(part,base));if(!q.ok)throw Error('辨識模型載入失敗');return new Uint8Array(await q.arrayBuffer())}));let pos=0;
 for(const c of chunks){if(pos+c.length>buffer.length)throw Error('辨識模型長度不符');buffer.set(c,pos);pos+=c.length}if(pos!==buffer.length)throw Error('辨識模型缺檔');
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),x=>x.toString(16).padStart(2,'0')).join('');if(digest!==r.sha256)throw Error('辨識模型校驗失敗');return buffer;
}
async function init(){
 ort.env.wasm.numThreads=1;
 ort.env.wasm.wasmPaths=base.href;
 const mf=await fetch(new URL('model-parts.json',base)).then(r=>{if(!r.ok)throw Error('辨識模型清單無法載入');return r.json()});
 const [wasm,detData,recData,dict]=await Promise.all([bytes(mf,'ort-wasm-simd-threaded.wasm'),bytes(mf,'ch_PP-OCRv5_det_mobile.onnx'),bytes(mf,'ch_PP-OCRv5_rec_mobile.onnx'),fetch(new URL('charlist.json',base)).then(r=>{if(!r.ok)throw Error('字典無法載入');return r.json()})]);
 ort.env.wasm.wasmBinary=wasm;
 const opts={executionProviders:['wasm']},[det,rec]=await Promise.all([ort.InferenceSession.create(detData,opts),ort.InferenceSession.create(recData,opts)]);return {det,rec,dict};
}
export async function recognizeVision(canvas,mode){
 engine??=init().catch(e=>{engine=null;throw e});const {det,rec,dict}=await engine;const im=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);const lines=await ocrImage(ort,det,rec,dict,im);const valid=lines.filter(l=>l.confidence>=.5);const review=lines.some(l=>l.confidence<.80);const text=valid.map(l=>mode==='chinese'?convert(l.text):l.text).join('\n');
 return {text,confidence:valid.length?100*valid.reduce((s,l)=>s+l.confidence,0)/valid.length:0,review:review||!valid.length,detected:lines.length};
}

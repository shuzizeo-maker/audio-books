// Per-character overrides preserve original text and all other occurrences.
const HAN=/\p{Script=Han}/u;
const BOPOMOFO=/[\u3105-\u312f\u31a0-\u31bf\u02c9\u02ca\u02c7\u02cb\u02d9]/u;
const TAG=/^[\u3105-\u312f\u31a0-\u31bf\u02c9\u02ca\u02c7\u02cb\u02d9]{1,9}$/u;
export function validZhuyin(value){
 return /^[\u3105-\u312f\u31a0-\u31bf]{1,3}[ˉˊˇˋ˙]?$/u.test(value)||/^˙[\u3105-\u312f\u31a0-\u31bf]{1,3}$/u.test(value);
}
export function setManualZhuyin(raw,index,reading){
 if(!Number.isInteger(index)||index<0||(reading!==null&&!validZhuyin(reading)))throw Error('請輸入有效注音');
 const chars=Array.from(String(raw??''));let pos=0;
 for(let i=0;i<chars.length;i++){
  const c=chars[i];if(BOPOMOFO.test(c))continue;
  let end=i;if(HAN.test(c)&&chars[i+1]==='['){const j=chars.indexOf(']',i+2);if(j>i+2&&j-i<12&&TAG.test(chars.slice(i+2,j).join('')))end=j;}
  if(pos===index){if(!HAN.test(c))throw Error('請選擇中文字');return chars.slice(0,i+1).join('')+(reading?'['+reading+']':'')+chars.slice(end+1).join('');}
  pos++;i=end;
 }
 throw Error('找不到選取的文字');
}

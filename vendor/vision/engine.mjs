export function pixel(im,x,y,c){
 x=Math.max(0,Math.min(im.width-1,x));y=Math.max(0,Math.min(im.height-1,y));const a=Math.floor(x),b=Math.floor(y),u=x-a,v=y-b,X=Math.min(a+1,im.width-1),Y=Math.min(b+1,im.height-1);
 const r=im.data,w=im.width;return (r[(b*w+a)*4+c]*(1-u)+r[(b*w+X)*4+c]*u)*(1-v)+(r[(Y*w+a)*4+c]*(1-u)+r[(Y*w+X)*4+c]*u)*v;
}
export function normalize(im,w,h,box=null,padW=w){
 const a=new Float32Array(3*padW*h),n=padW*h;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   let sx,sy;
   if(box){const u=box.x0+(x+.5)*box.w/w, v=box.y0+(y+.5)*box.h/h; sx=(u*box.cos-v*box.sin)*box.sx;sy=(u*box.sin+v*box.cos)*box.sy}
   else {sx=(x+.5)*im.width/w-.5;sy=(y+.5)*im.height/h-.5}
   const i=y*padW+x;
   a[i]=pixel(im,sx,sy,2)/127.5-1;a[n+i]=pixel(im,sx,sy,1)/127.5-1;a[2*n+i]=pixel(im,sx,sy,0)/127.5-1;
 } return a;
}
export function detectBoxes(p,W,H){
 const mask=new Uint8Array(W*H),q=new Int32Array(W*H); let out=[];
 for(let i=0;i<p.length;i++)if(p[i]>.3){mask[i]=1;if(i%W+1<W)mask[i+1]=1;if(i+W<mask.length){mask[i+W]=1;if(i%W+1<W)mask[i+W+1]=1}}
 for(let i=0;i<mask.length;i++)if(mask[i]){let a=0,b=1;q[0]=i;mask[i]=0;let sx=0,sy=0,sxx=0,syy=0,sxy=0,prob=0;
  while(a<b){const j=q[a++],x=j%W,y=(j/W)|0;sx+=x;sy+=y;sxx+=x*x;syy+=y*y;sxy+=x*y;prob+=p[j];for(const k of [x>0?j-1:-1,x+1<W?j+1:-1,y>0?j-W:-1,y+1<H?j+W:-1]){if(k>=0&&mask[k]){mask[k]=0;q[b++]=k}}}
  if(b<18||prob/b<.38)continue;
  const vx=sxx/b-(sx/b)**2,vy=syy/b-(sy/b)**2,cov=sxy/b-sx*sy/(b*b);let angle=.5*Math.atan2(2*cov,vx-vy);if(Math.abs(angle)>Math.PI/4)angle=0;
  const cos=Math.cos(angle),sin=Math.sin(angle);let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(let z=0;z<b;z++){const j=q[z],x=j%W,y=(j/W)|0,u=x*cos+y*sin,v=-x*sin+y*cos;minX=Math.min(minX,u);maxX=Math.max(maxX,u);minY=Math.min(minY,v);maxY=Math.max(maxY,v)}
  const bw=maxX-minX+1,bh=maxY-minY+1;if(bh<3||bw<4)continue;
  const pad=1.6*bw*bh/(2*(bw+bh));out.push({x0:minX-pad,y0:minY-pad,w:bw+2*pad,h:bh+2*pad,cos,sin,cx:sx/b,cy:sy/b,det:prob/b});
 }
 return out.sort((a,b)=>Math.abs(a.cy-b.cy)<8?a.cx-b.cx:a.cy-b.cy).slice(0,100);
}
export function decodeCTC(output,dict){const d=output.data,[,T,C]=output.dims;if(C!==dict.length)throw Error('dictionary mismatch');let text='',prev=-1,conf=0,count=0;
 for(let t=0;t<T;t++){let v=-Infinity,k=-1;for(let c=0;c<C;c++){const n=d[t*C+c];if(n>v){v=n;k=c}}if(k!==0&&k!==prev){text+=dict[k];conf+=v;count++}prev=k}
 return {text,confidence:count?conf/count:0};
}
export async function ocrImage(ort,det,rec,dict,im,{minSide=1200}={}){
 const s=Math.min(2400/Math.max(im.width,im.height),Math.max(1,minSide/Math.min(im.width,im.height))),w=Math.max(32,Math.round(im.width*s/32)*32),h=Math.max(32,Math.round(im.height*s/32)*32);
 const d=await det.run({[det.inputNames[0]]:new ort.Tensor('float32',normalize(im,w,h),[1,3,h,w])});let o=d[det.outputNames[0]],H=o.dims[2],W=o.dims[3];let boxes=detectBoxes(o.data,W,H);
 let result=[];
 for(const b of boxes){b.sx=im.width/W;b.sy=im.height/H;const rw=Math.max(4,Math.min(1800,Math.ceil(b.w*b.sx*48/(b.h*b.sy)))),pw=Math.max(320,rw);
   const r=await rec.run({[rec.inputNames[0]]:new ort.Tensor('float32',normalize(im,rw,48,b,pw),[1,3,48,pw])});const line=decodeCTC(r[rec.outputNames[0]],dict);if(line.text.trim())result.push({...line,box:b});
 }return result;
}

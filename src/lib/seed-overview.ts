import type {WorldMetadata} from "./world-metadata";

export const SEED_WORLD_BORDER=29_999_680;
export type OverviewView={x:number;z:number;scale:number};
export type OverviewSize={w:number;h:number};
/** Opening the End over a remote saved void can be indistinguishable from
 * an unloaded map. Always offer a useful central island view and a regional
 * view of the surrounding islands; Fit still targets actual saved chunks. */
export function endIslandView(size:OverviewSize,regional=false):OverviewView {
 const span=regional?3800:420;
 return {x:0,z:0,scale:Math.max(.0001,Math.min(1.5,Math.min(Math.max(1,size.w),Math.max(1,size.h))/span))};
}
export type OverviewFrame={x:number;z:number;w:number;h:number;step:number};
type PaintedFrame=OverviewFrame&{canvas:HTMLCanvasElement};

/** Versions explicitly supported by the pinned Bedrock fork. Older worlds and
 * custom generators cannot be represented faithfully by its modern baseline. */
export function seedOverviewVersion(metadata:WorldMetadata|undefined,dimension:number):number|null{
 if((dimension!==0&&dimension!==2)||!metadata?.seed||metadata.generator==="flat"||metadata.generator==="legacy")return null;
 try{const s=BigInt(metadata.seed);if(s<-(BigInt(1)<<BigInt(63))||s>=(BigInt(1)<<BigInt(63)))return null;}catch{return null;}
 const raw=metadata.version?.join(".")||metadata.baseGameVersion||"";
 const parts=raw.match(/^\d+(?:\.\d+)*/)?.[0].split(".").map(Number)??[];
 if(parts[0]===1&&parts[1]===26)parts.shift();
 if(parts[0]===26){if(parts[1]>=60)return 10;if(parts[1]>=50)return 9;if(parts[1]>=40)return 8;if(parts[1]>=30)return 7;if(parts[1]>=20)return 6;return 5;}
 if(parts[0]===1){if(parts[1]===18)return 0;if(parts[1]===19)return 1;if(parts[1]===20)return 2;if(parts[1]===21)return (parts[2]??0)>=60?5:(parts[2]??0)>=50?4:3;}
 return 10; // Explicitly labeled latest vanilla estimate in the UI.
}

function planFrame(view:OverviewView,size:OverviewSize,cap:number):OverviewFrame|null{
 if(!Number.isFinite(view.scale)||view.scale<=0||size.w<=0||size.h<=0)return null;
 const halfW=size.w/(2*view.scale),halfH=size.h/(2*view.scale);
 const left=Math.max(-SEED_WORLD_BORDER,view.x-halfW*1.25),right=Math.min(SEED_WORLD_BORDER,view.x+halfW*1.25);
 const top=Math.max(-SEED_WORLD_BORDER,view.z-halfH*1.25),bottom=Math.min(SEED_WORLD_BORDER,view.z+halfH*1.25);
 if(right<=left||bottom<=top)return null;
 const step=Math.max(4,2**Math.ceil(Math.log2(Math.max(right-left,bottom-top)/cap)));
 const x=Math.max(-SEED_WORLD_BORDER,Math.floor(left/step)*step),z=Math.max(-SEED_WORLD_BORDER,Math.floor(top/step)*step);
 const w=Math.ceil((right-x)/step),h=Math.ceil((bottom-z)/step);
 if(w<1||h<1||w>512||h>512)return null;
 return {x,z,w,h,step};
}
export function planSeedOverview(view:OverviewView,size:OverviewSize,dimension=0):OverviewFrame[]{
 const coarse=planFrame(view,size,120),fine=planFrame(view,size,dimension===2?256:448);
 if(!coarse)return [];
 return fine&&fine.step<coarse.step?[coarse,fine]:[coarse];
}
function covers(frame:OverviewFrame,view:OverviewView,size:OverviewSize,step:number){
 const hw=size.w/(2*view.scale),hh=size.h/(2*view.scale);
 const left=Math.max(-SEED_WORLD_BORDER,view.x-hw),right=Math.min(SEED_WORLD_BORDER,view.x+hw);
 const top=Math.max(-SEED_WORLD_BORDER,view.z-hh),bottom=Math.min(SEED_WORLD_BORDER,view.z+hh);
 return frame.step<=step&&frame.x<=left&&frame.z<=top&&frame.x+frame.w*frame.step>=right&&frame.z+frame.h*frame.step>=bottom;
}
/** One worker, two resolutions and a bounded raster cache. Retain old real
 * samples during panning and discard stale jobs rather than blocking the UI. */
export class SeedOverview{
 private worker:Worker;
 private cache:PaintedFrame[]=[];
 private wanted:{view:OverviewView;size:OverviewSize;frames:OverviewFrame[]}|null=null;
 private running=false;
 private stopped=false;
 private serial=0;
 constructor(private seed:string,private version:number,private dimension:number,private update:(state:"loading"|"ready"|"error")=>void){
  this.worker=new Worker("/seed-map/worker.js?v=3");this.worker.onmessage=({data})=>{
   this.running=false;if(this.stopped)return;
   if(data.error){this.stopped=true;this.update("error");return;}
   const f=data.frame as OverviewFrame,canvas=document.createElement("canvas");canvas.width=f.w;canvas.height=f.h;
   const ctx=canvas.getContext("2d");if(ctx){ctx.putImageData(new ImageData(new Uint8ClampedArray(data.pixels),f.w,f.h),0,0);
    this.cache.push({...f,canvas});while(this.cache.length>10){const old=this.cache.shift()!;old.canvas.width=old.canvas.height=1;}}
   this.update("ready");this.run();
  };this.worker.onerror=()=>{this.running=false;this.stopped=true;this.update("error");};
 }
 request(view:OverviewView,size:OverviewSize){this.wanted={view,size,frames:planSeedOverview(view,size,this.dimension)};this.run();}
 private run(){
  if(this.running||this.stopped||!this.wanted)return;
  const {view,size,frames}=this.wanted;
  const target=frames.find(f=>!this.cache.some(c=>covers(c,view,size,f.step)));
  if(!target){if(this.cache.length)this.update("ready");return;}
  this.running=true;this.update(this.cache.some(c=>covers(c,view,size,target.step*8))?"ready":"loading");
  this.worker.postMessage({id:++this.serial,seed:this.seed,version:this.version,dimension:this.dimension,frame:target});
 }
 draw(ctx:CanvasRenderingContext2D,view:OverviewView,size:OverviewSize){
  for(const f of [...this.cache].sort((a,b)=>b.step-a.step)){
   const left=(f.x-view.x)*view.scale+size.w/2,top=(f.z-view.z)*view.scale+size.h/2,w=f.w*f.step*view.scale,h=f.h*f.step*view.scale;
   if(left+w>=0&&top+h>=0&&left<size.w&&top<size.h)ctx.drawImage(f.canvas,left,top,w,h);
  }
 }
 dispose(){this.stopped=true;this.worker.terminate();for(const f of this.cache)f.canvas.width=f.canvas.height=1;this.cache=[];}
}

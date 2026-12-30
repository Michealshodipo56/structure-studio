import type {Bounds,WorldDimension} from './world';
import {MAX_SELECTION} from './world';
export type MapPoint={x:number;z:number};
export function selectionBounds(dim:WorldDimension,a:MapPoint,b:MapPoint,previous:Bounds):Bounds {
 const limits=dim.bounds,clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,Math.floor(v)));
 const x0=clamp(Math.min(a.x,b.x),limits.minX,limits.maxX),x1=clamp(Math.max(a.x,b.x),limits.minX,limits.maxX);
 const z0=clamp(Math.min(a.z,b.z),limits.minZ,limits.maxZ),z1=clamp(Math.max(a.z,b.z),limits.minZ,limits.maxZ);
 const next={...previous,minX:x0,maxX:x1,minZ:z0,maxZ:z1};let floor=Infinity,ceiling=-Infinity,localBottom=Infinity,localTop=-Infinity;
 for(const c of dim.columns){if(c.x*16>x1||c.x*16+15<x0||c.z*16>z1||c.z*16+15<z0)continue;
  for(const r of c.records){localBottom=Math.min(localBottom,r.y*16);localTop=Math.max(localTop,r.y*16+15);}
  if(c.records.length||c.surfaceState==="pending"||c.surfaceState==="unreadable")continue;
  for(let x=Math.max(0,x0-c.x*16);x<=Math.min(15,x1-c.x*16);x++)for(let z=Math.max(0,z0-c.z*16);z<=Math.min(15,z1-c.z*16);z++){
   const h=c.heights[x*16+z];if(h!==undefined&&h!==-32768){floor=Math.min(floor,h);ceiling=Math.max(ceiling,h);}
  }
 }
 // Surface height cannot reveal the foundation beneath a roof. Start with
 // the complete stored vertical extent and let the 3D crop controls trim it.
 if(Number.isFinite(localBottom)){next.minY=localBottom;next.maxY=localTop;}
 else if(Number.isFinite(floor)){next.maxY=Math.min(limits.maxY,ceiling+8);next.minY=Math.max(limits.minY,next.maxY-255,floor-8);}
 return next;
}
export function selectionProblem(box:Bounds|null,dim:WorldDimension,allowLarge=false):string|null {
 if(!box||!Object.values(box).every(Number.isSafeInteger))return 'Enter six whole-number coordinates.';
 const {minX,maxX,minY,maxY,minZ,maxZ}=box,b=dim.bounds;
 const [w,h,d]=[maxX-minX+1,maxY-minY+1,maxZ-minZ+1];
 if(w<1||h<1||d<1||minX<b.minX||maxX>b.maxX||minY<b.minY||maxY>b.maxY||minZ<b.minZ||maxZ>b.maxZ)return 'Select ordered coordinates inside the mapped world.';
 if(!allowLarge&&(w>64||h>256||d>64||w*h*d>MAX_SELECTION))return 'Selection exceeds 64 × 256 × 64 or 524,288 positions; narrow the box or split the build.';
 return null;
}
export function clippedWorldBounds(box:Bounds,low:number,high:number):Bounds {
 if(!Number.isSafeInteger(low)||!Number.isSafeInteger(high)||low>high||low<box.minY||high>box.maxY)throw new Error('Height crop must stay within the extracted selection.');
 return {...box,minY:low,maxY:high};
}

/** Preserve all indexed heights for auto selections; the renderer crops only on request. */
export async function refineSelectionBounds(dim:WorldDimension,box:Bounds):Promise<Bounds>{
 return selectionBounds(dim,{x:box.minX,z:box.minZ},{x:box.maxX,z:box.maxZ},box);
}
/** Partition only saved portions of an oversized selection. Native export budgets
 * still apply to each independent section. Never silently truncate the requested box. */
export function selectionSections(dim:WorldDimension,box:Bounds):Bounds[]{
 const error=selectionProblem(box,dim,true);if(error)throw new Error(error);
 if(!selectionProblem(box,dim))return [box];
 const parts=new Map<string,Bounds>();
 for(const c of dim.columns){
  const left=Math.max(box.minX,c.x*16),right=Math.min(box.maxX,c.x*16+15),front=Math.max(box.minZ,c.z*16),back=Math.min(box.maxZ,c.z*16+15);
  if(left>right||front>back)continue;
  for(const r of c.records){
   const bottom=Math.max(box.minY,r.y*16),top=Math.min(box.maxY,r.y*16+15);if(bottom>top)continue;
   for(let x=Math.floor((left-box.minX)/64);x<=Math.floor((right-box.minX)/64);x++)
    for(let z=Math.floor((front-box.minZ)/64);z<=Math.floor((back-box.minZ)/64);z++)
     for(let y=Math.floor((bottom-box.minY)/128);y<=Math.floor((top-box.minY)/128);y++){
      const k=x+'/'+z+'/'+y;if(parts.has(k))continue;
      if(parts.size>=4096)throw new Error("This selection spans more than 4,096 export sections. Choose a smaller district.");
      const minX=box.minX+x*64,minY=box.minY+y*128,minZ=box.minZ+z*64;
      parts.set(k,{minX,minY,minZ,maxX:Math.min(box.maxX,minX+63),maxY:Math.min(box.maxY,minY+127),maxZ:Math.min(box.maxZ,minZ+63)});
     }
  }
 }
 return [...parts.values()].sort((a,b)=>a.minX-b.minX||a.minZ-b.minZ||a.minY-b.minY);
}

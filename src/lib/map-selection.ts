import type {Bounds,WorldDimension} from './world';
import {MAX_SELECTION} from './world';
export type MapPoint={x:number;z:number};
export function selectionBounds(dim:WorldDimension,a:MapPoint,b:MapPoint,previous:Bounds):Bounds {
 const limits=dim.bounds,clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,Math.floor(v)));
 const x0=clamp(Math.min(a.x,b.x),limits.minX,limits.maxX),x1=clamp(Math.max(a.x,b.x),limits.minX,limits.maxX);
 const z0=clamp(Math.min(a.z,b.z),limits.minZ,limits.maxZ),z1=clamp(Math.max(a.z,b.z),limits.minZ,limits.maxZ);
 const next={...previous,minX:x0,maxX:x1,minZ:z0,maxZ:z1};let floor=Infinity,ceiling=-Infinity;
 for(const c of dim.columns){if(c.x*16>x1||c.x*16+15<x0||c.z*16>z1||c.z*16+15<z0)continue;
  for(let x=Math.max(0,x0-c.x*16);x<=Math.min(15,x1-c.x*16);x++)for(let z=Math.max(0,z0-c.z*16);z<=Math.min(15,z1-c.z*16);z++){
   const h=c.heights[x*16+z];if(h!==-32768){floor=Math.min(floor,h);ceiling=Math.max(ceiling,h);}
  }
 }
 if(Number.isFinite(floor)){next.maxY=Math.min(limits.maxY,ceiling+8);next.minY=Math.max(limits.minY,next.maxY-255,floor-8);}
 return next;
}
export function selectionProblem(box:Bounds|null,dim:WorldDimension):string|null {
 if(!box||!Object.values(box).every(Number.isSafeInteger))return 'Enter six whole-number coordinates.';
 const {minX,maxX,minY,maxY,minZ,maxZ}=box,b=dim.bounds;
 const [w,h,d]=[maxX-minX+1,maxY-minY+1,maxZ-minZ+1];
 if(w<1||h<1||d<1||minX<b.minX||maxX>b.maxX||minY<b.minY||maxY>b.maxY||minZ<b.minZ||maxZ>b.maxZ)return 'Select ordered coordinates inside the mapped world.';
 if(w>64||h>256||d>64||w*h*d>MAX_SELECTION)return 'Selection exceeds 64 × 256 × 64 or 524,288 positions; narrow the box or split the build.';
 return null;
}
export function clippedWorldBounds(box:Bounds,low:number,high:number):Bounds {
 if(!Number.isSafeInteger(low)||!Number.isSafeInteger(high)||low>high||low<box.minY||high>box.maxY)throw new Error('Height crop must stay within the extracted selection.');
 return {...box,minY:low,maxY:high};
}

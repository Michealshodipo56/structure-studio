import {blockColor} from "./block-appearance";
import type {TerrainTile} from "./seed-terrain";
type Page={x:number;z:number;group:number;n:number;canvas:HTMLCanvasElement;keys:Set<string>};
const key=(x:number,z:number)=>x+"/"+z;
/** A page stores many real chunk surfaces, not one compositor canvas per chunk.
 * The coarse layer is retained separately when finer tiles arrive. */
export class GeneratedAtlas{
 private pages=new Map<string,Page>();
 private resolutions=new Map<string,number>();
 has(x:number,z:number,n:number){return (this.resolutions.get(key(x,z))??0)>=n;}
 add(t:TerrainTile,dimension=0){
  const k=key(t.x,t.z);if(this.has(t.x,t.z,t.n))return;
  const group=t.n===4?32:8,px=Math.floor(t.x/group),pz=Math.floor(t.z/group),id=t.n+"/"+px+"/"+pz;
  let p=this.pages.get(id);
  if(!p){const canvas=document.createElement("canvas");canvas.width=canvas.height=group*t.n;p={x:px*group,z:pz*group,group,n:t.n,canvas,keys:new Set()};}
  const g=p.canvas.getContext("2d",{willReadFrequently:true});if(!g)return;
  const pixels=g.createImageData(t.n,t.n);
  for(let z=0;z<t.n;z++)for(let x=0;x<t.n;x++){const sample=t.rows[z][x],color=dimension===2&&sample[0]==="minecraft:air"?0x211c30:blockColor(sample[0]),at=(z*t.n+x)*4;pixels.data[at]=color>>16&255;pixels.data[at+1]=color>>8&255;pixels.data[at+2]=color&255;pixels.data[at+3]=255;}
  g.putImageData(pixels,(t.x-p.x)*t.n,(t.z-p.z)*t.n);p.keys.add(k);this.resolutions.set(k,t.n);
  this.pages.delete(id);this.pages.set(id,p);
  // Coarse: up to ~196K chunks of bounded 128×128 texture pages.
  // Detailed pages cover much less, so evict them separately.
  const limit=t.n===4?192:192;let count=0;for(const q of this.pages.values())if(q.n===t.n)count++;
  if(count>limit){for(const [oldId,old] of this.pages){if(old.n!==t.n)continue;this.pages.delete(oldId);old.canvas.width=old.canvas.height=1;
    for(const k of old.keys){if(this.resolutions.get(k)!==old.n)continue;
     const [x,z]=k.split("/").map(Number),coarse=this.pages.get("4/"+Math.floor(x/32)+"/"+Math.floor(z/32));
     if(old.n===16&&coarse?.keys.has(k))this.resolutions.set(k,4);else this.resolutions.delete(k);}
    break;}}
 }
 draw(ctx:CanvasRenderingContext2D,view:{x:number;z:number;scale:number},size:{w:number;h:number}){
  for(const n of [4,16])for(const p of this.pages.values()){
   if(p.n!==n)continue;const left=(p.x*16-view.x)*view.scale+size.w/2,top=(p.z*16-view.z)*view.scale+size.h/2,span=p.group*16*view.scale;
   if(left+span>=0&&top+span>=0&&left<size.w&&top<size.h)ctx.drawImage(p.canvas,left,top,span,span);
  }
 }
 clear(){for(const p of this.pages.values())p.canvas.width=p.canvas.height=1;this.pages.clear();this.resolutions.clear();}
}

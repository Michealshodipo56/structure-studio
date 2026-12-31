import {isFullShape,previewBlockAt,tileCoords,PREVIEW_TILE,type PreviewGrid,type PreviewMaterial,type Vec3} from "./preview-grid";

export type PreviewMeshPart={position:Float32Array;normal:Float32Array;color:Float32Array;uv:Float32Array;index:Uint32Array;transparent:boolean;origin?:Vec3};
export type PreviewMesh={parts:PreviewMeshPart[];faces:number;step:number;size:Vec3};
const MAX_FACES=650_000,MAX_MESH_PARTS=16_384;
export class PreviewBudgetError extends Error{constructor(){super("Exact 3D geometry exceeds the rendering budget. Narrow the bounds or inspect an exact export part. No blocks were simplified.");}}
const linear=(n:number)=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;};
function tint(p:PreviewMaterial,axis:number,sign:number){
 const shade=axis===1?(sign>0?1:.62):axis===0?.82:.91;
 const color=/grass(?:_block)?$/.test(p.name)&&!(axis===1&&sign>0)?0x896442:p.color;
 return [linear((color>>16)&255)*shade,linear((color>>8)&255)*shade,linear(color&255)*shade];
}
class Builder{
 position:number[]=[];normal:number[]=[];color:number[]=[];uv:number[]=[];index:number[]=[];
 constructor(readonly transparent:boolean){}
 face(axis:number,sign:number,from:number[],to:number[],p:PreviewMaterial){
  const u=(axis+1)%3,v=(axis+2)%3,start=this.position.length/3;
  const a=[...from],b=[...from],c=[...from],d=[...from];
  b[u]=to[u];c[u]=to[u];c[v]=to[v];d[v]=to[v];
  const normal=[0,0,0];normal[axis]=sign;
  const col=tint(p,axis,sign);
  for(const point of [a,b,c,d]){this.position.push(...point);this.normal.push(...normal);this.color.push(...col);}
  this.uv.push(0,0,to[u]-from[u],0,to[u]-from[u],to[v]-from[v],0,to[v]-from[v]);
  if(sign>0)this.index.push(start,start+1,start+2,start,start+2,start+3);
  else this.index.push(start,start+2,start+1,start,start+3,start+2);
 }
 done():PreviewMeshPart|null{
  if(!this.index.length)return null;
  return {position:new Float32Array(this.position),normal:new Float32Array(this.normal),color:new Float32Array(this.color),uv:new Float32Array(this.uv),index:new Uint32Array(this.index),transparent:this.transparent};
 }
}
/** Greedy exposed-face meshing in bounded tiles. Shared faces are culled even
 * across tile boundaries; tiled output remains frustum-cullable in the renderer.
 * Tile-local coordinates also preserve vertices without wide-area precision loss. */
export async function buildPreviewMesh(grid:PreviewGrid,signal?:AbortSignal,onProgress?:(done:number,total:number)=>void,maxFaces=MAX_FACES):Promise<PreviewMesh>{
 const TILE=PREVIEW_TILE;
 const {cells,size,step,palette}=grid,full=palette.map(p=>isFullShape(p.shape)),parts:PreviewMeshPart[]=[];
 const hides=(current:number,other:number)=>other!==0&&full[other]&&(!palette[other].transparent||(palette[current].transparent&&palette[current].name===palette[other].name));
 // Iterate only occupied tiles for large selections, not the empty volume
 // between buildings. Neighbor lookups still see across every tile boundary.
 const work:{low:number[];extra:boolean}[]=[];
 if(grid.tiles){for(const key of grid.tiles.keys())work.push({low:tileCoords(cells,key).map(n=>n*TILE),extra:false});}
 else for(let x=0;x<cells[0];x+=TILE)for(let y=0;y<cells[1];y+=TILE)for(let z=0;z<cells[2];z+=TILE)work.push({low:[x,y,z],extra:false});
 if(grid.secondary)for(const key of grid.secondary.keys())work.push({low:tileCoords(cells,key).map(n=>n*TILE),extra:true});
 const tileCount=work.length;
 let faces=0,done=0,last=performance.now();
 for(const {low,extra} of work){
  const idAt=(x:number,y:number,z:number)=>{
   const primary=previewBlockAt(grid,x,y,z);
   if(!extra)return primary;
   if(primary&&full[primary])return 0; // The retained second layer is inside a solid block.
   return previewBlockAt(grid,x,y,z,true);
  };
  signal?.throwIfAborted();
  const high=low.map((n,i)=>Math.min(cells[i],n+TILE));
  const center=low.map((n,i)=>(n+high[i])/2);
  const origin=center.map((n,i)=>n-size[i]/2) as [number,number,number];
  const coord=(p:number[])=>p.map((n,i)=>n-center[i]);
  const builders=[new Builder(false),new Builder(true)];
  const face=(id:number,axis:number,sign:number,a:number[],b:number[])=>{
   if(++faces>maxFaces)throw new PreviewBudgetError();
   builders[Number(palette[id].transparent)].face(axis,sign,coord(a),coord(b),palette[id]);
  };
  // Exposed full cubes. Merge neighboring coplanar faces with the same material.
  for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
   const u=(axis+1)%3,v=(axis+2)%3,w=high[u]-low[u],h=high[v]-low[v],mask=new Uint32Array(w*h);
   const p=[0,0,0];
   for(let slice=low[axis];slice<high[axis];slice++){
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
     p[axis]=slice;p[u]=low[u]+i;p[v]=low[v]+j;
     const id=idAt(p[0],p[1],p[2]);p[axis]+=sign;
     mask[j*w+i]=id&&full[id]&&!hides(id,idAt(p[0],p[1],p[2]))?id:0;
    }
    for(let j=0;j<h;j++)for(let i=0;i<w;){
     const id=mask[j*w+i];if(!id){i++;continue;}
     let dw=1,dh=1;while(i+dw<w&&mask[j*w+i+dw]===id)dw++;
     outer:while(j+dh<h){for(let k=0;k<dw;k++)if(mask[(j+dh)*w+i+k]!==id)break outer;dh++;}
     for(let y=0;y<dh;y++)mask.fill(0,(j+y)*w+i,(j+y)*w+i+dw);
     const a=[0,0,0];a[axis]=slice+(sign>0?1:0);a[u]=low[u]+i;a[v]=low[v]+j;
     const b=[...a];b[u]+=dw;b[v]+=dh;
     face(id,axis,sign,a,b);i+=dw;
    }
   }
  }
  // State-dependent shapes at full detail. Face culling is conservative around
  // partial blocks so a slab/stair cannot hide a neighboring full block.
  for(let x=low[0];x<high[0];x++)for(let y=low[1];y<high[1];y++)for(let z=low[2];z<high[2];z++){
   const id=idAt(x,y,z);if(!id||full[id])continue;
   const p=[x,y,z];
   for(const box of palette[id].shape)for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
    const n=[...p];n[axis]+=sign;
    const boundary=box[axis+(sign>0?3:0)]===(sign>0?1:0);
    if(boundary&&hides(id,idAt(n[0],n[1],n[2])))continue;
    const a=p.map((v,i)=>v+box[i]),b=p.map((v,i)=>v+box[i+3]);
    a[axis]=b[axis]=p[axis]+box[axis+(sign>0?3:0)];
    face(id,axis,sign,a,b);
   }
  }
  for(const b of builders){const part=b.done();if(part)parts.push({...part,origin});}
  if(parts.length>MAX_MESH_PARTS)throw new PreviewBudgetError();
  done++;if(performance.now()-last>12||done%16===0){onProgress?.(done,tileCount);await new Promise<void>(resolve=>setTimeout(resolve,0));last=performance.now();}
 }
 signal?.throwIfAborted();onProgress?.(tileCount,tileCount);
 return {parts,faces,step,size};
}

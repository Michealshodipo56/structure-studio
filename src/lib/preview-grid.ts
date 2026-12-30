// A bounded, local preview representation. Unlike native export, the grid may
// coarsen cells to fit memory. Every occupied overview cell comes from saved data.
import {loadTerrain,type TerrainSubchunk} from "./leveldb";
import {selectionProblem} from "./map-selection";
import {MAX_SELECTION,unpackSubchunk,type Bounds,type WorldDimension,type Column as ColumnLike} from "./world";
import {isAir,type BlockState,type Structure} from "./structure";
import {blockColor} from "./block-appearance";

export type Vec3=readonly [number,number,number];
export type ShapeBox=readonly [number,number,number,number,number,number];
export type PreviewMaterial={name:string;states:BlockState;color:number;transparent:boolean;shape:readonly ShapeBox[]};
export type PreviewGrid={
 size:Vec3; cells:Vec3; step:number; values:Uint32Array; palette:PreviewMaterial[];
 savedPositions:number; unreadable:number; processed:number; total:number;
};
const MAX_CELLS=524_288;
const FULL:ShapeBox=[0,0,0,1,1,1];
const truthy=(v:BlockState[string]|undefined)=>v===true||v===1||v==="1"||v==="true";
function state(s:BlockState,key:string){return s[key]??s["minecraft:"+key];}
export function blockShape(name:string,states:BlockState):readonly ShapeBox[]{
 const n=name.replace(/^minecraft:/,"");
 const upper=truthy(state(states,"top_slot_bit"))||state(states,"vertical_half")==="top";
 if(/(?:^|_)slab(?:_|$)/.test(n)&&!n.includes("double")&&!truthy(state(states,"double_slab_bit")))return [upper?[0,.5,0,1,1,1]:[0,0,0,1,.5,1]];
 if(/(?:^|_)stairs$/.test(n)){
  const top=truthy(state(states,"upside_down_bit")), y0=top?0:.5,y1=top?.5:1;
  const direction=Number(state(states,"weirdo_direction")??0);
  const rise:ShapeBox=direction===1?[0,y0,0,.5,y1,1]:direction===2?[0,y0,.5,1,y1,1]:direction===3?[0,y0,0,1,y1,.5]:[.5,y0,0,1,y1,1];
  return [top?[0,.5,0,1,1,1]:[0,0,0,1,.5,1],rise];
 }
 if(/carpet$/.test(n))return [[0,0,0,1,1/16,1]];
 if(n==="snow_layer")return [[0,0,0,1,Math.min(1,(Number(state(states,"height")??0)+1)/8),1]];
 if(/(?:^|_)fence$/.test(n)&&!n.includes("gate"))return [[.375,0,.375,.625,1,.625],[0,.35,.4375,1,.5,.5625],[0,.7,.4375,1,.85,.5625],[.4375,.35,0,.5625,.5,1],[.4375,.7,0,.5625,.85,1]];
 if(/(?:glass_pane|iron_bars)$/.test(n))return [[.4375,0,0,.5625,1,1],[0,0,.4375,1,1,.5625]];
 if(/torch$/.test(n))return [[.4375,0,.4375,.5625,.65,.5625]];
 if(/pressure_plate$/.test(n))return [[.0625,0,.0625,.9375,.0625,.9375]];
 return [FULL];
}
export function isFullShape(shape:readonly ShapeBox[]){return shape.length===1&&shape[0].every((v,i)=>v===FULL[i]);}
export function previewMaterial(name:string,states:BlockState,coarse=false):PreviewMaterial{
 return {name,states,color:blockColor(name),transparent:/glass|water|ice|leaves/.test(name),shape:coarse?[FULL]:blockShape(name,states)};
}
function sizeOf(box:Bounds):Vec3{return [box.maxX-box.minX+1,box.maxY-box.minY+1,box.maxZ-box.minZ+1];}
export function previewStep(size:Vec3,minStep=1,maxCells=MAX_CELLS):number{
 let step=Math.max(1,Math.floor(minStep));
 while(Math.ceil(size[0]/step)*Math.ceil(size[1]/step)*Math.ceil(size[2]/step)>maxCells)step*=2;
 return step;
}
function gridFor(size:Vec3,minStep=1){
 if(size.some(n=>!Number.isSafeInteger(n)||n<=0))throw new Error("Invalid preview dimensions");
 const step=previewStep(size,minStep),cells=size.map(n=>Math.ceil(n/step)) as [number,number,number];
 const values=new Uint32Array(cells[0]*cells[1]*cells[2]);
 const palette:PreviewMaterial[]=[previewMaterial("minecraft:air",{},step>1)],ids=new Map<string,number>();
 const heights=step>1?new Float64Array(values.length).fill(-Infinity):null;
 function material(name:string,states:BlockState){
  if(isAir(name))return 0;
  const key=step>1?name:name+"|"+JSON.stringify(Object.entries(states).sort(([a],[b])=>a.localeCompare(b)));
  let index=ids.get(key);if(index===undefined){index=palette.length;ids.set(key,index);palette.push(previewMaterial(name,step>1?{}:states,step>1));}
  return index;
 }
 function index(x:number,y:number,z:number){return (x*cells[1]+y)*cells[2]+z;}
 function put(x:number,y:number,z:number,id:number){
  if(!id)return;
  const i=index(Math.floor(x/step),Math.floor(y/step),Math.floor(z/step));
  if(!heights){values[i]=id;return;}
  // Retain actual uppermost occupied block as the coarse cell's visible color.
  // Never choose a material from unsaved or air cells.
  if(y>heights[i]||(!values[i])){heights[i]=y;values[i]=id;}
 }
 return {step,cells,values,palette,material,put,index};
}
const yieldBrowser=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
/** The number of covered records includes saved air, not just occupied voxels. */
export async function readPreviewGrid(dim:WorldDimension,box:Bounds,signal?:AbortSignal,progress?:(done:number,total:number)=>void,minStep=1,onPartial?:(grid:PreviewGrid)=>void):Promise<PreviewGrid>{
 const issue=selectionProblem(box,dim,true);if(issue)throw new Error(issue);
 const size=sizeOf(box),g=gridFor(size,minStep), records:TerrainSubchunk[]=[];
 let indexed=0;
 for(const col of dim.columns){
  signal?.throwIfAborted();if(++indexed%2048===0)await yieldBrowser();
  if(col.x*16>box.maxX||col.x*16+15<box.minX||col.z*16>box.maxZ||col.z*16+15<box.minZ)continue;
  for(const r of col.records)if(r.y*16<=box.maxY&&r.y*16+15>=box.minY)records.push(r);
 }
 if(!records.length)throw new Error("No saved terrain overlaps this selection.");
 let savedPositions=0,unreadable=0,processed=0,last=performance.now(),published=false;
 for(const r of records){
  signal?.throwIfAborted();
  const ox=r.x*16-box.minX,oy=r.y*16-box.minY,oz=r.z*16-box.minZ;
  const loX=Math.max(0,-ox),hiX=Math.min(15,size[0]-1-ox),loY=Math.max(0,-oy),hiY=Math.min(15,size[1]-1-oy),loZ=Math.max(0,-oz),hiZ=Math.min(15,size[2]-1-oz);
  try{
   const layers=unpackSubchunk(await loadTerrain(r));
   savedPositions+=(hiX-loX+1)*(hiY-loY+1)*(hiZ-loZ+1);
   const palettes=layers.map(l=>l.palette.map(p=>g.material(p.name,p.states)));
   // Uniform slabs are the common case underground. At coarse scale, fill only
   // each intersecting overview cell, not every block in the 16³ slab.
   const uniform=layers.every(l=>l.palette.length===1);
   if(uniform&&g.step>1){
    const id=palettes[0]?.[0]||palettes[1]?.[0]||0;
    if(id)for(let x=Math.floor((ox+loX)/g.step);x<=Math.floor((ox+hiX)/g.step);x++)
      for(let y=Math.floor((oy+loY)/g.step);y<=Math.floor((oy+hiY)/g.step);y++)
        for(let z=Math.floor((oz+loZ)/g.step);z<=Math.floor((oz+hiZ)/g.step);z++)
          g.put(Math.max(ox+loX,x*g.step),Math.min(oy+hiY,(y+1)*g.step-1),Math.max(oz+loZ,z*g.step),id);
   }else for(let x=loX;x<=hiX;x++)for(let z=loZ;z<=hiZ;z++)for(let y=loY;y<=hiY;y++){
    const i=(x*16+z)*16+y,id=(layers[0]&&palettes[0][layers[0].indices[i]])||(layers[1]&&palettes[1][layers[1].indices[i]])||0;
    if(id)g.put(ox+x,oy+y,oz+z,id);
   }
  }catch(e){signal?.throwIfAborted();unreadable++;}
  processed++;
  // Publish one bounded snapshot early, then continue reading the remaining
  // records. This lets a long checkout show real but explicitly incomplete
  // terrain instead of freezing behind a blank canvas.
  if(onPartial&&!published&&records.length>128&&processed>=64&&savedPositions>0){published=true;onPartial({size,cells:g.cells,step:g.step,values:g.values.slice(),palette:[...g.palette],savedPositions,unreadable,processed,total:records.length});}
  if(performance.now()-last>12||processed%64===0){progress?.(processed,records.length);await yieldBrowser();last=performance.now();}
 }
 signal?.throwIfAborted();progress?.(records.length,records.length);
 if(!savedPositions)throw new Error("The selected terrain is unreadable.");
 return {size,cells:g.cells,step:g.step,values:g.values,palette:g.palette,savedPositions,unreadable,processed,total:records.length};
}
export async function structurePreviewGrid(structure:Structure,low:number,high:number,signal?:AbortSignal,minStep=1):Promise<PreviewGrid>{
 const size:Vec3=[structure.size[0],high-low+1,structure.size[2]],g=gridFor(size,minStep);
 let last=performance.now(),processed=0,savedPositions=0;
 // Prefer the primary material; only show a secondary layer in a saved air cell.
 for(const layer of [0,1])for(const b of structure.blocks){
  if(b.layer!==layer||b.y<low||b.y>high)continue;
  if(layer===0)savedPositions++;if(isAir(b.name))continue;
  const x=b.x,y=b.y-low,z=b.z,i=g.index(Math.floor(x/g.step),Math.floor(y/g.step),Math.floor(z/g.step));
  if(layer===1&&g.values[i])continue;
  g.put(x,y,z,g.material(b.name,b.states));
  if(++processed%4096===0&&performance.now()-last>10){signal?.throwIfAborted();await yieldBrowser();last=performance.now();}
 }
 signal?.throwIfAborted();
 return {size,cells:g.cells,step:g.step,values:g.values,palette:g.palette,savedPositions,unreadable:0,processed,total:structure.blocks.length};
}
/** Native exports use exact saved positions, independent of preview resolution.
 * Build an export plan from saved slabs; no arbitrary count cutoff. */
export async function regionExportSections(dim:WorldDimension,box:Bounds,signal?:AbortSignal,progress?:(done:number,total:number)=>void):Promise<Bounds[]>{
 const issue=selectionProblem(box,dim,true);if(issue)throw new Error(issue);
 const [w,h,d]=sizeOf(box),parts=new Map<string,Bounds>();
 const overlaps=(c:{x:number;z:number})=>c.x*16<=box.maxX&&c.x*16+15>=box.minX&&c.z*16<=box.maxZ&&c.z*16+15>=box.minZ;
 const saved:ColumnLike[]=[];let scanned=0;
 for(const c of dim.columns){signal?.throwIfAborted();if(overlaps(c))saved.push(c);if(++scanned%1024===0){progress?.(scanned,dim.columns.length);await yieldBrowser();}}
 if(w<=64&&h<=256&&d<=64&&w*h*d<=MAX_SELECTION)return saved.some(c=>c.records.some(r=>r.y*16<=box.maxY&&r.y*16+15>=box.minY))?[box]:[];
 let completed=0;
 for(const c of saved){
  signal?.throwIfAborted();if(++completed%128===0){progress?.(completed,saved.length);await yieldBrowser();}
  const left=Math.max(box.minX,c.x*16),right=Math.min(box.maxX,c.x*16+15),front=Math.max(box.minZ,c.z*16),back=Math.min(box.maxZ,c.z*16+15);
  for(const r of c.records){
   const bottom=Math.max(box.minY,r.y*16),top=Math.min(box.maxY,r.y*16+15);if(bottom>top)continue;
   for(let x=Math.floor((left-box.minX)/64);x<=Math.floor((right-box.minX)/64);x++)
    for(let z=Math.floor((front-box.minZ)/64);z<=Math.floor((back-box.minZ)/64);z++)
     for(let y=Math.floor((bottom-box.minY)/128);y<=Math.floor((top-box.minY)/128);y++){
      const k=x+"/"+z+"/"+y;if(parts.has(k))continue;
      const minX=box.minX+x*64,minY=box.minY+y*128,minZ=box.minZ+z*64;
      parts.set(k,{minX,minY,minZ,maxX:Math.min(box.maxX,minX+63),maxY:Math.min(box.maxY,minY+127),maxZ:Math.min(box.maxZ,minZ+63)});
     }
  }
 }
 signal?.throwIfAborted();progress?.(saved.length,saved.length);
 return [...parts.values()].sort((a,b)=>a.minX-b.minX||a.minZ-b.minZ||a.minY-b.minY);
}
export function croppedSection(section:Bounds,low:number,high:number):Bounds|null{
 const minY=Math.max(section.minY,low),maxY=Math.min(section.maxY,high);
 return minY<=maxY?{...section,minY,maxY}:null;
}

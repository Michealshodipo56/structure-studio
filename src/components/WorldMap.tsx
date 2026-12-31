"use client";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import type {PointerEvent,KeyboardEvent} from "react";
import {loadColumnSurface,releaseColumnSurface,type Bounds,type WorldDimension,type Column} from "@/lib/world";
import {selectionBounds,type MapPoint} from "@/lib/map-selection";
import {cachedOverview,loadColumnOverview,OVERVIEW_RESOLUTION,type OverviewTile} from "@/lib/terrain-overview";
import {ENGINE_VERSION,terrainAvailability,planProgressiveTerrain,type TerrainTile} from "@/lib/seed-terrain";
import {parseLevelDat,MAX_METADATA_SIZE,type WorldMetadata} from "@/lib/world-metadata";
import {inspectChunk,inspectionMessages,type ChunkInspection} from "@/lib/chunk-inspection";
import {generatedSelectionDimension} from "@/lib/generated-blocks";
import {SeedOverview,seedOverviewVersion,SEED_WORLD_BORDER} from "@/lib/seed-overview";
import {GeneratedAtlas} from "@/lib/generated-atlas";

type Point={x:number;y:number};type View={x:number;z:number;scale:number};type Size={w:number;h:number};
type Gesture={kind:'pan';point:Point;view:View}|{kind:'select';start:Point;anchor:MapPoint;editing:boolean}|{kind:'pinch';distance:number;center:Point;view:View};
const dist=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y),mid=(a:Point,b:Point)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const fit=(dim:WorldDimension,s:Size):View=>({x:(dim.bounds.minX+dim.bounds.maxX+1)/2,z:(dim.bounds.minZ+dim.bounds.maxZ+1)/2,scale:Math.max(.0001,Math.min(24,(s.w-70)/(dim.bounds.maxX-dim.bounds.minX+1),(s.h-70)/(dim.bounds.maxZ-dim.bounds.minZ+1)))});
// A fit-to-world view is useful for orientation, but opening a huge world at
// fit scale makes even a city a few pixels wide. Start at the densest saved district.
function openingView(dim:WorldDimension,s:Size,seedMap=false):View{
 const whole=fit(dim,s);if(seedMap&&dim.columns.length<16)return {...whole,scale:Math.min(1.5,Math.max(.7,s.w/900))};if(whole.scale>=1.5||!dim.columns.length)return whole;
 const groups=new Map<string,{x:number;z:number;count:number}>();
 for(const c of dim.columns){const x=Math.floor(c.x/16),z=Math.floor(c.z/16),key=x+'/'+z,g=groups.get(key);if(g)g.count++;else groups.set(key,{x,z,count:1});}
 let best:{x:number;z:number;count:number}|undefined;for(const g of groups.values())if(!best||g.count>best.count)best=g;
 const x=(best!.x*16+8)*16,z=(best!.z*16+8)*16;
 let closest=dim.columns[0],distance=Infinity;for(const c of dim.columns){const d=(c.x*16+8-x)**2+(c.z*16+8-z)**2;if(d<distance){closest=c;distance=d;}}
 return {x:closest.x*16+8,z:closest.z*16+8,scale:Math.max(1.5,Math.min(3,s.w/500))};
}
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n));
// Keep the generated preview for this imported world while switching to 3D
// and back. Weak keys discard the atlas when the imported world is released.
const atlases=new WeakMap<WorldDimension,{seed:string|undefined;atlas:GeneratedAtlas}>();
function atlasFor(dimension:WorldDimension,seed:string|undefined){
 const previous=atlases.get(dimension);if(previous&&previous.seed===seed)return previous.atlas;
 previous?.atlas.clear();const atlas=new GeneratedAtlas();atlases.set(dimension,{seed,atlas});return atlas;
}
export default function WorldMap({metadata,dimension,box,selected,onBox,onClear,children,generate,onGenerateChange,onMetadata,paused=false}:{metadata?:WorldMetadata;paused?:boolean;generate:boolean;onGenerateChange:(enabled:boolean)=>void;onMetadata:(metadata:WorldMetadata)=>void;dimension:WorldDimension;box:Bounds;selected:boolean;onBox:(box:Bounds)=>void;onClear:()=>void;children?:React.ReactNode}){
 const cv=useRef<HTMLCanvasElement>(null),stage=useRef<HTMLDivElement>(null),terrain=useRef<HTMLCanvasElement>(null);
 const [size,setSize]=useState<Size>({w:800,h:520}),[view,setView]=useState(()=>openingView(dimension,{w:800,h:520},generate&&seedOverviewVersion(metadata,dimension.id)!==null));
 const [anchor,setAnchor]=useState<MapPoint|null>(null),[hover,setHover]=useState<MapPoint|null>(null),[cursor,setCursor]=useState<MapPoint|null>(null),[mode,setMode]=useState<'select'|'pan'|'inspect'>('select');
 const overview=useRef(new Map<string,{x:number;z:number;canvas:HTMLCanvasElement}>());
 const overviewGroups=useMemo(()=>{const groups=new Map<string,{x:number;z:number;columns:Column[]}>();for(const c of dimension.columns){const x=Math.floor(c.x/32),z=Math.floor(c.z/32),key=x+"/"+z;let group=groups.get(key);if(!group){group={x,z,columns:[]};groups.set(key,group);}group.columns.push(c);}return groups;},[dimension]);
 const firstResize=useRef(true),tiles=useRef(new Map<string,{canvas:HTMLCanvasElement;drawn:Set<Column>}>()),surfaces=useRef(new Map<Column,true>()),gesture=useRef<Gesture|null>(null),pointers=useRef(new Map<number,Point>()),suppressTap=useRef(false),liveView=useRef(view);
 const cursorFrame=useRef<number|null>(null),latestCursor=useRef<MapPoint|null>(null),pendingView=useRef<number|null>(null),[version,setVersion]=useState(0),[loading,setLoading]=useState(0);
 const scheduleView=useCallback((update:(v:View)=>View)=>{const next=update(liveView.current);liveView.current={...next,x:clamp(next.x,-SEED_WORLD_BORDER,SEED_WORLD_BORDER),z:clamp(next.z,-SEED_WORLD_BORDER,SEED_WORLD_BORDER)};if(pendingView.current===null)pendingView.current=window.setTimeout(()=>{pendingView.current=null;setView(liveView.current);},16);},[]);

 const columns=useMemo(()=>new Map(dimension.columns.map(c=>[c.x+'/'+c.z,c])),[dimension]);
 const evidence=useMemo(()=>new Map((dimension.evidence??[]).map(e=>[e.x+"/"+e.z,e])),[dimension]);
 const [inspection,setInspection]=useState<ChunkInspection|null>(null),[inspectPoint,setInspectPoint]=useState<MapPoint|null>(null),[inspectBusy,setInspectBusy]=useState(false),[copied,setCopied]=useState(false);
 const inspectSequence=useRef(0);
 useEffect(()=>{inspectSequence.current++;setInspection(null);setInspectPoint(null);setInspectBusy(false);setCopied(false);return()=>{inspectSequence.current++;};},[dimension]);
 async function inspectAt(point:MapPoint){
  const seq=++inspectSequence.current,x=Math.floor(point.x/16),z=Math.floor(point.z/16),key=x+"/"+z;
  setInspectPoint({x:x*16,z:z*16});setInspectBusy(true);setInspection(null);setCopied(false);
  const report=await inspectChunk(dimension.id,x,z,columns.get(key),evidence.get(key));
  if(seq===inspectSequence.current){setInspection(report);setInspectBusy(false);}
 }
 function downloadInspection(){if(!inspection)return;const url=URL.createObjectURL(new Blob([JSON.stringify(inspection,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="studio-chunk-"+inspection.chunkX+"-"+inspection.chunkZ+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 const [generationAvailable,setGenerationAvailable]=useState<boolean|null>(null),[generationStatus,setGenerationStatus]=useState(""),[generationRetry,setGenerationRetry]=useState(0),[metadataError,setMetadataError]=useState("");
 const generated=useMemo(()=>atlasFor(dimension,metadata?.seed),[dimension,metadata?.seed]),[generatedVersion,setGeneratedVersion]=useState(0);
 const generationMetadata=metadata,availability=terrainAvailability(generationMetadata,dimension.id),levelPicker=useRef<HTMLInputElement>(null);
 const overviewVersion=seedOverviewVersion(metadata,dimension.id),seedRaster=useRef<SeedOverview|null>(null);
 const [seedState,setSeedState]=useState<"loading"|"ready"|"error"|"off">("off");
 useEffect(()=>{
  if(!generate||overviewVersion===null||!metadata?.seed){setSeedState("off");return;}
  try{setSeedState("loading");const renderer=new SeedOverview(metadata.seed,overviewVersion,dimension.id,state=>{setSeedState(state);setVersion(v=>v+1);});seedRaster.current=renderer;
   return()=>{renderer.dispose();if(seedRaster.current===renderer)seedRaster.current=null;};
  }catch{setSeedState("error");}
 },[generate,metadata?.seed,overviewVersion,dimension.id]);
 useEffect(()=>{if(!paused)seedRaster.current?.request(view,size);},[paused,view,size,generate,metadata?.seed,overviewVersion,dimension.id]);
 const selectDimension=useMemo(()=>generatedSelectionDimension(dimension,metadata,generate),[dimension,metadata,generate]),b=selectDimension.bounds;
 const viewport=useRef({view,size,changed:Date.now()});
 useEffect(()=>{viewport.current={view,size,changed:Date.now()};},[view,size]);
 useEffect(()=>{let active=true;setGenerationAvailable(null);fetch("/api/terrain",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(r=>{if(active)setGenerationAvailable(r?.enabled===true);}).catch(()=>{if(active)setGenerationAvailable(false);});return()=>{active=false;};},[generationRetry]);
 useEffect(()=>{setGenerationStatus("");setMetadataError("");setGeneratedVersion(v=>v+1);},[dimension,metadata]);
 useEffect(()=>{if(paused||!generate||!availability.available||generationAvailable!==true||!generationMetadata?.seed)return;
  const controller=new AbortController(),seed=generationMetadata.seed;
  let wake:ReturnType<typeof setTimeout>|undefined;
  const pause=(ms:number)=>new Promise<void>(resolve=>{if(controller.signal.aborted){resolve();return;}const stop=()=>{clearTimeout(wake);resolve();};controller.signal.addEventListener("abort",stop,{once:true});wake=setTimeout(()=>{controller.signal.removeEventListener("abort",stop);resolve();},ms);});
  let failures=0;
  const run=async()=>{
   while(!controller.signal.aborted){
    if(Date.now()-viewport.current.changed<600||!stage.current?.clientWidth||!stage.current.clientHeight){await pause(400);continue;}
    const vp=viewport.current,plan=planProgressiveTerrain({...vp.view,width:vp.size.w,height:vp.size.h},(x,z)=>columns.has(x+"/"+z),(x,z,n)=>generated.has(x,z,n));
    if(overviewVersion!==null&&seedState!=="error"&&(vp.view.scale<4||plan.tooWide||plan.remaining>96)){
     setGenerationStatus("Local seed overview · zoom in for native block detail.");await pause(900);continue;
    }
    if(plan.tooWide){setGenerationStatus("Zoom in to generate terrain in smaller visible areas.");await pause(700);continue;}
    const next=plan.batches[0];if(!next){setGenerationStatus("Visible missing terrain filled from seed.");await pause(700);continue;}
    setGenerationStatus((plan.refining?"Refining terrain detail · ":"Generating missing terrain · ")+plan.remaining.toLocaleString()+" visible chunks remaining");
    try{
     const response=await fetch("/api/terrain",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({seed,version:ENGINE_VERSION,dimension:dimension.id,...next}),signal:controller.signal});
     const data=await response.json();
     if(controller.signal.aborted)return;
     if(response.status===429){setGenerationStatus("Generator cooling down · resumes automatically");await pause(Math.max(5000,Math.min(60000,(Number(response.headers.get("Retry-After"))||15)*1000)));continue;}
     if(!response.ok)throw Error(data.error||"Generator unavailable.");
     if(data.source!=="bedrock-seed"||data.version!==ENGINE_VERSION||!Array.isArray(data.tiles)||data.tiles.length!==next.w*next.d)throw Error("Incomplete generated terrain.");
     for(const t of data.tiles as TerrainTile[])if(!columns.has(t.x+"/"+t.z))generated.add(t,dimension.id);
     failures=0;setGeneratedVersion(v=>v+1);
    }catch(e){if(controller.signal.aborted)return;failures++;setGenerationStatus((e instanceof Error?e.message:"Terrain generation failed.")+(failures<2?" Retrying shortly.":" Use Retry to resume."));if(failures>=2)return;await pause(15000);}
   }
  };
  void run();return()=>{controller.abort();clearTimeout(wake);};
 },[generate,availability.available,generationAvailable,generationMetadata,columns,generationRetry,generated,paused,overviewVersion,seedState]);
 async function readLocalLevel(file:File){try{if(file.size>MAX_METADATA_SIZE)throw Error("level.dat is too large.");const result=parseLevelDat(new Uint8Array(await file.arrayBuffer()));if(!result.seed)throw Error("No readable seed in level.dat.");onMetadata(result);onGenerateChange(true);setMetadataError("");}catch(e){setMetadataError(e instanceof Error?e.message:"Could not read level.dat");}}

 useEffect(()=>{for(const p of tiles.current.values())p.canvas.width=p.canvas.height=1;tiles.current.clear();surfaces.current.clear();for(const p of overview.current.values())p.canvas.width=p.canvas.height=1;overview.current.clear();setAnchor(null);setHover(null);firstResize.current=true;scheduleView(()=>openingView(dimension,size,generate&&overviewVersion!==null));return()=>{if(pendingView.current!==null){clearTimeout(pendingView.current);pendingView.current=null;}};},[dimension]);
 useEffect(()=>{const el=stage.current;if(!el)return;const ro=new ResizeObserver(([entry])=>{if(entry.contentRect.width<1||entry.contentRect.height<1){queueRef.current={items:[],at:0,detail:false};return;}const next={w:Math.round(entry.contentRect.width),h:Math.round(entry.contentRect.height)};setSize(next);if(firstResize.current){firstResize.current=false;scheduleView(()=>openingView(dimension,next,generate&&overviewVersion!==null));}});ro.observe(el);return()=>ro.disconnect();},[dimension,scheduleView]);
 const scaleBounds=useCallback((s:Size)=>[generate&&overviewVersion!==null?Math.max(1e-8,Math.min(s.w,s.h)/(2*SEED_WORLD_BORDER)):Math.max(.000025,fit(dimension,s).scale/4),160] as const,[dimension,generate,overviewVersion]);
 const zoom=useCallback((factor:number,point?:Point)=>{scheduleView(v=>{const [min,max]=scaleBounds(size),scale=clamp(v.scale*factor,min,max);const p=point??{x:size.w/2,y:size.h/2};return {x:v.x+(p.x-size.w/2)*(1/v.scale-1/scale),z:v.z+(p.y-size.h/2)*(1/v.scale-1/scale),scale};});},[size,scaleBounds,scheduleView]);
 useEffect(()=>{const el=cv.current;if(!el)return;const wheel=(e:WheelEvent)=>{e.preventDefault();const r=el.getBoundingClientRect(),factor=e.deltaMode===1?16:e.deltaMode===2?size.h:1;
  if(e.ctrlKey||e.metaKey)zoom(Math.exp(-e.deltaY*factor*.002),{x:e.clientX-r.left,y:e.clientY-r.top});
  else scheduleView(v=>({...v,x:v.x+(e.shiftKey&&!e.deltaX?e.deltaY:e.deltaX)*factor/v.scale,z:v.z+(e.shiftKey?0:e.deltaY)*factor/v.scale}));
 };el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[zoom,size,scheduleView]);
 function nameAt(x:number,z:number){const c=columns.get(Math.floor(x/16)+"/"+Math.floor(z/16));return c?.names?.[((x%16+16)%16)*16+((z%16+16)%16)];}
 function heightAt(x:number,z:number){const c=columns.get(Math.floor(x/16)+'/'+Math.floor(z/16));const h=c?.heights[((x%16+16)%16)*16+((z%16+16)%16)];return h===undefined||h===-32768?null:h;}
 // Reuse a small number of texture-atlas canvases. Hundreds of independent
 // canvases can exhaust the compositor even when each tile is tiny.
 function tile(c:Column,detail:boolean){
  const pixels=detail?8:1,n=16*pixels,group=detail?4:16,gx=Math.floor(c.x/group),gz=Math.floor(c.z/group),key=(detail?'d/':'b/')+gx+'/'+gz;
  const sx=(c.x-gx*group)*n,sy=(c.z-gz*group)*n;
  let page=tiles.current.get(key);
  if(!page){
   const canvas=document.createElement('canvas');canvas.width=canvas.height=n*group;page={canvas,drawn:new Set()};
   // Evict least recently used pages, releasing their backing surfaces.
   if(tiles.current.size>=80){const oldest=tiles.current.keys().next().value!;const prior=tiles.current.get(oldest)!;prior.canvas.width=prior.canvas.height=1;tiles.current.delete(oldest);}
  }else tiles.current.delete(key);
  tiles.current.set(key,page);
  if(page.drawn.has(c))return {canvas:page.canvas,x:gx*group*16,z:gz*group*16,span:group*16};
  const ctx=page.canvas.getContext('2d',{willReadFrequently:true});
  if(ctx){const data=ctx.createImageData(n,n);for(let z=0;z<16;z++)for(let x=0;x<16;x++){const i=x*16+z,color=c.colors[i];if(!color)continue;const h=c.heights[i],neighbor=x&&z?c.heights[(x-1)*16+z-1]:h,relief=clamp(1+(h-(neighbor===-32768?h:neighbor))*.045,.70,1.2),name=c.names?.[i]??'';
   for(let pz=0;pz<pixels;pz++)for(let px=0;px<pixels;px++){const noise=(((Math.imul(x*pixels+px+37,73856093)^Math.imul(z*pixels+pz+11,19349663)^color)>>>0)%19)*.009;let shade=relief*(.93+noise);
    if(detail){if(/planks|wood/.test(name)&&pz%4===0)shade*=.74;else if(/brick/.test(name)&&(pz===0||px===(pz<4?0:4)||pz===4))shade*=.75;else if(/log|stem/.test(name)&&Math.floor(Math.max(Math.abs(px-3.5),Math.abs(pz-3.5)))%2===0)shade*=.82;if(px===0||pz===0)shade*=.95;}
    const at=((z*pixels+pz)*n+x*pixels+px)*4;data.data[at]=(color>>16&255)*shade;data.data[at+1]=(color>>8&255)*shade;data.data[at+2]=(color&255)*shade;data.data[at+3]=255;
   }}ctx.putImageData(data,sx,sy);page.drawn.add(c);}
  return {canvas:page.canvas,x:gx*group*16,z:gz*group*16,span:group*16};
 }
 function screen(p:MapPoint,v=view){return {x:(p.x-v.x)*v.scale+size.w/2,y:(p.z-v.z)*v.scale+size.h/2};}
 function coord(p:Point,v=liveView.current):MapPoint{return{x:clamp(Math.floor((p.x-size.w/2)/v.scale+v.x),b.minX,b.maxX),z:clamp(Math.floor((p.y-size.h/2)/v.scale+v.z),b.minZ,b.maxZ)};}
 const visible=useMemo(()=>{
  const x0=Math.floor((view.x-size.w/(2*view.scale))/16),x1=Math.floor((view.x+size.w/(2*view.scale))/16),z0=Math.floor((view.z-size.h/(2*view.scale))/16),z1=Math.floor((view.z+size.h/(2*view.scale))/16);
  const result:Column[]=[];
  if((x1-x0+1)*(z1-z0+1)<dimension.columns.length){for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){const c=columns.get(x+'/'+z);if(c)result.push(c);}}
  else for(const c of dimension.columns)if(c.x>=x0&&c.x<=x1&&c.z>=z0&&c.z<=z1)result.push(c);
  return result;
 },[dimension,columns,view,size]);
 // Sample saved terrain at distance, exact surface tiles when close. Each
 // camera move replaces the pending queue. Nothing blocks opening the world.
 const detailed=view.scale>=.65&&visible.length<=3600;
 const queueRef=useRef<{items:Column[];at:number;detail:boolean}>({items:[],at:0,detail:false}),running=useRef(false),mounted=useRef(false);
 function overviewColor(t:OverviewTile|undefined,i:number){
  return t?(t.unreadable?0x825644:t.colors[i]||(dimension.id===2?0x211c30:generate&&overviewVersion!==null&&!t.completeSurfaceVolume?0:0x364e40)):generate&&overviewVersion!==null?0:0x52694b;
 }
 function paintOverview(c:Column,t:OverviewTile|undefined,page:{x:number;z:number;canvas:HTMLCanvasElement}){
  const g=page.canvas.getContext("2d",{willReadFrequently:true});if(!g)return;
  const n=OVERVIEW_RESOLUTION,data=g.createImageData(n,n);
  for(let i=0;i<n*n;i++){const color=overviewColor(t,i),at=i*4;data.data[at]=color>>16&255;data.data[at+1]=color>>8&255;data.data[at+2]=color&255;data.data[at+3]=color?255:0;}
  g.putImageData(data,(c.x-page.x*32)*n,(c.z-page.z*32)*n);
 }
 function stampOverview(c:Column){const page=overview.current.get(Math.floor(c.x/32)+"/"+Math.floor(c.z/32));if(page)paintOverview(c,cachedOverview(c),page);}
 useEffect(()=>{for(const p of overview.current.values())p.canvas.width=p.canvas.height=1;overview.current.clear();setVersion(v=>v+1);},[generate,overviewVersion]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;queueRef.current={items:[],at:0,detail:false};};},[]);
 useEffect(()=>{
  const keep=new Set(visible);for(const c of visible)if(c.surfaceState==="ready"){surfaces.current.delete(c);surfaces.current.set(c,true);}
  for(const c of surfaces.current.keys()){if(surfaces.current.size<=4096)break;if(!detailed||!keep.has(c)){cachedOverview(c);releaseColumnSurface(c);surfaces.current.delete(c);}}
  const items=detailed?visible.filter(c=>c.surfaceState==="pending"):visible.filter(c=>!cachedOverview(c));
  // Small close-up queues prioritize the camera. Broad queues retain the DB's
  // traversal order to reuse decoded table blocks rather than random reads.
  if(detailed||items.length<=3600)items.sort((a,b)=>(a.x*16+8-view.x)**2+(a.z*16+8-view.z)**2-((b.x*16+8-view.x)**2+(b.z*16+8-view.z)**2));
  queueRef.current={items,at:0,detail:detailed};setLoading(items.length);
  if(running.current||!items.length)return;
  running.current=true;
  const run=async()=>{try{let lastPaint=0;while(mounted.current&&queueRef.current.at<queueRef.current.items.length){
    const start=performance.now();let count=0;
    while(queueRef.current.at<queueRef.current.items.length&&count<48&&(count===0||performance.now()-start<12)){
      const q=queueRef.current,c=q.items[q.at++];
      if(q.detail){if(c.surfaceState==="pending"){await loadColumnSurface(c);if(!mounted.current)break;surfaces.current.set(c,true);cachedOverview(c);stampOverview(c);}}
      else if(!cachedOverview(c)){await loadColumnOverview(c);if(!mounted.current)break;stampOverview(c);}
      count++;
    }
    if(!mounted.current)break;
    const remaining=queueRef.current.items.length-queueRef.current.at,now=performance.now();
    if(queueRef.current.detail||!remaining||now-lastPaint>=100){setVersion(v=>v+1);setLoading(remaining);lastPaint=now;}
    await new Promise<void>(resolve=>setTimeout(resolve,16));
  }}finally{running.current=false;}};
  void run();
 },[visible,detailed,view.x,view.z]);
 useEffect(()=>{const el=terrain.current,ctx=el?.getContext('2d',{alpha:false,willReadFrequently:true});if(!el||!ctx)return;const dpr=Math.min(1.5,window.devicePixelRatio||1),w=Math.round(size.w*dpr),h=Math.round(size.h*dpr);if(el.width!==w||el.height!==h){el.width=w;el.height=h;}ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle=dimension.id===2?'#211c30':'#172a23';ctx.fillRect(0,0,size.w,size.h);ctx.imageSmoothingEnabled=false;
  if(generate)seedRaster.current?.draw(ctx,view,size);
  const grid=16*view.scale;if(grid>=64){ctx.strokeStyle='#2a3c32';ctx.lineWidth=1;ctx.beginPath();const x0=((size.w/2-view.x*view.scale)%grid+grid)%grid,y0=((size.h/2-view.z*view.scale)%grid+grid)%grid;for(let x=x0;x<size.w;x+=grid){ctx.moveTo(x,0);ctx.lineTo(x,size.h)}for(let y=y0;y<size.h;y+=grid){ctx.moveTo(0,y);ctx.lineTo(size.w,y)}ctx.stroke();}
  const d=16*view.scale;
  if(generate)generated.draw(ctx,view,size);

  // Coarse atlases contain actual sampled block colors, and each page is
  // populated incrementally. Keep a bounded set of pages, never one canvas per chunk.
  if(!detailed){
   const groups=[...overviewGroups.entries()].filter(([,p])=>{const {x:left,y:top}=screen({x:p.x*512,z:p.z*512}),span=512*view.scale;return left+span>=0&&top+span>=0&&left<=size.w&&top<=size.h;});
   if(groups.length<=256){
    for(const [key,group] of groups){
     let p=overview.current.get(key);
     if(!p){const canvas=document.createElement("canvas");canvas.width=canvas.height=32*OVERVIEW_RESOLUTION;p={x:group.x,z:group.z,canvas};
      if(overview.current.size>=256){const oldest=overview.current.keys().next().value!,prior=overview.current.get(oldest)!;prior.canvas.width=prior.canvas.height=1;overview.current.delete(oldest);}
      const g=canvas.getContext("2d",{willReadFrequently:true});if(g){const n=OVERVIEW_RESOLUTION,data=g.createImageData(canvas.width,canvas.height);for(const c of group.columns){const t=cachedOverview(c),sx=(c.x-group.x*32)*n,sy=(c.z-group.z*32)*n;for(let z=0;z<n;z++)for(let x=0;x<n;x++){const color=overviewColor(t,z*n+x),at=((sy+z)*canvas.width+sx+x)*4;data.data[at]=color>>16&255;data.data[at+1]=color>>8&255;data.data[at+2]=color&255;data.data[at+3]=color?255:0;}}g.putImageData(data,0,0);}
     }else overview.current.delete(key);
     overview.current.set(key,p);
     const {x:left,y:top}=screen({x:p.x*512,z:p.z*512}),span=512*view.scale;ctx.drawImage(p.canvas,left,top,span,span);
    }
    return;
   }
   // Sparse worlds can span thousands of atlas pages; show their sampled
   // center colors without allocating a huge sparse texture.
   for(const c of visible){const t=cachedOverview(c),color=t?.colors[10]||t?.colors.find(Boolean)||overviewColor(t,10),{x:left,y:top}=screen({x:c.x*16,z:c.z*16});if(!color)continue;ctx.fillStyle="#"+color.toString(16).padStart(6,"0");ctx.fillRect(Math.floor(left),Math.floor(top),Math.max(1,Math.ceil(d)),Math.max(1,Math.ceil(d)));}
   return;
  }
  const atlasDraws=new Map<HTMLCanvasElement,{x:number;z:number;span:number}>();
  for(const c of visible){const {x:left,y:top}=screen({x:c.x*16,z:c.z*16});
   if(c.surfaceState==="unreadable"||!c.colors.length){if(c.surfaceState!=="unreadable"&&generate&&overviewVersion!==null)continue;ctx.fillStyle=c.surfaceState==='unreadable'?'#825644':'#52694b';ctx.fillRect(Math.floor(left),Math.floor(top),Math.max(1,Math.ceil(d)),Math.max(1,Math.ceil(d)));continue;}
   if(view.scale<.38){const i=c.colors[136]?136:c.colors.findIndex(Boolean);if(i<0){if(generate&&overviewVersion!==null&&dimension.id===0&&!c.completeSurfaceVolume)continue;ctx.fillStyle=dimension.id===2?'#211c30':'#364e40';}else ctx.fillStyle='#'+c.colors[i].toString(16).padStart(6,'0');ctx.fillRect(left,top,Math.max(1,d),Math.max(1,d));}
   else {if(!(generate&&overviewVersion!==null&&dimension.id===0&&!c.completeSurfaceVolume)){ctx.fillStyle=dimension.id===2?"#211c30":"#364e40";ctx.fillRect(left,top,d,d);}const t=tile(c,view.scale>=8);atlasDraws.set(t.canvas,t);}
  }
  // Upload each source page only after its changed pixels are written, then
  // composite it once instead of forcing a GPU flush for each individual chunk.
  for(const [canvas,t] of atlasDraws){if(canvas.width===1)continue;const {x:left,y:top}=screen(t);const span=t.span*view.scale;ctx.drawImage(canvas,left,top,span,span);}
 },[visible,view,size,version,detailed,overviewGroups,generatedVersion,generate,seedState]);
 useEffect(()=>{const el=cv.current,ctx=el?.getContext('2d');if(!el||!ctx)return;
  const dpr=Math.min(1.5,window.devicePixelRatio||1),w=Math.round(size.w*dpr),h=Math.round(size.h*dpr);if(el.width!==w||el.height!==h){el.width=w;el.height=h;}ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,size.w,size.h);
  const pending=anchor&&hover?{minX:Math.min(anchor.x,hover.x),maxX:Math.max(anchor.x,hover.x),minZ:Math.min(anchor.z,hover.z),maxZ:Math.max(anchor.z,hover.z)}:null;const r=pending??(selected?box:null);
  if(r){const {x:left,y:top}=screen({x:r.minX,z:r.minZ}),{x:right,y:bottom}=screen({x:r.maxX+1,z:r.maxZ+1});const w=right-left,h=bottom-top;if(w>0&&h>0){ctx.fillStyle='rgba(245,224,109,.18)';ctx.fillRect(left,top,w,h);ctx.strokeStyle='#ffd365';ctx.lineWidth=2.5;ctx.strokeRect(left,top,w,h);for(const [x,y] of [[left,top],[right,top],[left,bottom],[right,bottom]]){ctx.fillStyle='#233628';ctx.fillRect(x-7,y-7,14,14);ctx.strokeStyle='#fff6cb';ctx.lineWidth=2;ctx.strokeRect(x-6,y-6,12,12);}}}
  if(inspectPoint&&mode==='inspect'){const p=screen(inspectPoint);ctx.strokeStyle='#ffb55c';ctx.lineWidth=2.5;ctx.strokeRect(p.x,p.y,16*view.scale,16*view.scale);}
  if(anchor&&!hover){const p=screen(anchor);ctx.fillStyle='#ffd365';ctx.fillRect(p.x-4,p.y-4,Math.max(8,view.scale),Math.max(8,view.scale));}
 },[dimension,view,size,box,selected,anchor,hover,inspectPoint,mode]);
 function relative(e:PointerEvent<HTMLCanvasElement>){const r=e.currentTarget.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
 function cornerAnchor(p:Point):MapPoint|null {if(!selected)return null;const corners=[{x:box.minX,z:box.minZ},{x:box.maxX+1,z:box.minZ},{x:box.minX,z:box.maxZ+1},{x:box.maxX+1,z:box.maxZ+1}];const i=corners.findIndex(c=>dist(screen(c),p)<14);if(i<0)return null;return[{x:box.maxX,z:box.maxZ},{x:box.minX,z:box.maxZ},{x:box.maxX,z:box.minZ},{x:box.minX,z:box.minZ}][i];}
 function down(e:PointerEvent<HTMLCanvasElement>){if(e.button===2)return;const p=relative(e);pointers.current.set(e.pointerId,p);e.currentTarget.setPointerCapture(e.pointerId);if(pointers.current.size===2){const [a,b]=[...pointers.current.values()];gesture.current={kind:'pinch',distance:Math.max(1,dist(a,b)),center:mid(a,b),view:liveView.current};suppressTap.current=true;setAnchor(null);setHover(null);return;}if(pointers.current.size>2)return;
  suppressTap.current=false;if(mode==='pan'||mode==='inspect'||e.button===1||e.altKey){gesture.current={kind:'pan',point:p,view:liveView.current};return;}
  const hit=cornerAnchor(p),point=coord(p);gesture.current={kind:'select',start:p,anchor:hit??anchor??point,editing:!!hit};if(hit){setAnchor(hit);setHover(point);}}
 function updateCursor(p:MapPoint|null){latestCursor.current=p;if(cursorFrame.current===null)cursorFrame.current=window.setTimeout(()=>{cursorFrame.current=null;setCursor(latestCursor.current);},16);}
 function move(e:PointerEvent<HTMLCanvasElement>){const p=relative(e);updateCursor({x:Math.floor((p.x-size.w/2)/liveView.current.scale+liveView.current.x),z:Math.floor((p.y-size.h/2)/liveView.current.scale+liveView.current.z)});if(pointers.current.has(e.pointerId))pointers.current.set(e.pointerId,p);const g=gesture.current;if(g?.kind==='pinch'&&pointers.current.size>=2){const [a,b]=[...pointers.current.values()],c=mid(a,b),[min,max]=scaleBounds(size),scale=clamp(g.view.scale*dist(a,b)/g.distance,min,max);scheduleView(()=>({scale,x:g.view.x+(g.center.x-size.w/2)/g.view.scale-(c.x-size.w/2)/scale,z:g.view.z+(g.center.y-size.h/2)/g.view.scale-(c.y-size.h/2)/scale}));}else if(g?.kind==='pan'){scheduleView(()=>({...g.view,x:g.view.x+(g.point.x-p.x)/g.view.scale,z:g.view.z+(g.point.y-p.y)/g.view.scale}));}else if(g?.kind==='select'&&(dist(g.start,p)>4||g.editing)){setAnchor(g.anchor);setHover(coord(p));}else if(anchor&&pointers.current.size===0)setHover(coord(p));}
 function up(e:PointerEvent<HTMLCanvasElement>,cancel=false){const g=gesture.current,p=relative(e);pointers.current.delete(e.pointerId);if(g?.kind==='pinch'||suppressTap.current){if(pointers.current.size===0){gesture.current=null;suppressTap.current=false;}return;}gesture.current=null;if(mode==='inspect'&&g?.kind==='pan'&&!cancel&&dist(g.point,p)<5){void inspectAt({x:Math.floor((p.x-size.w/2)/liveView.current.scale+liveView.current.x),z:Math.floor((p.y-size.h/2)/liveView.current.scale+liveView.current.z)});return;}if(cancel){setAnchor(null);setHover(null);return;}if(g?.kind!=='select')return;if(g.editing&&dist(g.start,p)<=4){setAnchor(null);setHover(null);return;}const point=coord(p);if(g.editing||dist(g.start,p)>4||anchor){const next=selectionBounds(selectDimension,g.anchor,point,box);if(selectDimension!==dimension&&!dimension.columns.some(c=>c.x*16<=next.maxX&&c.x*16+15>=next.minX&&c.z*16<=next.maxZ&&c.z*16+15>=next.minZ)){next.minY=dimension.id===2?0:-64;next.maxY=dimension.id===2?255:319;}onBox(next);setAnchor(null);setHover(null);}else{setAnchor(point);setHover(null);}}
 function chooseMode(next:'select'|'pan'|'inspect'){setMode(next);setAnchor(null);setHover(null);if(next!=='inspect'){inspectSequence.current++;setInspection(null);setInspectPoint(null);setInspectBusy(false);}}
 function key(e:KeyboardEvent<HTMLCanvasElement>){const delta=60/view.scale;if(e.key==='Escape'){setAnchor(null);setHover(null);return;}if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-'].includes(e.key)){e.preventDefault();if(e.key==='+'||e.key==='=')zoom(1.4);else if(e.key==='-')zoom(1/1.4);else scheduleView(v=>({...v,x:v.x+(e.key==='ArrowLeft'?-delta:e.key==='ArrowRight'?delta:0),z:v.z+(e.key==='ArrowUp'?-delta:e.key==='ArrowDown'?delta:0)}));}}
 const hoverKey=cursor?Math.floor(cursor.x/16)+'/'+Math.floor(cursor.z/16):null;const hoverCol=hoverKey?columns.get(hoverKey):undefined,hoverEvidence=hoverKey?evidence.get(hoverKey):undefined;
 const h=cursor?heightAt(cursor.x,cursor.z):null,blockName=cursor?nameAt(cursor.x,cursor.z):undefined;
 return <div className="immersive-map" ref={stage}><canvas ref={terrain} className="map-terrain-layer" aria-hidden="true"/><canvas ref={cv} className="map-interaction-layer" tabIndex={0} aria-label="Top-down Minecraft world map. Drag or tap two corners to select a build; two-finger scroll or arrow keys pan, pinch or plus and minus zoom." data-map-mode={mode} onPointerDown={down} onPointerMove={move} onPointerUp={e=>up(e)} onPointerCancel={e=>up(e,true)} onLostPointerCapture={e=>{if(pointers.current.has(e.pointerId))up(e,true);}} onPointerLeave={()=>updateCursor(null)} onKeyDown={key}/>
 <div className="map-hud" data-inspecting={mode==='inspect'}><div className="hud-kicker">Overhead view <span>+X → · +Z ↓</span></div><div className="hud-coordinates">{cursor?`X ${cursor.x} · Y ${h??'—'} · Z ${cursor.z}`:'Move over the map'}</div>{blockName&&<div className="hud-help">{blockName.replace(/^minecraft:/,'').replaceAll('_',' ')}</div>}<div className="hud-help">{mode==='inspect'?'Click a chunk to inspect its original saved records. Drag to pan.':mode==='pan'?'Drag or two-finger scroll to pan.':anchor?'Choose the opposite corner.':selected?'Drag a corner to resize, or select another area.':'Drag a rectangle or tap two opposite corners.'}</div><div className="hud-help">Pinch / Ctrl + wheel to zoom · {view.scale>=.01?view.scale.toFixed(2):Number(view.scale.toPrecision(2))} px/block</div><div className="hud-help">{loading?(detailed?'Loading visible terrain · ':'Coloring saved map · ')+loading.toLocaleString()+' chunks left':!detailed?'Sampled terrain colors · zoom in for block detail':'Seed overview + saved blocks · brown: unreadable'}</div>{cursor&&<div className="hud-help">{hoverCol?hoverCol.surfaceState==="unreadable"?"Unreadable saved chunk":hoverCol.records.length+" saved subchunks"+(hoverCol.surfaceState==="ready"&&h===null&&dimension.id===0&&generate&&!hoverCol.completeSurfaceVolume?" · no saved surface here; seed estimate underneath":""):hoverEvidence?.tags.includes(48)?"Legacy terrain record":hoverEvidence?"No active block records":generate&&generated.has(Math.floor(cursor.x/16),Math.floor(cursor.z/16),4)?"Generated seed preview · no saved blocks":seedState==="ready"?"Seed biome estimate · no saved blocks":"No stored terrain records"}</div>}
 {mode==='inspect'&&<div className="map-generation-help" aria-live="polite">{inspectBusy?<p>Reading original chunk records…</p>:inspection?<><b>Chunk {inspection.chunkX}, {inspection.chunkZ} · {inspection.status.replaceAll("-"," ")}</b><p>{inspectionMessages[inspection.status]}</p><p>{inspection.subchunks.length} active subchunks · {inspection.subchunks.filter(s=>s.state==="unreadable").length} unreadable<br/>Metadata: {inspection.metadata.join(", ")||"None"}{inspection.chunkVersion!==undefined?" · version "+inspection.chunkVersion:""}</p>{inspection.subchunks.find(s=>s.error)?.error&&<p>{inspection.subchunks.find(s=>s.error)?.error}</p>}<button type="button" onClick={downloadInspection}>Download chunk report</button><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(JSON.stringify(inspection,null,2));setCopied(true);}catch{downloadInspection();}}}>{copied?"Copied":"Copy report"}</button></>:<p>Click a dark square to check whether its blocks exist in the imported save. The report contains only chunk coordinates and decoding status.</p>}</div>}
 <div className="map-generation-help" hidden={mode==='inspect'}>
 <input ref={levelPicker} type="file" accept=".dat" hidden onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void readLocalLevel(f);}}/>
 {(availability.available||overviewVersion!==null)?<><button type="button" aria-pressed={generate} disabled={overviewVersion===null&&generationAvailable!==true} onClick={()=>{onGenerateChange(!generate);setGenerationStatus("Preparing visible terrain…");}}>{generate?"Pause / hide generated terrain":"Generate missing terrain"}</button>
 {generate&&overviewVersion!==null&&<div className="hud-help" data-seed-overview={seedState}>{seedState==="ready"?(dimension.id===2?"Continuous End map · estimated islands and void":"Continuous seed map · estimated biomes and elevation"):seedState==="error"?"Local seed map unavailable; native generator fallback":"Preparing local seed map…"}</div>}
 {generationAvailable===null?<div className="hud-help">Checking terrain service…</div>:generationAvailable===false?<><div className="hud-help">Native block-detail engine is unavailable.</div><button type="button" onClick={()=>setGenerationRetry(v=>v+1)}>Retry service</button></>:generate?<><div className="hud-help" role="status">{generationStatus}</div>{generationStatus.includes("Use Retry")&&<button type="button" onClick={()=>setGenerationRetry(v=>v+1)}>Retry generation</button>}</>:<div className="hud-help">{availability.reason} Only your seed and visible coordinates are sent; the world file stays on your device.</div>}
 {generate&&<div className="hud-help">Unexplored areas show the seed overview. Saved columns with no readable surface may show the estimate underneath; it is not exported. Player-built blocks come only from the save.</div>}
 {generate&&availability.approximate&&<div className="hud-help">Vanilla seed preview; custom or older terrain may differ.</div>}</>:<><div className="hud-help">{availability.reason}</div>{(dimension.id===0||dimension.id===2)&&!generationMetadata?.seed&&<button type="button" onClick={()=>levelPicker.current?.click()}>Read world level.dat</button>}</>}
 {metadataError&&<div role="alert" className="hud-help">{metadataError}</div>}
 </div><details className="map-generation-help" hidden={mode==='inspect'}><summary>World information</summary>{generationMetadata?<><p>Seed: {generationMetadata.seed??"Unavailable"}<br/>Bedrock version: {generationMetadata.version?.join(".")??generationMetadata.baseGameVersion??"Unknown"}<br/>Generator: {generationMetadata.generator??"Unknown"}</p><p>{availability.reason}</p><p>The local overview estimates natural terrain continuously, including unvisited regions. Saved blocks and native Bedrock detail take priority. The seed cannot recover missing custom buildings.</p></>:<p>No readable level.dat in this import. Read the original world's level.dat or import its complete folder or .mcworld.</p>}</details></div>
 <div className="map-dock" aria-label="Map tools"><div className="map-dock-controls"><button type="button" aria-pressed={mode==='select'} onClick={()=>chooseMode('select')} title="Select rectangle">▧ <span>Select</span></button><button type="button" aria-pressed={mode==='pan'} onClick={()=>chooseMode('pan')} title="Pan map">✥ <span>Pan</span></button><button type="button" aria-pressed={mode==='inspect'} onClick={()=>chooseMode('inspect')} title="Inspect original saved chunk" aria-label="Inspect chunk">⌕ <span>Inspect</span></button><button aria-label="Zoom out" onClick={()=>zoom(1/1.6)}>−</button><button aria-label="Zoom in" onClick={()=>zoom(1.6)}>+</button><button onClick={()=>{scheduleView(()=>fit(dimension,size));setAnchor(null);setHover(null);}}>Fit</button>{generate&&overviewVersion!==null&&<button type="button" aria-label="Whole world overview" onClick={()=>{scheduleView(()=>({x:0,z:0,scale:Math.min(size.w,size.h)/(2*SEED_WORLD_BORDER)}));setAnchor(null);setHover(null);}}>World</button>}{selected&&<button onClick={()=>{onClear();setAnchor(null);setHover(null);}}>Clear</button>}</div>{children}</div>
 </div>;
}

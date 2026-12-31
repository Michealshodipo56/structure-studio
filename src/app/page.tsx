"use client";

import dynamic from "next/dynamic";
import {useEffect,useMemo,useRef,useState} from "react";
import Image from "next/image";
import type {Bounds,World,WorldDimension} from "@/lib/world";
import {withWorldMetadata} from "@/lib/world-dimensions";
import type {OutputFormat} from "@/lib/converter";
import {nonAir,type Structure} from "@/lib/structure";
import PreviewRecovery,{MapRecovery} from "@/components/PreviewRecovery";
import WorldImportDialog from "@/components/WorldImportDialog";
import {getFolderPicker,prepareArchive,prepareDrop,preparePickedDirectory,type WorldImport} from "@/lib/world-import";
import {selectionProblem,clippedWorldBounds,refineSelectionBounds} from "@/lib/map-selection";
import {generatedSelectionDimension,fillNativeVolume,planNativeVolume} from "@/lib/generated-blocks";
import {terrainAvailability} from "@/lib/seed-terrain";
import {regionExportSections,croppedSection} from "@/lib/preview-grid";
const RegionViewer=dynamic(()=>import("@/components/Viewer").then(m=>m.RegionViewer),{ssr:false,loading:()=> <p className="viewer-loading">Preparing 3D preview…</p>});
const Viewer=dynamic(()=>import("@/components/Viewer"),{ssr:false,loading:()=> <p className="viewer-loading">Preparing 3D preview…</p>});
const WorldMap=dynamic(()=>import("@/components/WorldMap"),{ssr:false,loading:()=> <p className="viewer-loading">Opening world map…</p>});
const MODES=[["world","World Explorer","Import a world and select a build."],["view","Structure Viewer","Inspect every block in interactive 3D."],["convert","Format Converter","Move builds between supported formats."]] as const;
function Icon({kind,className=""}:{kind:"world"|"view"|"convert"|"upload"|"arrow"|"lock"|"folder"|"download"|"settings";className?:string}){
  const shapes={world:<><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15m6-12v15"/><path d="m5.5 12 2-2m10 4 2-2"/></>,view:<><path d="m12 3 9 5-9 5-9-5zM3 8v9l9 5 9-5V8M12 13v9"/><path d="m7.5 5.5 9 5"/></>,convert:<><path d="M5 8h15m-4-4 4 4-4 4M19 16H4m4-4-4 4 4 4"/></>,upload:<><path d="M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5"/></>,arrow:<><path d="M4 12h15m-6-6 6 6-6 6"/></>,lock:<><path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3"/></>,folder:<><path d="M3 6h7l2 3h9v11H3zM3 6V4h7l2 3"/></>,download:<><path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/></>,settings:<><path d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6"/></>};
  return <svg className={className} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">{shapes[kind]}</svg>;
}
type Mode=typeof MODES[number][0];
const fields = [["minX","X start"],["maxX","X end"],["minZ","Z start"],["maxZ","Z end"],["minY","Y bottom"],["maxY","Y top"]] as const;
const dimensionName=(id:number)=>["Overworld","Nether","The End"][id]??"Dimension "+id;
const stringBounds=(b:Bounds)=>Object.fromEntries(fields.map(([k])=>[k,String(b[k])])) as Record<keyof Bounds,string>;
const initialBounds=(dim:WorldDimension)=>{
  const c=dim.columns.find(c=>Number.isFinite(c.topMax))??dim.columns[0], b=dim.bounds;
  if(!c)return {minX:b.minX,maxX:b.minX+15,minZ:b.minZ,maxZ:b.minZ+15,minY:b.minY,maxY:b.maxY};
  const low=Number.isFinite(c.topMin)?c.topMin:b.minY, high=Number.isFinite(c.topMax)?c.topMax:b.maxY;
  return {minX:c.x*16,maxX:c.x*16+15,minZ:c.z*16,maxZ:c.z*16+15,minY:Math.max(b.minY,high-247,low-6),maxY:Math.min(b.maxY,high+8)};
};
const safeStem=(name:string)=>name.replace(/\.[^.]+$/,"").replace(/[^a-z0-9_-]+/gi,"-").replace(/^-+|-+$/g,"").slice(0,80)||"structure";
export default function Home(){
  const [mode,setMode]=useState<Mode>("world");
  const [generateMissing,setGenerateMissing]=useState(true);
  const [world,setWorld]=useState<World|null>(null),[dimension,setDimension]=useState<number>(0),[worldName,setWorldName]=useState("");
  const [coords,setCoords]=useState<ReturnType<typeof stringBounds>|null>(null);
  const [viewerFile,setViewerFile]=useState<{structure:Structure;filename:string}|null>(null),[converterFile,setConverterFile]=useState<{structure:Structure;filename:string}|null>(null);
  const filename=viewerFile?.filename??"";
  const [workspaceOpen,setWorkspaceOpen]=useState(false),[selected,setSelected]=useState(false),[stage,setStage]=useState<"map"|"preview">("map"),[boundsOpen,setBoundsOpen]=useState(false);
  const [nativePreview,setNativePreview]=useState<WorldDimension|null>(null),[nativeCount,setNativeCount]=useState(0),[includeGenerated,setIncludeGenerated]=useState(false),[volumeStatus,setVolumeStatus]=useState(""),[volumeError,setVolumeError]=useState("");
  const [previewBox,setPreviewBox]=useState<Bounds|null>(null),[crop,setCrop]=useState<readonly [number,number]|null>(null),[cameraKey,setCameraKey]=useState(0),[grid,setGrid]=useState(true);
  const [sections,setSections]=useState<Bounds[]>([]),[sectionIndex,setSectionIndex]=useState(0),[detailPart,setDetailPart]=useState(false);
  const manualBounds=useRef(false);
  const [planStatus,setPlanStatus]=useState(""),[planError,setPlanError]=useState("");
  const [error,setError]=useState(""),[busy,setBusy]=useState(""),[notice,setNotice]=useState("");
  const [slice,setSlice]=useState<number|null>(null),[target,setTarget]=useState<OutputFormat>("bedrock");
  const template=useRef<HTMLInputElement>(null);
  const [importOpen,setImportOpen]=useState(false),[candidate,setCandidate]=useState<WorldImport|null>(null),[checking,setChecking]=useState(false),[importError,setImportError]=useState("");
  const importLock=useRef(false),importAbort=useRef<AbortController|null>(null);
  const generatedUrl=useRef<string|null>(null);
  const batchAbort=useRef<AbortController|null>(null);
  const active=world?.dimensions.find(d=>d.id===dimension);
  const selectSource=useMemo(()=>active?generatedSelectionDimension(active,world?.metadata,generateMissing):undefined,[active,world?.metadata,generateMissing]);
  const previewSource=nativePreview??selectSource;
  const exportSource=includeGenerated&&nativePreview?nativePreview:selectSource;
  const box=useMemo(()=>{
    if(!coords||Object.values(coords).some(v=>!/^-?\d+$/.test(v.trim())))return null;
    return Object.fromEntries(fields.map(([k])=>[k,Number(coords[k])])) as Bounds;
  },[coords]);
  const selectedSize=box ? [box.maxX-box.minX+1,box.maxY-box.minY+1,box.maxZ-box.minZ+1] : null;
  const problem=selectSource?selectionProblem(box,selectSource):null;
  const invalid=selectSource?selectionProblem(box,selectSource,true):null;
  const croppedPreview=useMemo(()=>previewBox&&crop?{...previewBox,minY:crop[0],maxY:crop[1]}:null,[previewBox,crop]);
  const sectioned=!!(exportSource&&croppedPreview&&selectionProblem(croppedPreview,exportSource));
  // Cropping a tall selection may bring it back within native single-file size.
  // In that case save the entire cropped build, not unnecessary vertical parts.
  const part=useMemo(()=>croppedPreview&&!sectioned&&sections.length?croppedPreview:crop&&sections[sectionIndex]?croppedSection(sections[sectionIndex],crop[0],crop[1]):null,[sections,sectionIndex,crop,croppedPreview,sectioned]);
  const canSaveFolder=typeof window!=="undefined"&&typeof (window as unknown as {showDirectoryPicker?:unknown}).showDirectoryPicker==="function";
  const immersive=workspaceOpen&&((mode==="world"&&!!world&&!!active&&!!coords)||(mode==="view"&&!!viewerFile));
  useEffect(()=>{if(immersive){window.scrollTo(0,0);}} ,[immersive]);
  useEffect(()=>{if(!immersive||mode!=="world"||stage!=="map"||window.matchMedia("(pointer: coarse)").matches||window.innerWidth<=700)return;const timer=window.setTimeout(()=>{void import("@/components/Viewer").catch(()=>{});},1500);return()=>window.clearTimeout(timer);},[immersive,mode,stage]);
  useEffect(()=>{
    if(stage!=="preview"||!exportSource||!previewBox)return;
    const controller=new AbortController();setPlanStatus("Preparing exact export layout…");setPlanError("");setSections([]);setSectionIndex(0);
    void regionExportSections(exportSource,previewBox,controller.signal,(done,total)=>{if(!controller.signal.aborted)setPlanStatus("Preparing export layout · "+done.toLocaleString()+" / "+total.toLocaleString());}).then(parts=>{
      if(controller.signal.aborted)return;setSections(parts);setPlanStatus("");if(!parts.length)setPlanError("No stored data in the selected export range.");
    }).catch(e=>{if(!controller.signal.aborted){setPlanStatus("");setPlanError(e instanceof Error?e.message:"Export layout unavailable");}});
    return()=>controller.abort();
  },[exportSource,previewBox,stage]);
  useEffect(()=>{
    setNativePreview(null);setNativeCount(0);setIncludeGenerated(false);setVolumeStatus("");setVolumeError("");
    if(stage!=="preview"||!active||!previewBox||!world?.metadata||!generateMissing||!terrainAvailability(world.metadata,active.id).available)return;
    const plan=planNativeVolume(active,previewBox);
    if(plan.tooWide){setVolumeError("Large unexplored selection. Choose up to 64 missing chunks at a time to generate full native 3D blocks. Saved blocks can still be previewed.");return;}
    if(!plan.wanted.size)return;
    const controller=new AbortController();setVolumeStatus("Preparing native Bedrock chunk generation…");
    void fillNativeVolume(active,previewBox,world.metadata,controller.signal,setVolumeStatus).then(result=>{
      if(controller.signal.aborted)return;
      const hasSaved=active.columns.some(c=>c.x*16<=previewBox.maxX&&c.x*16+15>=previewBox.minX&&c.z*16<=previewBox.maxZ&&c.z*16+15>=previewBox.minZ&&c.records.some(r=>r.y*16<=previewBox.maxY&&r.y*16+15>=previewBox.minY));
      setNativePreview({...result.dimension,columns:[...active.columns,...result.columns]});setNativeCount(result.columns.length);setIncludeGenerated(!hasSaved);setVolumeStatus("");
    }).catch(e=>{if(!controller.signal.aborted){setVolumeError(e instanceof Error?e.message:"Native generation failed.");setVolumeStatus("");}});
    return ()=>controller.abort();
  },[active,previewBox,stage,world?.metadata,generateMissing]);
  useEffect(()=>()=>{if(generatedUrl.current)URL.revokeObjectURL(generatedUrl.current);},[]);
  function changeMode(next:Mode){setMode(next);setWorkspaceOpen(next==="world"?!!world:next==="view"?!!viewerFile:false);setError("");setNotice("");setSlice(null);}
  function closeWorkspace(){setWorkspaceOpen(false);setError("");setNotice("");requestAnimationFrame(()=>document.getElementById("studio")?.scrollIntoView({block:"start"}));}
  function selectDim(next:WorldDimension){setSections([]);setDetailPart(false);manualBounds.current=false;setDimension(next.id);setCoords(stringBounds(initialBounds(next)));setPreviewBox(null);setCrop(null);setSelected(false);setStage("map");setSlice(null);setError("");}
  function openImport(){setImportOpen(true);setCandidate(null);setImportError("");}
  function closeImport(){if(importAbort.current){importAbort.current.abort();setImportOpen(false);setCandidate(null);return;}if(importLock.current)return;setImportOpen(false);setCandidate(null);setImportError("");}
  async function prepareWorld(load:()=>Promise<WorldImport>){
    if(importLock.current||busy)return;
    importLock.current=true;setChecking(true);setImportError("");setCandidate(null);
    try{setCandidate(await load());}
    catch(e){if(!(e instanceof Error&&e.name==="AbortError"))setImportError(e instanceof Error?e.message:"This world could not be opened.");}
    finally{setChecking(false);importLock.current=false;}
  }
  function browseFolder(){
    const picker=getFolderPicker();
    if(picker)void prepareWorld(async()=>preparePickedDirectory(await picker({mode:"read"})));
  }
  async function importWorld(generate:boolean){
    if(!candidate||importLock.current||busy)return;
    const controller=new AbortController();importAbort.current=controller;importLock.current=true;setBusy("Opening world…");setImportError("");setError("");setNotice("");
    try{
      const {readWorld}=await import("@/lib/world");
      const parsed=await readWorld(candidate.files,setBusy,true,controller.signal,true);
      controller.signal.throwIfAborted();
      setGenerateMissing(generate);setMode("world");setWorkspaceOpen(true);setWorld(parsed);setWorldName(parsed.metadata?.name??candidate.name);
      selectDim(parsed.dimensions[0]);
      setImportOpen(false);setCandidate(null);
      setNotice("World opened. Select a rectangle on the 2D map, then check out in 3D.");
    }catch(e){if(!controller.signal.aborted)setImportError(e instanceof Error?e.message:"This world could not be opened");}
    finally{setBusy("");importAbort.current=null;importLock.current=false;}
  }
  async function importStructure(file:File){
    if(busy)return;
    setBusy("Reading structure…");setError("");setNotice("");
    try{
      const {openTemplate}=await import("@/lib/converter");
      const parsed=await openTemplate(file);
      if(mode==="convert"){setConverterFile({structure:parsed,filename:file.name});}else{setViewerFile({structure:parsed,filename:file.name});setWorkspaceOpen(true);}setSlice(null);setCameraKey(k=>k+1);
      setNotice("Structure opened. No file was uploaded.");
    }catch(e){setError(e instanceof Error?e.message:"This structure could not be opened");}
    finally{setBusy("");}
  }
  async function preview(){
    if(!active||!selectSource||busy)return;
    if(!box||!selected||invalid){setError(invalid??"Select a build on the map first.");return;}
    setError("");setNotice("");setBusy("Preparing full selection…");
    try{
      const chosen=manualBounds.current?box:await refineSelectionBounds(selectSource,box);
      const hasSaved=active.columns.some(c=>c.x*16<=chosen.maxX&&c.x*16+15>=chosen.minX&&c.z*16<=chosen.maxZ&&c.z*16+15>=chosen.minZ&&c.records.some(r=>r.y*16<=chosen.maxY&&r.y*16+15>=chosen.minY));
      if(!hasSaved){const plan=planNativeVolume(active,chosen);if(selectSource===active||!plan.wanted.size||plan.tooWide)throw new Error(plan.tooWide?"Select a smaller unexplored region for native 3D generation (up to 64 missing chunks).":"No readable saved blocks or generatable unexplored chunks in this selection.");if(!manualBounds.current){chosen.minY=active.id===2?0:-64;chosen.maxY=active.id===2?255:319;}}
      setNativePreview(null);setNativeCount(0);setIncludeGenerated(false);setVolumeStatus("");setVolumeError("");
      setCoords(stringBounds(chosen));setSections([]);setSectionIndex(0);setDetailPart(false);setBoundsOpen(false);
      setPreviewBox({...chosen});setCrop([chosen.minY,chosen.maxY]);setStage("preview");setCameraKey(k=>k+1);setSlice(null);
      setNotice("Selection opened. Saved blocks are preserved; missing natural terrain is generated separately when possible.");
    }catch(e){setError(e instanceof Error?e.message:"This selection could not be previewed");}
    finally{setBusy("");}
  }
  async function download(value:Structure,format:OutputFormat,stem:string){
    if(busy)return;
    setBusy("Preparing download…");setError("");setNotice("");
    try{
      const {convertTemplate,openTemplate}=await import("@/lib/converter");
      const out=await convertTemplate(value,format), name=safeStem(stem)+"."+out.extension;
      const file = new File([out.data],name,{type:out.mime});
      // Re-open using the receiver’s parser before the browser receives a download.
      const checked=await openTemplate(file);
      if(checked.size.some((n,i)=>n!==value.size[i]))throw new Error("Export validation failed: dimensions changed");
      if(format==="bedrock"&&value.origin&&value.origin.some((n,i)=>n!==checked.origin?.[i]))throw new Error("Export validation failed: world origin changed");
      if(generatedUrl.current)URL.revokeObjectURL(generatedUrl.current);
      const url=URL.createObjectURL(file);generatedUrl.current=url;
      const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
      setNotice("Downloaded "+name+".");
    }catch(e){setError(e instanceof Error?e.message:"Export could not be created");}
    finally{setBusy("");}
  }
  const partFilename=(index:number)=>safeStem(worldName)+(includeGenerated?"-seed-generated-selection":"-selection")+(sectioned?"-part-"+(index+1):"");
  function exportLayout(){
    if(!crop||!previewBox)return [];
    return sections.flatMap((s,index)=>{const b=croppedSection(s,crop[0],crop[1]);return b?[{index:index+1,filename:partFilename(index)+".mcstructure",origin:[b.minX,b.minY,b.minZ],size:[b.maxX-b.minX+1,b.maxY-b.minY+1,b.maxZ-b.minZ+1],bounds:b}]:[];});
  }
  function saveLayout(){
    if(!previewBox||!crop)return;
    const manifest={format:"structure-studio-section-layout",selection:clippedWorldBounds(previewBox,crop[0],crop[1]),sections:exportLayout(),generatedTerrainIncluded:includeGenerated,notes:"Each file retains its original world origin. Missing terrain positions leave the destination unchanged. This is a placement plan, not confirmation that each part has been exported."};
    const url=URL.createObjectURL(new Blob([JSON.stringify(manifest,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download=safeStem(worldName)+"-layout.json";document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
  }
  async function saveWorld(){
    if(!exportSource||!previewBox||!crop||busy||!part)return;
    setBusy("Preparing selected part…");setError("");setNotice("");
    try{const {selectWorldStructure}=await import("@/lib/world");const cropped=await selectWorldStructure(exportSource,part);await download(cropped,"bedrock",partFilename(sectionIndex));}catch(e){setError(e instanceof Error?e.message:"Selection could not be saved.");}finally{setBusy("");}
  }
  async function saveAllParts(){
    if(!exportSource||!previewBox||!crop||busy)return;
    const picker=(window as unknown as {showDirectoryPicker?:(options:{mode:"readwrite"})=>Promise<FileSystemDirectoryHandle>}).showDirectoryPicker;
    const planned=exportLayout();if(!picker||!planned.length)return;
    let destination:FileSystemDirectoryHandle;
    try{destination=await picker.call(window,{mode:"readwrite"});}catch(e){if(!(e instanceof DOMException&&e.name==="AbortError"))setError(e instanceof Error?e.message:"Folder access not available");return;}
    const controller=new AbortController();batchAbort.current=controller;setBusy("Preparing export folder…");setError("");setNotice("");
    let complete=0,failed=0;
    const outcomes:{index:number;filename:string;origin:number[];size:number[];bounds:Bounds;status:string;error?:string}[]=planned.map(p=>({...p,status:"pending"}));
    try{
      // Create a fresh subdirectory to avoid overwriting user files. Each part is
      // validated then written and closed before reading the next; no giant ZIP.
      const folder=await destination.getDirectoryHandle(safeStem(worldName)+"-selection-"+Date.now()+"-"+Math.random().toString(36).slice(2,8),{create:true});
      const {selectWorldStructure}=await import("@/lib/world");
      const {convertTemplate,openTemplate}=await import("@/lib/converter");
      for(const entry of outcomes){
        if(controller.signal.aborted)break;
        setBusy("Saving part "+(complete+failed+1)+" of "+outcomes.length+"…");
        try{
          const result=await selectWorldStructure(exportSource,entry.bounds,controller.signal);
          const out=await convertTemplate(result,"bedrock");
          const file=new File([out.data],entry.filename,{type:out.mime});const check=await openTemplate(file);
          if(check.size.some((n,i)=>n!==entry.size[i])||entry.origin.some((n,i)=>n!==check.origin?.[i]))throw new Error("Export dimensions or origin changed");
          controller.signal.throwIfAborted();
          const handle=await folder.getFileHandle(entry.filename,{create:true});
          const writable=await handle.createWritable();try{await writable.write(file);await writable.close();}catch(e){await writable.abort().catch(()=>{});throw e;}
          entry.status="saved";complete++;
        }catch(e){if(controller.signal.aborted)break;entry.status="failed";entry.error=e instanceof Error?e.message:"Export failed";failed++;}
      }
      const manifest=await folder.getFileHandle("layout.json",{create:true});const writer=await manifest.createWritable();
      try{await writer.write(JSON.stringify({format:"structure-studio-section-layout",selection:clippedWorldBounds(previewBox,crop[0],crop[1]),sections:outcomes,cancelled:controller.signal.aborted,generatedTerrainIncluded:includeGenerated,notes:"Place each saved section using its world origin. Missing positions leave destination unchanged."},null,2));await writer.close();}catch(e){await writer.abort().catch(()=>{});throw e;}
      setNotice((controller.signal.aborted?"Export cancelled. ":"")+complete+" / "+outcomes.length+" parts saved to "+folder.name+" with layout.json."+(failed?" "+failed+" failed; see manifest for details.":""));
    }catch(e){setError((e instanceof Error?e.message:"Batch export failed")+(complete?" · "+complete+" parts already saved.":""));}
    finally{batchAbort.current=null;setBusy("");}
  }
  function adjustCrop(which:"bottom"|"top",value:number){if(!crop||!previewBox)return;const low=which==="bottom"?Math.max(previewBox.minY,Math.min(crop[1],value)):crop[0];const high=which==="top"?Math.min(previewBox.maxY,Math.max(crop[0],value)):crop[1];setCrop([low,high]);setNotice("");}
  function backToMap(){setStage("map");setDetailPart(false);setError("");setNotice("");}
  function changeCoord(key:keyof Bounds,value:string){manualBounds.current=true;setSections([]);setDetailPart(false);setCoords(c=>c?{...c,[key]:value}:c);setSelected(true);setPreviewBox(null);setCrop(null);setError("");setNotice("");}
  const [dragging,setDragging]=useState(false);
  function scrollStudio(){document.getElementById("studio")?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});}
  function dropFile(event:React.DragEvent<HTMLElement>){event.preventDefault();setDragging(false);if(busy)return;if(mode==="world"){openImport();void prepareWorld(()=>prepareDrop(event.dataTransfer));}else{const file=event.dataTransfer.files[0];if(file)void importStructure(file);}}
  const dropHandlers={onDragOver:(e:React.DragEvent<HTMLElement>)=>{e.preventDefault();if(!busy)setDragging(true);},onDragLeave:(e:React.DragEvent<HTMLElement>)=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDragging(false);},onDrop:dropFile};
  function onCoordinates(next:Bounds){manualBounds.current=false;setSections([]);setDetailPart(false);setCoords(stringBounds(next));setSelected(true);setPreviewBox(null);setCrop(null);setSlice(null);setError("");setNotice("");}
  const renderPreview=(value:Structure|null,name:string,isWorld:boolean)=>{
   const pendingOnlyGenerated=isWorld&&!!volumeStatus&&!nativePreview&&!!previewBox&&!active?.columns.some(c=>c.x*16<=previewBox.maxX&&c.x*16+15>=previewBox.minX&&c.z*16<=previewBox.maxZ&&c.z*16+15>=previewBox.minZ);
   const sz=isWorld&&previewBox?[previewBox.maxX-previewBox.minX+1,previewBox.maxY-previewBox.minY+1,previewBox.maxZ-previewBox.minZ+1]:value!.size;
   return <div className="editor-3d" aria-label="Interactive 3D structure preview">
    <div className="editor-canvas"><PreviewRecovery onBack={isWorld?backToMap:closeWorkspace} resetKey={cameraKey}>{safe=>pendingOnlyGenerated?<p className="viewer-loading">Generating native Bedrock blocks…</p>:isWorld&&previewSource&&previewBox&&crop?<RegionViewer safeMode={safe} cameraKey={cameraKey} dimension={previewSource} bounds={detailPart&&part&&sectioned?(sections[sectionIndex]??previewBox):previewBox} crop={detailPart&&part?[part.minY,part.maxY]:crop} grid={grid}/>:value&&<Viewer safeMode={safe} cameraKey={cameraKey} structure={value} layer={slice} grid={grid}/>}</PreviewRecovery> <div className="preview-coordinates"><b>{isWorld?"3D checkout":"3D viewer"}</b><span>Drag to rotate · scroll/pinch to zoom · right-drag to pan</span><small>{isWorld&&nativeCount?"Saved blocks + "+nativeCount+" seed-generated chunks":"Exact block positions with approximate surface materials."}</small></div></div>
    <aside className="preview-panel"><div className="preview-heading"><span className="section-kicker"><span className="pixel-dot"/> {isWorld?"Selection height":"Structure details"}</span><h2>{name}</h2></div>
      <div className="preview-stat"><span>Dimensions</span><b>{sz[0]} × {isWorld&&crop?crop[1]-crop[0]+1:sz[1]} × {sz[2]}</b></div>
      {isWorld&&crop&&previewBox?<><div className="height-control"><div className="height-title"><span>Top</span><b>Y {crop[1]}</b></div><div className="height-buttons"><button aria-label="Decrease top" disabled={crop[1]<=crop[0]||!!busy} onClick={()=>adjustCrop("top",crop[1]-1)}>−</button><input aria-label="Top height" type="range" min={crop[0]} max={previewBox.maxY} value={crop[1]} disabled={!!busy} onChange={e=>adjustCrop("top",Number(e.target.value))}/><button aria-label="Increase top" disabled={crop[1]>=previewBox.maxY||!!busy} onClick={()=>adjustCrop("top",crop[1]+1)}>+</button></div></div>
        <div className="height-interval" aria-label="Selected vertical interval"><div className="height-column"><span style={{bottom:`${(crop[0]-previewBox.minY)/sz[1]*100}%`,height:`${(crop[1]-crop[0]+1)/sz[1]*100}%`}}/></div><div><b>{crop[1]-crop[0]+1}</b><small>blocks high</small></div></div>
        <div className="height-control"><div className="height-title"><span>Bottom</span><b>Y {crop[0]}</b></div><div className="height-buttons"><button aria-label="Decrease bottom" disabled={crop[0]<=previewBox.minY||!!busy} onClick={()=>adjustCrop("bottom",crop[0]-1)}>−</button><input aria-label="Bottom height" type="range" min={previewBox.minY} max={crop[1]} value={crop[0]} disabled={!!busy} onChange={e=>adjustCrop("bottom",Number(e.target.value))}/><button aria-label="Increase bottom" disabled={crop[0]>=crop[1]||!!busy} onClick={()=>adjustCrop("bottom",crop[0]+1)}>+</button></div></div><button className="editor-text-button" onClick={()=>setCrop([previewBox.minY,previewBox.maxY])}>Reset full height</button><p className="note">Only these height layers will be saved. To expand beyond this selection, return to the 2D map and edit Y coordinates.</p></>:<><div className="preview-stat"><span>Non-air entries</span><b>{nonAir(value!.blocks).toLocaleString()}</b></div>{value?.origin&&<div className="preview-stat"><span>World origin</span><b>{value!.origin!.join(", ")}</b></div>}<label className="field">Vertical slice<select value={slice??"all"} onChange={e=>setSlice(e.target.value==="all"?null:Number(e.target.value))}><option value="all">All layers</option>{Array.from({length:Math.min(value!.size[1],2048)},(_,i)=><option key={i} value={i}>Y = {i+(value?.origin?.[1]??0)}</option>)}</select></label></>}
      {isWorld&&(volumeStatus||volumeError)&&<p className="note" role="status">{volumeStatus||volumeError}</p>}
      {isWorld&&nativeCount>0&&<div className="region-parts"><h3>Generated natural terrain</h3><p>{nativeCount} previously unstored chunks now contain real Bedrock blocks in this preview. This does not recover missing custom buildings. Older seeds and world settings may differ.</p><label className="field"><span><input type="checkbox" checked={includeGenerated} disabled={!!busy} onChange={e=>{setDetailPart(false);setIncludeGenerated(e.target.checked);}}/> Include generated blocks in exports</span></label><p>Exported files containing generated terrain are labeled seed-generated. Generated entities and block-entity contents are not included.</p></div>}
      {isWorld&&!volumeStatus&&(planStatus||planError)&&<p className="note" role="status">{planError||planStatus}</p>}
      {isWorld&&sectioned&&sections.length>0&&<div className="region-parts"><h3>Exact native export</h3><p>Inspect the whole selection or one exact part. Minecraft's native-size export uses {sections.length.toLocaleString()} {sections.length===1?"part":"parts"} with their saved coordinates.</p><label className="field">Part number<input aria-label="Export part number" type="number" min={1} max={sections.length} value={sectionIndex+1} disabled={!!busy} onChange={e=>{const n=Number(e.target.value);if(Number.isSafeInteger(n)&&n>=1&&n<=sections.length){setSectionIndex(n-1);if(detailPart)setCameraKey(k=>k+1);}}}/></label>
        {part?<code>X {part.minX} · Y {part.minY} · Z {part.minZ}<br/>{part.maxX-part.minX+1} × {part.maxY-part.minY+1} × {part.maxZ-part.minZ+1}</code>:<p>Part is outside the current height crop.</p>}
        <button className="editor-secondary" disabled={!!busy||(!part&&!detailPart)} onClick={()=>{setDetailPart(d=>!d);setCameraKey(k=>k+1);}}>{detailPart?"Show entire selection":"Inspect exact part"}</button>
        <button className="editor-secondary" disabled={!!busy} onClick={saveLayout}>Download layout manifest</button>
        {canSaveFolder&&<button className="editor-secondary" disabled={!!busy} onClick={()=>void saveAllParts()}>Save all parts to folder</button>}
        {!canSaveFolder&&<p>Save each part individually using the download button; the manifest lists their positions.</p>}
        {batchAbort.current&&busy&&<button className="editor-secondary" onClick={()=>batchAbort.current?.abort()}>Cancel batch export</button>}
      </div>}
      <details className="preview-warnings"><summary>Format and export notes {value?.warnings.length? `(${value.warnings.length})`:""}</summary>{value?.warnings.map(w=><p key={w}>{w}</p>)}<p>Preview materials and some block shapes are approximate. Full saved block states, secondary layers and readable block entities remain in native exports; unstored natural terrain is generated only from the native Bedrock engine and labeled separately.</p></details>
    </aside>
    <div className="preview-dock"><div className="preview-view-tools"><button onClick={()=>setCameraKey(k=>k+1)}>Reset view</button><button aria-pressed={grid} onClick={()=>setGrid(g=>!g)}>Grid</button></div>{isWorld?<><button className="editor-secondary" disabled={!!busy} onClick={backToMap}>← 2D map</button><button className="editor-primary" disabled={!!busy||!part||!!planStatus} onClick={()=>void saveWorld()}><Icon kind="download"/> {sectioned?"Save part .mcstructure":"Save .mcstructure"}</button></>:<button className="editor-primary" disabled={!!busy} onClick={()=>{if(value)void download(value,"bedrock",name);}}>Download .mcstructure</button>}</div>
  </div>;};
  return <main className={"shell"+(immersive?" immersive-shell":"")}>
    <div hidden={immersive} className="landing-top">
    <header className="site-header"><a className="brand" href="#top" aria-label="Structure Studio home"><Image src="/studio-emblem.svg" width={48} height={48} alt=""/><span>Structure<span className="brand-accent">Studio</span><small>Minecraft creative toolkit</small></span></a><nav className="header-nav" aria-label="Main navigation"><a href="#top">Home</a><a href="#studio">Tools</a><a href="#workflow">How it works</a></nav><button className="header-cta" disabled={!!busy} onClick={()=>{openImport();}}>Open world <Icon kind="arrow"/></button></header>
    <section className="hero" id="top"><div className="hero-copy"><div className="hero-kicker"><span className="pixel-dot"/> An unofficial toolkit for Minecraft builders</div>
      <h1>Build once.<br/><em>Explore again.</em></h1>
      <p>Bring your favorite builds beyond a single world. Explore Bedrock terrain, select the structures you love, and take them into your next adventure.</p>
      <div className="hero-actions"><button className="button primary-launch" disabled={!!busy} onClick={()=>{openImport();}}>Open your world <Icon kind="arrow"/></button><button className="text-link" onClick={scrollStudio}>Explore the tools <span aria-hidden="true">↓</span></button></div><span className="privacy-line"><Icon kind="lock"/> Your save stays on-device. Native terrain detail sends your seed and requested coordinates to Studio.</span></div>
      <div className="hero-scene" aria-hidden="true"><div className="scene-grid"/><div className="scene-sun"/><div className="voxel-cloud cloud-one"/><div className="voxel-cloud cloud-two"/><span className="scene-cube cube-one"/><span className="scene-cube cube-two"/><Image className="hero-island" src="/voxel-workshop.webp" alt="" width={1250} height={1070} unoptimized priority/><div className="scene-caption"><span className="caption-dot"/> <span><b>Overworld</b><small>Original voxel build</small></span><Icon kind="view"/></div></div>
    </section>
    <section className="studio-intro" id="studio"><div><span className="section-kicker"><span className="pixel-dot"/> Your workshop</span><h2>Craft your <em>next adventure.</em></h2></div><p>Three powerful tools, one workspace. Choose how you want to work with your worlds and builds.</p></section>
    <nav className="modules" aria-label="Studio tools">{MODES.map(([id,label,description])=><button type="button" key={id} className={id===mode?"active":""} aria-pressed={mode===id} disabled={!!busy} onClick={()=>changeMode(id)}><span className={"module-icon module-"+id}><Icon kind={id}/></span><span className="module-copy"><b>{label}</b><small>{description}</small></span><span className="module-arrow"><Icon kind="arrow"/></span></button>)}</nav>
    </div>
    <WorldImportDialog open={importOpen} candidate={candidate} checking={checking} importing={importOpen?busy:""} error={importError} onClose={closeImport} onArchive={file=>void prepareWorld(()=>prepareArchive(file))} onFolder={browseFolder} onDrop={data=>void prepareWorld(()=>prepareDrop(data))} onReset={()=>{setCandidate(null);setImportError("");}} onImport={generate=>void importWorld(generate)}/>
    <input ref={template} type="file" hidden accept=".mcstructure,.nbt,.json" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void importStructure(f);}}/>
    {(busy||notice||error)&&<div className="status-tray">{busy&&<p className="notice" role="status">{busy}</p>}{notice&&<p className="notice" role="status">{notice}</p>}{error&&<p className="notice error" role="alert">{error}</p>}</div>}
    {immersive&&<header className="editor-topbar"><button className="editor-back" aria-label="Back to Studio" disabled={!!busy} onClick={closeWorkspace}>← <span>Studio</span></button><div className="editor-name"><Image src="/studio-emblem.svg" width={30} height={30} alt=""/><span><b>{mode==="world"?worldName:filename}</b><small>{mode==="world"?(stage==="map"?"World Explorer · 2D":"World Explorer · checkout"):"Structure Viewer · 3D"}</small></span></div><div className="editor-header-tools">{mode==="world"&&world&&<label className="editor-dimension"><span>Dimension</span><select aria-label="Dimension" disabled={!!busy||stage==="preview"} value={dimension} onChange={e=>{const found=world.dimensions.find(d=>d.id===Number(e.target.value));if(found)selectDim(found);}}>{world.dimensions.map(d=><option key={d.id} value={d.id}>{dimensionName(d.id)}</option>)}</select></label>}{mode==="world"?<button disabled={!!busy} className="editor-secondary" onClick={openImport}>Open world</button>:<button disabled={!!busy} className="editor-secondary" onClick={()=>template.current?.click()}>Open file</button>}</div></header>}
    {mode==="world"&&!immersive&&<section className={"upload"+(dragging?" dragging":"")} {...dropHandlers}><div className="upload-icon"><Icon kind="world"/></div><h2>{world?"Continue your world":"Open a Bedrock world"}</h2><p>{world?`Your current world (${worldName}) is still open locally. Resume it or import another world.`:"Drop a Bedrock world folder or .mcworld / ZIP archive here, or open the Studio import window. Your save stays on this device."}</p><div className="actions">{world&&<button className="button" disabled={!!busy} onClick={()=>setWorkspaceOpen(true)}>Resume world</button>}<button className="button" disabled={!!busy} onClick={openImport}><Icon kind="upload"/> Import world</button></div><small>Local processing · 2 GiB archive limit · Modern paletted terrain</small></section>}
    {immersive&&mode==="world"&&world&&active&&coords&&<section className="editor-frame"><div className="editor-map-view" hidden={stage!=="map"}>
      <MapRecovery key={dimension+":"+worldName} onBack={closeWorkspace}>{lightweight=><WorldMap lightweight={lightweight} key={dimension} paused={stage!=="map"||!!busy} generate={generateMissing} onGenerateChange={setGenerateMissing} onMetadata={metadata=>setWorld(prior=>prior?withWorldMetadata(prior,metadata):prior)} metadata={world.metadata} dimension={active} box={box??initialBounds(active)} selected={selected} onBox={onCoordinates} onClear={()=>{setSections([]);setDetailPart(false);setSelected(false);setError("");}}>
        <button className="editor-secondary" aria-expanded={boundsOpen} onClick={()=>{setDetailPart(false);setBoundsOpen(x=>!x);}}><Icon kind="settings"/> Bounds</button><button className="editor-primary" disabled={!!busy||!selected||!!invalid} onClick={()=>void preview()}>Checkout <Icon kind="arrow"/></button>
      </WorldMap>}</MapRecovery>
      <div className="selection-hud" data-selected={selected}><b>{selected&&selectedSize&&selectedSize.every(n=>n>0)?selectedSize.join(" × ")+" blocks":"No build selected"}</b><span>{selected&&invalid?invalid:selected&&problem?"Large build · Preview the whole selection in 3D; exact exports use parts.":"Select two opposite corners to frame a build."}</span></div>
      {boundsOpen&&<aside className="bounds-panel"><div className="bounds-top"><h2>Selection bounds</h2><button aria-label="Close bounds" onClick={()=>setBoundsOpen(false)}>×</button></div><p>Coordinates are inclusive. You can set the Y limits before checkout, including the foundation.</p><div className="coords">{fields.map(([k,label])=><label className="field" key={k}>{label}<input type="text" inputMode="text" value={coords[k]} disabled={!!busy} onChange={e=>changeCoord(k,e.currentTarget.value)}/></label>)}</div><button className="editor-secondary" disabled={!!busy} onClick={openImport}>Open another world</button>{world.warnings.map(w=><p className="warning" key={w}>{w}</p>)}</aside>}
    </div>{stage==="preview"&&previewBox&&renderPreview(null,safeStem(worldName)+"-selection",true)}</section>}
    {mode==="view"&&!immersive&&<section className={"upload"+(dragging?" dragging":"")} {...dropHandlers}><div className="upload-icon"><Icon kind="view"/></div><h2>Open a structure</h2><p>Open a Bedrock .mcstructure, a Structure Studio JSON archive, or a basic Java .nbt structure to rotate and inspect it in 3D.</p><div className="actions">{viewerFile&&<button className="button" disabled={!!busy} onClick={()=>setWorkspaceOpen(true)}>Resume 3D viewer</button>}<button className="button" disabled={!!busy} onClick={()=>template.current?.click()}>Select structure file</button></div></section>}
    {immersive&&mode==="view"&&viewerFile&&<section className="editor-frame">{renderPreview(viewerFile.structure,viewerFile.filename,false)}</section>}
    {mode==="convert"&&<section className={"upload converter-panel"+(dragging?" dragging":"")} {...dropHandlers}><div className="upload-icon"><Icon kind="convert"/></div><h2>Convert a structure</h2><p>Open a structure file and choose its target format. Files are processed on your device.</p><div className="converter-flow"><div className="converter-side"><span>Source file</span><b>{converterFile?converterFile.filename:"No file selected"}</b>{converterFile&&<small>{converterFile.structure.size.join(" × ")} blocks · {nonAir(converterFile.structure.blocks).toLocaleString()} non-air entries</small>}<button className="outline" disabled={!!busy} onClick={()=>template.current?.click()}>{converterFile?"Change file":"Select structure file"}</button></div><div className="converter-arrow"><Icon kind="convert"/></div><div className="converter-side"><label className="field">Output format<select aria-label="Output format" value={target} disabled={!!busy} onChange={e=>setTarget(e.target.value as OutputFormat)}><option value="bedrock">Bedrock (.mcstructure)</option><option value="portable">Portable (.json)</option><option value="java">Java basic structure (.nbt)</option></select></label><button className="button" disabled={!!busy||!converterFile} onClick={()=>{if(converterFile)void download(converterFile.structure,target,converterFile.filename);}}>Convert &amp; download</button></div></div><small>Java conversion rejects unsupported blocks, state mappings and entity data instead of silently losing them.</small></section>}
    <div hidden={immersive}>
    <section className="workflow" id="workflow"><div className="workflow-heading"><span className="section-kicker"><span className="pixel-dot"/> From world to build</span><h2>Keep what you create.</h2><p>Explore your own world and take a piece of it with you, without uploading your private save.</p></div><div className="workflow-steps"><article><div className="step-symbol"><Icon kind="world"/></div><b>Explore</b><p>Open your world and pick an area of terrain.</p></article><span className="step-connector" aria-hidden="true"/><article><div className="step-symbol"><Icon kind="view"/></div><b>Inspect</b><p>Rotate your selection and check its blocks and height.</p></article><span className="step-connector" aria-hidden="true"/><article><div className="step-symbol"><Icon kind="convert"/></div><b>Export</b><p>Download a supported structure file for your next world.</p></article></div></section>
    <footer><div className="footer-brand"><Image src="/studio-emblem.svg" width={32} height={32} alt=""/><b>Structure Studio</b></div><span>Unofficial creator tool. Not approved by or associated with Mojang or Microsoft.</span><a href="/seed-map/CUBIOMES-LICENSE.txt" style={{textDecoration:"underline"}}>Seed-map license</a><span><Icon kind="lock"/> Local processing</span></footer>
    </div>
  </main>;
}

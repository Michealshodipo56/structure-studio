"use client";

import dynamic from "next/dynamic";
import {useEffect,useMemo,useRef,useState} from "react";
import Image from "next/image";
import type {Bounds,World,WorldDimension} from "@/lib/world";
import type {OutputFormat} from "@/lib/converter";
import {nonAir,type Structure} from "@/lib/structure";
import WorldImportDialog from "@/components/WorldImportDialog";
import {getFolderPicker,prepareArchive,prepareDrop,preparePickedDirectory,type WorldImport} from "@/lib/world-import";
import {selectionProblem,clippedWorldBounds,refineSelectionBounds,selectionSections} from "@/lib/map-selection";
const Viewer=dynamic(()=>import("@/components/Viewer"),{ssr:false,loading:()=> <p className="viewer-loading">Preparing 3D preview…</p>});
const WorldMap=dynamic(()=>import("@/components/WorldMap"),{ssr:false});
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
  const low=Number.isFinite(c.topMin)?c.topMin:b.minY, high=Number.isFinite(c.topMax)?c.topMax:b.maxY;
  return {minX:c.x*16,maxX:c.x*16+15,minZ:c.z*16,maxZ:c.z*16+15,minY:Math.max(b.minY,high-247,low-6),maxY:Math.min(b.maxY,high+8)};
};
const safeStem=(name:string)=>name.replace(/\.[^.]+$/,"").replace(/[^a-z0-9_-]+/gi,"-").replace(/^-+|-+$/g,"").slice(0,80)||"structure";
export default function Home(){
  const [mode,setMode]=useState<Mode>("world");
  const [world,setWorld]=useState<World|null>(null),[dimension,setDimension]=useState<number>(0),[worldName,setWorldName]=useState("");
  const [coords,setCoords]=useState<ReturnType<typeof stringBounds>|null>(null);
  const [viewerFile,setViewerFile]=useState<{structure:Structure;filename:string}|null>(null),[converterFile,setConverterFile]=useState<{structure:Structure;filename:string}|null>(null);
  const filename=viewerFile?.filename??"";
  const [workspaceOpen,setWorkspaceOpen]=useState(false),[selected,setSelected]=useState(false),[stage,setStage]=useState<"map"|"preview">("map"),[boundsOpen,setBoundsOpen]=useState(false);
  const [previewBox,setPreviewBox]=useState<Bounds|null>(null),[crop,setCrop]=useState<readonly [number,number]|null>(null),[cameraKey,setCameraKey]=useState(0),[grid,setGrid]=useState(true);
  const [worldPreview,setWorldPreview]=useState<Structure|null>(null);
  const [sections,setSections]=useState<Bounds[]>([]),[sectionIndex,setSectionIndex]=useState(0),[sectionChooser,setSectionChooser]=useState(false);
  const manualBounds=useRef(false);
  const [error,setError]=useState(""),[busy,setBusy]=useState(""),[notice,setNotice]=useState("");
  const [slice,setSlice]=useState<number|null>(null),[target,setTarget]=useState<OutputFormat>("bedrock");
  const template=useRef<HTMLInputElement>(null);
  const [importOpen,setImportOpen]=useState(false),[candidate,setCandidate]=useState<WorldImport|null>(null),[checking,setChecking]=useState(false),[importError,setImportError]=useState("");
  const importLock=useRef(false),importAbort=useRef<AbortController|null>(null);
  const generatedUrl=useRef<string|null>(null);
  const active=world?.dimensions.find(d=>d.id===dimension);
  const box=useMemo(()=>{
    if(!coords||Object.values(coords).some(v=>!/^-?\d+$/.test(v.trim())))return null;
    return Object.fromEntries(fields.map(([k])=>[k,Number(coords[k])])) as Bounds;
  },[coords]);
  const selectedSize=box ? [box.maxX-box.minX+1,box.maxY-box.minY+1,box.maxZ-box.minZ+1] : null;
  const problem=active?selectionProblem(box,active):null;
  const invalid=active?selectionProblem(box,active,true):null;
  const immersive=workspaceOpen&&((mode==="world"&&!!world&&!!active&&!!coords)||(mode==="view"&&!!viewerFile));
  useEffect(()=>{if(immersive){window.scrollTo(0,0);}} ,[immersive]);
  useEffect(()=>()=>{if(generatedUrl.current)URL.revokeObjectURL(generatedUrl.current);},[]);
  function changeMode(next:Mode){setMode(next);setWorkspaceOpen(next==="world"?!!world:next==="view"?!!viewerFile:false);setError("");setNotice("");setSlice(null);}
  function closeWorkspace(){setWorkspaceOpen(false);setError("");setNotice("");requestAnimationFrame(()=>document.getElementById("studio")?.scrollIntoView({block:"start"}));}
  function selectDim(next:WorldDimension){setSections([]);setSectionChooser(false);manualBounds.current=false;setDimension(next.id);setCoords(stringBounds(initialBounds(next)));setWorldPreview(null);setPreviewBox(null);setCrop(null);setSelected(false);setStage("map");setSlice(null);setError("");}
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
  async function importWorld(){
    if(!candidate||importLock.current||busy)return;
    const controller=new AbortController();importAbort.current=controller;importLock.current=true;setBusy("Opening world…");setImportError("");setError("");setNotice("");
    try{
      const {readWorld}=await import("@/lib/world");
      const parsed=await readWorld(candidate.files,setBusy,true,controller.signal,true);
      controller.signal.throwIfAborted();
      setMode("world");setWorkspaceOpen(true);setWorld(parsed);setWorldName(candidate.name);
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
  async function preview(part?:Bounds){
    if(!active||busy)return;
    if(!box||!selected||invalid){setError(invalid??"Select a build on the map first.");return;}
    setError("");setWorldPreview(null);setNotice("");setBusy("Preparing selection…");
    try{
      const {selectWorldStructure}=await import("@/lib/world");
      const chosen=part??(manualBounds.current?box:await refineSelectionBounds(active,box));
      if(!part&&selectionProblem(chosen,active)){const pieces=selectionSections(active,chosen);if(!pieces.length)throw new Error("No saved terrain in this selection. Select a saved area.");setCoords(stringBounds(chosen));setSections(pieces);setSectionIndex(0);setBoundsOpen(false);setSectionChooser(true);return;}
      const result=await selectWorldStructure(active,chosen);
      setSectionChooser(false);setWorldPreview(result);setPreviewBox({...chosen});setCrop([chosen.minY,chosen.maxY]);setStage("preview");setCameraKey(k=>k+1);setSlice(null);setNotice(part?"Section "+(sectionIndex+1)+" of "+sections.length+" ready. Adjust height, save it, then return to 2D to choose another section.":"Selection ready. Adjust height if needed, then save your structure.");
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
      if(generatedUrl.current)URL.revokeObjectURL(generatedUrl.current);
      const url=URL.createObjectURL(file);generatedUrl.current=url;
      const a=document.createElement("a");a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
      setNotice("Downloaded "+name+".");
    }catch(e){setError(e instanceof Error?e.message:"Export could not be created");}
    finally{setBusy("");}
  }
  async function saveWorld(){
    if(!active||!previewBox||!crop||busy)return;
    setBusy("Preparing selected layers…");setError("");setNotice("");
    try{const {selectWorldStructure}=await import("@/lib/world");const cropped=await selectWorldStructure(active,clippedWorldBounds(previewBox,crop[0],crop[1]));await download(cropped,"bedrock",safeStem(worldName)+"-selection"+(sections.length?"-part-"+(sectionIndex+1):""));}catch(e){setError(e instanceof Error?e.message:"Selection could not be saved.");}finally{setBusy("");}
  }
  function adjustCrop(which:"bottom"|"top",value:number){if(!crop||!previewBox)return;const low=which==="bottom"?Math.max(previewBox.minY,Math.min(crop[1],value)):crop[0];const high=which==="top"?Math.min(previewBox.maxY,Math.max(crop[0],value)):crop[1];setCrop([low,high]);setNotice("");}
  function backToMap(){setStage("map");if(sections.length)setSectionChooser(true);setError("");setNotice("");}
  function changeCoord(key:keyof Bounds,value:string){manualBounds.current=true;setSections([]);setSectionChooser(false);setCoords(c=>c?{...c,[key]:value}:c);setSelected(true);setWorldPreview(null);setPreviewBox(null);setCrop(null);setError("");setNotice("");}
  const [dragging,setDragging]=useState(false);
  function scrollStudio(){document.getElementById("studio")?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});}
  function dropFile(event:React.DragEvent<HTMLElement>){event.preventDefault();setDragging(false);if(busy)return;if(mode==="world"){openImport();void prepareWorld(()=>prepareDrop(event.dataTransfer));}else{const file=event.dataTransfer.files[0];if(file)void importStructure(file);}}
  const dropHandlers={onDragOver:(e:React.DragEvent<HTMLElement>)=>{e.preventDefault();if(!busy)setDragging(true);},onDragLeave:(e:React.DragEvent<HTMLElement>)=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDragging(false);},onDrop:dropFile};
  function onCoordinates(next:Bounds){manualBounds.current=false;setSections([]);setSectionChooser(false);setCoords(stringBounds(next));setSelected(true);setWorldPreview(null);setPreviewBox(null);setCrop(null);setSlice(null);setError("");setNotice("");}
  const renderPreview=(value:Structure,name:string,isWorld:boolean)=><div className="editor-3d" aria-label="Interactive 3D structure preview">
    <div className="editor-canvas"><Viewer key={cameraKey} structure={value} layer={isWorld?null:slice} range={isWorld&&crop&&previewBox?[crop[0]-previewBox.minY,crop[1]-previewBox.minY]:undefined} grid={grid}/><div className="preview-coordinates"><b>{isWorld?"3D checkout":"3D viewer"}</b><span>Drag to rotate · scroll/pinch to zoom · right-drag to pan</span><small>Original simplified voxel materials, not Minecraft textures.</small></div></div>
    <aside className="preview-panel"><div className="preview-heading"><span className="section-kicker"><span className="pixel-dot"/> {isWorld?"Selection height":"Structure details"}</span><h2>{name}</h2></div>
      <div className="preview-stat"><span>Dimensions</span><b>{value.size[0]} × {isWorld&&crop?crop[1]-crop[0]+1:value.size[1]} × {value.size[2]}</b></div>
      {isWorld&&crop&&previewBox?<><div className="height-control"><div className="height-title"><span>Top</span><b>Y {crop[1]}</b></div><div className="height-buttons"><button aria-label="Decrease top" disabled={crop[1]<=crop[0]||!!busy} onClick={()=>adjustCrop("top",crop[1]-1)}>−</button><input aria-label="Top height" type="range" min={crop[0]} max={previewBox.maxY} value={crop[1]} disabled={!!busy} onChange={e=>adjustCrop("top",Number(e.target.value))}/><button aria-label="Increase top" disabled={crop[1]>=previewBox.maxY||!!busy} onClick={()=>adjustCrop("top",crop[1]+1)}>+</button></div></div>
        <div className="height-interval" aria-label="Selected vertical interval"><div className="height-column"><span style={{bottom:`${(crop[0]-previewBox.minY)/value.size[1]*100}%`,height:`${(crop[1]-crop[0]+1)/value.size[1]*100}%`}}/></div><div><b>{crop[1]-crop[0]+1}</b><small>blocks high</small></div></div>
        <div className="height-control"><div className="height-title"><span>Bottom</span><b>Y {crop[0]}</b></div><div className="height-buttons"><button aria-label="Decrease bottom" disabled={crop[0]<=previewBox.minY||!!busy} onClick={()=>adjustCrop("bottom",crop[0]-1)}>−</button><input aria-label="Bottom height" type="range" min={previewBox.minY} max={crop[1]} value={crop[0]} disabled={!!busy} onChange={e=>adjustCrop("bottom",Number(e.target.value))}/><button aria-label="Increase bottom" disabled={crop[0]>=crop[1]||!!busy} onClick={()=>adjustCrop("bottom",crop[0]+1)}>+</button></div></div><button className="editor-text-button" onClick={()=>setCrop([previewBox.minY,previewBox.maxY])}>Reset full height</button><p className="note">Only these visible height layers will be saved. To expand beyond the extracted range, return to 2D and edit the Y coordinates.</p></>:<><div className="preview-stat"><span>Non-air entries</span><b>{nonAir(value.blocks).toLocaleString()}</b></div>{value.origin&&<div className="preview-stat"><span>World origin</span><b>{value.origin.join(", ")}</b></div>}<label className="field">Vertical slice<select value={slice??"all"} onChange={e=>setSlice(e.target.value==="all"?null:Number(e.target.value))}><option value="all">All layers</option>{Array.from({length:Math.min(value.size[1],2048)},(_,i)=><option key={i} value={i}>Y = {i+(value.origin?.[1]??0)}</option>)}</select></label></>}
      <details className="preview-warnings"><summary>Format and export notes {value.warnings.length>0?`(${value.warnings.length})`:""}</summary>{value.warnings.map(w=><p key={w}>{w}</p>)}<p>Preview geometry represents blocks approximately; native download retains supported structure data.</p></details>
    </aside>
    <div className="preview-dock"><div className="preview-view-tools"><button onClick={()=>setCameraKey(k=>k+1)}>Reset view</button><button aria-pressed={grid} onClick={()=>setGrid(g=>!g)}>Grid</button></div>{isWorld?<><button className="editor-secondary" disabled={!!busy} onClick={backToMap}>← 2D map</button><button className="editor-primary" disabled={!!busy} onClick={()=>void saveWorld()}><Icon kind="download"/> Save .mcstructure</button></>:<button className="editor-primary" disabled={!!busy} onClick={()=>void download(value,"bedrock",name)}>Download .mcstructure</button>}</div>
  </div>;
  return <main className={"shell"+(immersive?" immersive-shell":"")}>
    <div hidden={immersive} className="landing-top">
    <header className="site-header"><a className="brand" href="#top" aria-label="Structure Studio home"><Image src="/studio-emblem.svg" width={48} height={48} alt=""/><span>Structure<span className="brand-accent">Studio</span><small>Minecraft creative toolkit</small></span></a><nav className="header-nav" aria-label="Main navigation"><a href="#top">Home</a><a href="#studio">Tools</a><a href="#workflow">How it works</a></nav><button className="header-cta" disabled={!!busy} onClick={()=>{openImport();}}>Open world <Icon kind="arrow"/></button></header>
    <section className="hero" id="top"><div className="hero-copy"><div className="hero-kicker"><span className="pixel-dot"/> A toolkit for Minecraft builders</div>
      <h1>Build once.<br/><em>Explore again.</em></h1>
      <p>Bring your favorite builds beyond a single world. Explore Bedrock terrain, select the structures you love, and take them into your next adventure.</p>
      <div className="hero-actions"><button className="button primary-launch" disabled={!!busy} onClick={()=>{openImport();}}>Open your world <Icon kind="arrow"/></button><button className="text-link" onClick={scrollStudio}>Explore the tools <span aria-hidden="true">↓</span></button></div><span className="privacy-line"><Icon kind="lock"/> Your files never leave your device.</span></div>
      <div className="hero-scene" aria-hidden="true"><div className="scene-grid"/><div className="scene-sun"/><div className="voxel-cloud cloud-one"/><div className="voxel-cloud cloud-two"/><span className="scene-cube cube-one"/><span className="scene-cube cube-two"/><Image className="hero-island" src="/voxel-workshop.webp" alt="" width={1250} height={1070} unoptimized priority/><div className="scene-caption"><span className="caption-dot"/> <span><b>Overworld</b><small>Original voxel build</small></span><Icon kind="view"/></div></div>
    </section>
    <section className="studio-intro" id="studio"><div><span className="section-kicker"><span className="pixel-dot"/> Your workshop</span><h2>Craft your <em>next adventure.</em></h2></div><p>Three powerful tools, one workspace. Choose how you want to work with your worlds and builds.</p></section>
    <nav className="modules" aria-label="Studio tools">{MODES.map(([id,label,description])=><button type="button" key={id} className={id===mode?"active":""} aria-pressed={mode===id} disabled={!!busy} onClick={()=>changeMode(id)}><span className={"module-icon module-"+id}><Icon kind={id}/></span><span className="module-copy"><b>{label}</b><small>{description}</small></span><span className="module-arrow"><Icon kind="arrow"/></span></button>)}</nav>
    </div>
    <WorldImportDialog open={importOpen} candidate={candidate} checking={checking} importing={importOpen?busy:""} error={importError} onClose={closeImport} onArchive={file=>void prepareWorld(()=>prepareArchive(file))} onFolder={browseFolder} onDrop={data=>void prepareWorld(()=>prepareDrop(data))} onReset={()=>{setCandidate(null);setImportError("");}} onImport={()=>void importWorld()}/>
    <input ref={template} type="file" hidden accept=".mcstructure,.nbt,.json" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void importStructure(f);}}/>
    {(busy||notice||error)&&<div className="status-tray">{busy&&<p className="notice" role="status">{busy}</p>}{notice&&<p className="notice" role="status">{notice}</p>}{error&&<p className="notice error" role="alert">{error}</p>}</div>}
    {immersive&&<header className="editor-topbar"><button className="editor-back" aria-label="Back to Studio" disabled={!!busy} onClick={closeWorkspace}>← <span>Studio</span></button><div className="editor-name"><Image src="/studio-emblem.svg" width={30} height={30} alt=""/><span><b>{mode==="world"?worldName:filename}</b><small>{mode==="world"?(stage==="map"?"World Explorer · 2D":"World Explorer · checkout"):"Structure Viewer · 3D"}</small></span></div><div className="editor-header-tools">{mode==="world"&&world&&<label className="editor-dimension"><span>Dimension</span><select aria-label="Dimension" disabled={!!busy||stage==="preview"} value={dimension} onChange={e=>{const found=world.dimensions.find(d=>d.id===Number(e.target.value));if(found)selectDim(found);}}>{world.dimensions.map(d=><option key={d.id} value={d.id}>{dimensionName(d.id)}</option>)}</select></label>}{mode==="world"?<button disabled={!!busy} className="editor-secondary" onClick={openImport}>Open world</button>:<button disabled={!!busy} className="editor-secondary" onClick={()=>template.current?.click()}>Open file</button>}</div></header>}
    {mode==="world"&&!immersive&&<section className={"upload"+(dragging?" dragging":"")} {...dropHandlers}><div className="upload-icon"><Icon kind="world"/></div><h2>{world?"Continue your world":"Open a Bedrock world"}</h2><p>{world?`Your current world (${worldName}) is still open locally. Resume it or import another world.`:"Drop a Bedrock world folder or .mcworld / ZIP archive here, or open the Studio import window. Your save stays on this device."}</p><div className="actions">{world&&<button className="button" disabled={!!busy} onClick={()=>setWorkspaceOpen(true)}>Resume world</button>}<button className="button" disabled={!!busy} onClick={openImport}><Icon kind="upload"/> Import world</button></div><small>Local processing · 2 GiB archive limit · Modern paletted terrain</small></section>}
    {immersive&&mode==="world"&&world&&active&&coords&&<section className="editor-frame"><div className="editor-map-view" hidden={stage!=="map"}>
      <WorldMap key={dimension} dimension={active} box={box??initialBounds(active)} selected={selected} onBox={onCoordinates} onClear={()=>{setSections([]);setSectionChooser(false);setSelected(false);setWorldPreview(null);setError("");}}>
        <button className="editor-secondary" aria-expanded={boundsOpen} onClick={()=>{setSectionChooser(false);setBoundsOpen(x=>!x);}}><Icon kind="settings"/> Bounds</button><button className="editor-primary" disabled={!!busy||!selected||!!invalid} onClick={()=>void preview()}>Checkout <Icon kind="arrow"/></button>
      </WorldMap>
      <div className="selection-hud"><b>{selected&&selectedSize&&selectedSize.every(n=>n>0)?selectedSize.join(" × ")+" blocks":"No build selected"}</b><span>{selected&&invalid?invalid:selected&&problem?"Large build · Checkout will let you preview and export it in sections.":"Select two opposite corners to frame a build."}</span></div>
      {sectionChooser&&sections.length>0&&<aside className="bounds-panel section-chooser" aria-label="Large selection checkout"><div className="bounds-top"><h2>Large build checkout</h2><button aria-label="Close section checkout" onClick={()=>setSectionChooser(false)}>×</button></div><p>This selection contains {sections.length.toLocaleString()} saved sections. Each section fits the supported native export size. Preview and save them individually, using their world coordinates to place them together.</p><label className="field">Section<select value={sectionIndex} onChange={e=>setSectionIndex(Number(e.target.value))}>{sections.map((s,i)=><option key={i} value={i}>Part {i+1} · X {s.minX}, Y {s.minY}, Z {s.minZ}</option>)}</select></label><p>{sections[sectionIndex].maxX-sections[sectionIndex].minX+1} × {sections[sectionIndex].maxY-sections[sectionIndex].minY+1} × {sections[sectionIndex].maxZ-sections[sectionIndex].minZ+1} blocks</p><button className="editor-primary" disabled={!!busy} onClick={()=>void preview(sections[sectionIndex])}>Open section in 3D <Icon kind="arrow"/></button></aside>}
      {boundsOpen&&<aside className="bounds-panel"><div className="bounds-top"><h2>Selection bounds</h2><button aria-label="Close bounds" onClick={()=>setBoundsOpen(false)}>×</button></div><p>Coordinates are inclusive. You can set the Y limits before checkout, including the foundation.</p><div className="coords">{fields.map(([k,label])=><label className="field" key={k}>{label}<input type="text" inputMode="text" value={coords[k]} disabled={!!busy} onChange={e=>changeCoord(k,e.currentTarget.value)}/></label>)}</div><button className="editor-secondary" disabled={!!busy} onClick={openImport}>Open another world</button>{world.warnings.map(w=><p className="warning" key={w}>{w}</p>)}</aside>}
    </div>{stage==="preview"&&worldPreview&&renderPreview(worldPreview,safeStem(worldName)+"-selection",true)}</section>}
    {mode==="view"&&!immersive&&<section className={"upload"+(dragging?" dragging":"")} {...dropHandlers}><div className="upload-icon"><Icon kind="view"/></div><h2>Open a structure</h2><p>Open a Bedrock .mcstructure, a Structure Studio JSON archive, or a basic Java .nbt structure to rotate and inspect it in 3D.</p><div className="actions">{viewerFile&&<button className="button" disabled={!!busy} onClick={()=>setWorkspaceOpen(true)}>Resume 3D viewer</button>}<button className="button" disabled={!!busy} onClick={()=>template.current?.click()}>Select structure file</button></div></section>}
    {immersive&&mode==="view"&&viewerFile&&<section className="editor-frame">{renderPreview(viewerFile.structure,viewerFile.filename,false)}</section>}
    {mode==="convert"&&<section className={"upload converter-panel"+(dragging?" dragging":"")} {...dropHandlers}><div className="upload-icon"><Icon kind="convert"/></div><h2>Convert a structure</h2><p>Open a structure file and choose its target format. Files are processed on your device.</p><div className="converter-flow"><div className="converter-side"><span>Source file</span><b>{converterFile?converterFile.filename:"No file selected"}</b>{converterFile&&<small>{converterFile.structure.size.join(" × ")} blocks · {nonAir(converterFile.structure.blocks).toLocaleString()} non-air entries</small>}<button className="outline" disabled={!!busy} onClick={()=>template.current?.click()}>{converterFile?"Change file":"Select structure file"}</button></div><div className="converter-arrow"><Icon kind="convert"/></div><div className="converter-side"><label className="field">Output format<select aria-label="Output format" value={target} disabled={!!busy} onChange={e=>setTarget(e.target.value as OutputFormat)}><option value="bedrock">Bedrock (.mcstructure)</option><option value="portable">Portable (.json)</option><option value="java">Java basic structure (.nbt)</option></select></label><button className="button" disabled={!!busy||!converterFile} onClick={()=>{if(converterFile)void download(converterFile.structure,target,converterFile.filename);}}>Convert &amp; download</button></div></div><small>Java conversion rejects unsupported blocks, state mappings and entity data instead of silently losing them.</small></section>}
    <div hidden={immersive}>
    <section className="workflow" id="workflow"><div className="workflow-heading"><span className="section-kicker"><span className="pixel-dot"/> From world to build</span><h2>Keep what you create.</h2><p>Explore your own world and take a piece of it with you, without uploading your private save.</p></div><div className="workflow-steps"><article><div className="step-symbol"><Icon kind="world"/></div><b>Explore</b><p>Open your world and pick an area of terrain.</p></article><span className="step-connector" aria-hidden="true"/><article><div className="step-symbol"><Icon kind="view"/></div><b>Inspect</b><p>Rotate your selection and check its blocks and height.</p></article><span className="step-connector" aria-hidden="true"/><article><div className="step-symbol"><Icon kind="convert"/></div><b>Export</b><p>Download a supported structure file for your next world.</p></article></div></section>
    <footer><div className="footer-brand"><Image src="/studio-emblem.svg" width={32} height={32} alt=""/><b>Structure Studio</b></div><span>Independent creator tool. Not affiliated with Mojang or Microsoft.</span><span><Icon kind="lock"/> Local processing</span></footer>
    </div>
  </main>;
}

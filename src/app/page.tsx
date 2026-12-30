"use client";

import dynamic from "next/dynamic";
import {useEffect,useMemo,useRef,useState} from "react";
import Image from "next/image";
import type {Bounds,World,WorldDimension} from "@/lib/world";
import type {OutputFormat} from "@/lib/converter";
import {nonAir,type Structure} from "@/lib/structure";
const Viewer=dynamic(()=>import("@/components/Viewer"),{ssr:false,loading:()=> <p className="viewer-loading">Preparing 3D preview…</p>});
const WorldMap=dynamic(()=>import("@/components/WorldMap"),{ssr:false});
const MODES=[["world","World Explorer","Import a world and select a build."],["view","Structure Viewer","Inspect every block in interactive 3D."],["convert","Format Converter","Move builds between supported formats."]] as const;
function Icon({kind,className=""}:{kind:"world"|"view"|"convert"|"upload"|"arrow"|"lock"|"folder";className?:string}){
  const shapes={world:<><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15m6-12v15"/><path d="m5.5 12 2-2m10 4 2-2"/></>,view:<><path d="m12 3 9 5-9 5-9-5zM3 8v9l9 5 9-5V8M12 13v9"/><path d="m7.5 5.5 9 5"/></>,convert:<><path d="M5 8h15m-4-4 4 4-4 4M19 16H4m4-4-4 4 4 4"/></>,upload:<><path d="M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5"/></>,arrow:<><path d="M4 12h15m-6-6 6 6-6 6"/></>,lock:<><path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3"/></>,folder:<><path d="M3 6h7l2 3h9v11H3zM3 6V4h7l2 3"/></>};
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
  const [structure,setStructure]=useState<Structure|null>(null),[filename,setFilename]=useState("");
  const [worldPreview,setWorldPreview]=useState<Structure|null>(null);
  const [error,setError]=useState(""),[busy,setBusy]=useState(""),[notice,setNotice]=useState("");
  const [slice,setSlice]=useState<number|null>(null),[target,setTarget]=useState<OutputFormat>("bedrock");
  const archive=useRef<HTMLInputElement>(null), folder=useRef<HTMLInputElement>(null), template=useRef<HTMLInputElement>(null);
  const generatedUrl=useRef<string|null>(null);
  const active=world?.dimensions.find(d=>d.id===dimension);
  const box=useMemo(()=>{
    if(!coords||Object.values(coords).some(v=>!/^-?\d+$/.test(v.trim())))return null;
    return Object.fromEntries(fields.map(([k])=>[k,Number(coords[k])])) as Bounds;
  },[coords]);
  const selectedSize=box ? [box.maxX-box.minX+1,box.maxY-box.minY+1,box.maxZ-box.minZ+1] : null;
  useEffect(()=>()=>{if(generatedUrl.current)URL.revokeObjectURL(generatedUrl.current);},[]);
  function changeMode(next:Mode){setMode(next);setError("");setNotice("");setSlice(null);}
  function selectDim(next:WorldDimension){setDimension(next.id);setCoords(stringBounds(initialBounds(next)));setWorldPreview(null);setSlice(null);setError("");}
  async function importWorld(entries:File[], directory:boolean){
    if(!entries.length||busy)return;
    setBusy("Opening world…");setError("");setNotice("");
    try{
      if(!directory&&!/\.(mcworld|zip)$/i.test(entries[0].name))throw new Error("Choose a Bedrock .mcworld or .zip archive");
      const [{archiveFiles,folderFiles},{readWorld}]=await Promise.all([import("@/lib/world-files"),import("@/lib/world")]);
      const parsed=await readWorld(directory?folderFiles(entries):await archiveFiles(entries[0]),setBusy);
      setWorld(parsed);setWorldName(directory ? (entries[0].webkitRelativePath.split("/")[0]||"Bedrock world") : entries[0].name);
      selectDim(parsed.dimensions[0]);
      setNotice("World opened. Select an area, then preview it in 3D.");
    }catch(e){setError(e instanceof Error?e.message:"This world could not be opened");}
    finally{setBusy("");}
  }
  async function importStructure(file:File){
    if(busy)return;
    setBusy("Reading structure…");setError("");setNotice("");
    try{
      const {openTemplate}=await import("@/lib/converter");
      const parsed=await openTemplate(file);
      setStructure(parsed);setFilename(file.name);setSlice(null);
      setNotice("Structure opened. No file was uploaded.");
    }catch(e){setError(e instanceof Error?e.message:"This structure could not be opened");}
    finally{setBusy("");}
  }
  async function preview(){
    if(!active||busy)return;
    if(!box){setError("Enter six integer coordinates.");return;}
    setError("");setWorldPreview(null);setNotice("");setBusy("Preparing selection…");
    try{
      const {selectStructure}=await import("@/lib/world");
      const result=selectStructure(active,box);
      setWorldPreview(result);setSlice(null);setNotice("Selection ready. Review the 3D preview before downloading.");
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
  const [showMap,setShowMap]=useState(true);
  const [dragging,setDragging]=useState(false);
  function scrollStudio(){document.getElementById("studio")?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});}
  function openTool(next:Mode){changeMode(next);scrollStudio();}
  function dropFile(event:React.DragEvent<HTMLElement>){event.preventDefault();setDragging(false);if(busy)return;const file=event.dataTransfer.files[0];if(!file)return;if(mode==="world")void importWorld([file],false);else void importStructure(file);}
  const dropHandlers={onDragOver:(e:React.DragEvent<HTMLElement>)=>{e.preventDefault();if(!busy)setDragging(true);},onDragLeave:(e:React.DragEvent<HTMLElement>)=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDragging(false);},onDrop:dropFile};
  function onCoordinates(next:Bounds){setCoords(stringBounds(next));setWorldPreview(null);setSlice(null);setError("");setNotice("");}
  const body=(value:Structure,name:string,showDownload:boolean)=><section className="workspace" aria-label="3D structure workspace">
    <div className="viewer"><Viewer structure={value} layer={slice}/><div className="viewer-label">COLOR-CODED BLOCK PREVIEW</div></div>
    <aside><div className="aside-head">3D PREVIEW</div><h2>{name}</h2>
      <dl><dt>Dimensions</dt><dd>{value.size.join(" × ")}</dd><dt>Non-air entries</dt><dd>{nonAir(value.blocks).toLocaleString()}</dd>{value.origin&&<><dt>World origin</dt><dd>{value.origin.join(", ")}</dd></>}</dl>
      <label className="field">Vertical slice<select value={slice??"all"} onChange={e=>setSlice(e.target.value==="all"?null:Number(e.target.value))}>
        <option value="all">All layers</option>{Array.from({length:Math.min(value.size[1],2048)},(_,i)=><option key={i} value={i}>Y = {i+(value.origin?.[1]??0)}</option>)}</select></label>
      {showDownload&&<button className="button" disabled={!!busy} onClick={()=>void download(value,"bedrock",name)}>Download .mcstructure</button>}
      {value.warnings.map(w=><p className="warning" key={w}>{w}</p>)}
      <p className="note">Orbit, pan or zoom to inspect the build. Geometry and colors are approximate, not the in-game textures.</p>
    </aside>
  </section>;
  return <main className="shell">
    <header className="site-header"><a className="brand" href="#top" aria-label="Structure Studio home"><Image src="/structure-mark.svg" width={48} height={48} alt=""/><span>Structure<span className="brand-accent">Studio</span><small>Minecraft creative toolkit</small></span></a><nav className="header-nav" aria-label="Main navigation"><a href="#top">Home</a><a href="#studio">Tools</a><a href="#workflow">How it works</a></nav><button className="header-cta" disabled={!!busy} onClick={()=>{openTool("world");archive.current?.click();}}>Open world <Icon kind="arrow"/></button></header>
    <section className="hero" id="top"><div className="hero-copy"><div className="hero-kicker"><span className="pixel-dot"/> A toolkit for Minecraft builders</div>
      <h1>Build once.<br/><em>Explore again.</em></h1>
      <p>Bring your favorite builds beyond a single world. Explore Bedrock terrain, select the structures you love, and take them into your next adventure.</p>
      <div className="hero-actions"><button className="button primary-launch" disabled={!!busy} onClick={()=>{openTool("world");archive.current?.click();}}>Open your world <Icon kind="arrow"/></button><button className="text-link" onClick={scrollStudio}>Explore the tools <span aria-hidden="true">↓</span></button></div><span className="privacy-line"><Icon kind="lock"/> Your files never leave your device.</span></div>
      <div className="hero-scene" aria-hidden="true"><div className="scene-grid"/><div className="scene-sun"/><div className="voxel-cloud cloud-one"/><div className="voxel-cloud cloud-two"/><span className="scene-cube cube-one"/><span className="scene-cube cube-two"/><Image className="hero-island" src="/voxel-workshop.webp" alt="" width={1250} height={1070} unoptimized priority/><div className="scene-caption"><span className="caption-dot"/> <span><b>Overworld</b><small>Original voxel build</small></span><Icon kind="view"/></div></div>
    </section>
    <section className="studio-intro" id="studio"><div><span className="section-kicker"><span className="pixel-dot"/> Your workshop</span><h2>Craft your <em>next adventure.</em></h2></div><p>Three powerful tools, one workspace. Choose how you want to work with your worlds and builds.</p></section>
    <nav className="modules" aria-label="Studio tools">{MODES.map(([id,label,description])=><button type="button" key={id} className={id===mode?"active":""} aria-pressed={mode===id} disabled={!!busy} onClick={()=>changeMode(id)}><span className={"module-icon module-"+id}><Icon kind={id}/></span><span className="module-copy"><b>{label}</b><small>{description}</small></span><span className="module-arrow"><Icon kind="arrow"/></span></button>)}</nav>
    <input ref={archive} type="file" hidden accept=".mcworld,.zip,application/zip" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void importWorld([f],false);}}/>
    <input ref={folder} type="file" hidden multiple {...{webkitdirectory:""}} onChange={e=>{const fs=Array.from(e.currentTarget.files??[]);e.currentTarget.value="";void importWorld(fs,true);}}/>
    <input ref={template} type="file" hidden accept=".mcstructure,.nbt,.json" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void importStructure(f);}}/>
    {busy&&<p className="notice" role="status">{busy}</p>}{notice&&<p className="notice" role="status">{notice}</p>}{error&&<p className="notice error" role="alert">{error}</p>}
    {mode==="world"&& <>
      {!world&&<section className={"upload"+(dragging?" dragging":"")} {...dropHandlers}><div className="upload-icon"><Icon kind="world"/></div><h2>Open a Bedrock world</h2>
        <p>Drop a Minecraft Bedrock .mcworld or ZIP archive here, or open a world folder containing its db directory. On Android, use the archive option if folder access is unavailable.</p>
        <div className="actions"><button className="button" disabled={!!busy} onClick={()=>archive.current?.click()}><Icon kind="upload"/> Open .mcworld / ZIP</button><button className="outline" disabled={!!busy} onClick={()=>folder.current?.click()}><Icon kind="folder"/> Open world folder</button></div>
        <small>Local processing · 96 MiB archive limit · Modern paletted terrain</small></section>}
      {world&&active&&coords&&<section className="world-workspace">
        <div className="world-header"><div><span className="eyebrow">01 · MAP</span><h2>{worldName}</h2></div><div className="actions">
          <label className="field">Dimension<select value={dimension} disabled={!!busy} onChange={e=>{const found=world.dimensions.find(d=>d.id===Number(e.target.value));if(found) selectDim(found);}}>
            {world.dimensions.map(d=><option key={d.id} value={d.id}>{dimensionName(d.id)}</option>)}</select></label>
          <button className="outline" disabled={!!busy} onClick={()=>archive.current?.click()}>Open another archive</button>
          <button className="outline" disabled={!!busy} onClick={()=>folder.current?.click()}>Open another folder</button></div>
        </div>
        {world.warnings.map(w=><p key={w} className="warning">{w}</p>)}
        <button className="outline map-toggle" aria-expanded={showMap} onClick={()=>setShowMap(v=>!v)}>{showMap?"Hide map":"Show map"}</button>
        {showMap&&<WorldMap key={dimension} dimension={active} box={box??initialBounds(active)} onBox={onCoordinates}/>}
        <div className="selection"><div><span className="eyebrow">02 · SELECT</span><h2>Refine the selected area</h2><p>Both ends are included. Set bottom and top for the whole build, including the foundation.</p></div>
          <div className="coords">{fields.map(([k,label])=><label className="field" key={k}>{label}<input type="text" inputMode="text" value={coords[k]} disabled={!!busy} onChange={e=>{const value=e.currentTarget.value;setCoords(c=>c?{...c,[k]:value}:c);setWorldPreview(null);setSlice(null);setError("");setNotice("");}}/></label>)}</div>
          <div className="actions"><button className="button" disabled={!!busy||!box} onClick={()=>void preview()}>Preview selection in 3D</button>{selectedSize&&selectedSize.every(n=>n>0)&&<small>{selectedSize.join(" × ")} blocks</small>}</div>
        </div>
      </section>}
      {worldPreview&&body(worldPreview,safeStem(worldName)+"-selection",true)}
    </>}
    {mode!=="world"&& <>
      <section className={"upload"+(structure?" compact":"")+(dragging?" dragging":"")} {...dropHandlers}><div className="upload-icon"><Icon kind={mode==="view"?"view":"convert"}/></div>
        <h2>{mode==="view"?"Open a structure":"Convert a structure"}</h2>
        <p>Drop or open a Bedrock .mcstructure, a Structure Studio JSON archive, or a basic Java .nbt structure.</p>
        <button className="button" disabled={!!busy} onClick={()=>template.current?.click()}>{structure?"Open another structure":"Select structure file"}</button>
        {mode==="convert"&&structure&&<div className="actions conversion"><label className="field">Output format<select value={target} disabled={!!busy} onChange={e=>setTarget(e.target.value as OutputFormat)}>
          <option value="bedrock">Minecraft Bedrock (.mcstructure)</option><option value="portable">Lossless portable archive (.json)</option><option value="java">Minecraft Java basic structure (.nbt)</option>
        </select></label><button className="button" disabled={!!busy} onClick={()=>void download(structure,target,filename)}>Convert &amp; download</button></div>}
        {mode==="convert"&&<small>Java conversion rejects unsupported blocks, state mappings and entity data instead of silently discarding them.</small>}
      </section>
      {structure&&body(structure,filename,mode==="view")}
    </>}
    <section className="workflow" id="workflow"><div className="workflow-heading"><span className="section-kicker"><span className="pixel-dot"/> From world to build</span><h2>Keep what you create.</h2><p>Explore your own world and take a piece of it with you, without uploading your private save.</p></div><div className="workflow-steps"><article><div className="step-symbol"><Icon kind="world"/></div><b>Explore</b><p>Open your world and pick an area of terrain.</p></article><span className="step-connector" aria-hidden="true"/><article><div className="step-symbol"><Icon kind="view"/></div><b>Inspect</b><p>Rotate your selection and check its blocks and height.</p></article><span className="step-connector" aria-hidden="true"/><article><div className="step-symbol"><Icon kind="convert"/></div><b>Export</b><p>Download a supported structure file for your next world.</p></article></div></section>
    <footer><div className="footer-brand"><Image src="/structure-mark.svg" width={32} height={32} alt=""/><b>Structure Studio</b></div><span>Independent creator tool. Not affiliated with Mojang or Microsoft.</span><span><Icon kind="lock"/> Local processing</span></footer>
  </main>;
}

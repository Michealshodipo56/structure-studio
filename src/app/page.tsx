"use client";

import dynamic from "next/dynamic";
import {useEffect,useMemo,useRef,useState} from "react";
import type {Bounds,World,WorldDimension} from "@/lib/world";
import type {OutputFormat} from "@/lib/converter";
import {nonAir,type Structure} from "@/lib/structure";
const Viewer=dynamic(()=>import("@/components/Viewer"),{ssr:false,loading:()=> <p className="viewer-loading">Preparing 3D preview…</p>});
const WorldMap=dynamic(()=>import("@/components/WorldMap"),{ssr:false});
const MODES=[["world","World Explorer"],["view","Structure Viewer"],["convert","Format Converter"]] as const;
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
    <header><div className="brand"><span className="mark" aria-hidden="true">▦</span><span>STRUCTURE <b>STUDIO</b></span></div><span className="version">BEDROCK TOOLKIT</span></header>
    <section className="hero"><span className="eyebrow">MINECRAFT CREATION TOOLKIT</span>
      <h1>Every build deserves<br/><em>another world.</em></h1>
      <p>Open a Bedrock world, mark an area on the map, and inspect it in 3D before downloading it. Files stay on your device.</p>
    </section>
    <nav className="modules" aria-label="Studio tools">{MODES.map(([id,label],i)=><button type="button" key={id} className={id===mode?"active":""} aria-pressed={mode===id} disabled={!!busy} onClick={()=>changeMode(id)}>{String(i+1).padStart(2,"0")} / {label}</button>)}</nav>
    <input ref={archive} type="file" hidden accept=".mcworld,.zip,application/zip" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void importWorld([f],false);}}/>
    <input ref={folder} type="file" hidden multiple {...{webkitdirectory:""}} onChange={e=>{const fs=Array.from(e.currentTarget.files??[]);e.currentTarget.value="";void importWorld(fs,true);}}/>
    <input ref={template} type="file" hidden accept=".mcstructure,.nbt,.json" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void importStructure(f);}}/>
    {busy&&<p className="notice" role="status">{busy}</p>}{notice&&<p className="notice" role="status">{notice}</p>}{error&&<p className="notice error" role="alert">{error}</p>}
    {mode==="world"&& <>
      {!world&&<section className="upload"><div className="upload-icon" aria-hidden="true">▧</div><h2>Open a Bedrock world</h2>
        <p>Choose a Minecraft Bedrock .mcworld export or a world folder containing its db folder. On Android, choose the .mcworld file if folder access is unavailable.</p>
        <div className="actions"><button className="button" disabled={!!busy} onClick={()=>archive.current?.click()}>Open .mcworld / ZIP</button><button className="outline" disabled={!!busy} onClick={()=>folder.current?.click()}>Open world folder</button></div>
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
      <section className={"upload"+(structure?" compact":"")}>
        <h2>{mode==="view"?"Open a structure":"Convert a structure"}</h2>
        <p>Open a Bedrock .mcstructure, a Structure Studio JSON archive, or a basic Java .nbt structure.</p>
        <button className="button" disabled={!!busy} onClick={()=>template.current?.click()}>{structure?"Open another structure":"Select structure file"}</button>
        {mode==="convert"&&structure&&<div className="actions conversion"><label className="field">Output format<select value={target} disabled={!!busy} onChange={e=>setTarget(e.target.value as OutputFormat)}>
          <option value="bedrock">Minecraft Bedrock (.mcstructure)</option><option value="portable">Lossless portable archive (.json)</option><option value="java">Minecraft Java basic structure (.nbt)</option>
        </select></label><button className="button" disabled={!!busy} onClick={()=>void download(structure,target,filename)}>Convert &amp; download</button></div>}
        {mode==="convert"&&<small>Java conversion rejects unsupported blocks, state mappings and entity data instead of silently discarding them.</small>}
      </section>
      {structure&&body(structure,filename,mode==="view")}
    </>}
    <footer>Built for creators. <span>Files stay on this device.</span></footer>
  </main>;
}

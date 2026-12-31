"use client";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, Grid, PerspectiveCamera } from "@react-three/drei";
import { useEffect,useMemo,useState,useRef } from "react";
import * as THREE from "three";
import type {Structure} from "@/lib/structure";
import type {Bounds,WorldDimension} from "@/lib/world";
import {readPreviewGrid,structurePreviewGrid,type PreviewGrid,type Vec3} from "@/lib/preview-grid";
import {buildPreviewMesh,PreviewBudgetError,type PreviewMesh,type PreviewMeshPart} from "@/lib/preview-mesh";
import {beginPreview,visiblePreview,publishPreview,type PreviewStatus,type PreviewDisplay} from "@/lib/preview-display";

export type HeightRange=readonly [number,number];
type GridSource=(signal:AbortSignal,step:number,progress:(done:number,total:number)=>void,partial:(grid:PreviewGrid)=>void)=>Promise<PreviewGrid>;
function usePreview(source:GridSource,scope:object,offset:number,safeMode=false){
 const [status,setStatus]=useState<PreviewStatus>(()=>beginPreview(undefined,source,scope));
 useEffect(()=>{
  const controller=new AbortController();
  const signal=controller.signal;
  setStatus(previous=>beginPreview(previous,source,scope));
  const update=(patch:Partial<Omit<PreviewStatus,"source"|"scope">>)=>{if(!signal.aborted)setStatus(previous=>publishPreview(previous,source,patch));};
  const snapshot=(grid:PreviewGrid,mesh:PreviewMesh,partial:boolean):PreviewDisplay=>({source,offset,mesh,partial,grid:{...grid,values:new Uint32Array(0),palette:[]}});
  // Debounce sliders; cancel obsolete work when the crop, section or view changes.
  const timer=window.setTimeout(()=>void(async()=>{
   try{
    let step=safeMode?2:1;
    for(;;){
     let finalReading=false;const partialAbort=new AbortController();
     const stopPartial=()=>partialAbort.abort();signal.addEventListener("abort",stopPartial,{once:true});
     let grid:PreviewGrid;
     try{
      grid=await source(signal,step,(done,total)=>update({message:"Reading native terrain · "+done.toLocaleString()+" / "+total.toLocaleString()}),partial=>{
       // Initial loads may display a real, incomplete snapshot. On crop changes,
       // keep the last real mesh steady until the full new mesh is ready.
       void buildPreviewMesh(partial,partialAbort.signal,undefined,safeMode?40_000:100_000).then(mesh=>{
        if(!signal.aborted&&!finalReading&&mesh.faces>0)setStatus(previous=>{
         if(previous.display&&!previous.display.partial)return previous;
         return publishPreview(previous,source,{display:snapshot(partial,mesh,true)});
        });
       }).catch(()=>{/* If the partial mesh is too complex, wait for the full adaptive result. */});
      });
     }finally{finalReading=true;partialAbort.abort();signal.removeEventListener("abort",stopPartial);}
     signal.throwIfAborted();
     update({message:"Building exposed voxel faces…"});
     try{
      const mesh=await buildPreviewMesh(grid,signal,(done,total)=>update({message:"Building voxel faces · "+done.toLocaleString()+" / "+total.toLocaleString()}),safeMode?60_000:undefined);
      signal.throwIfAborted();
      update({message:"",error:undefined,display:snapshot(grid,mesh,false)});
      return;
     }catch(e){if(!(e instanceof PreviewBudgetError))throw e;if(grid.step>=Math.max(...grid.size))throw e;step=grid.step*2;update({message:"Reducing preview resolution to fit device memory; export remains exact."});}
    }
   }catch(e){update({message:"",display:undefined,error:e instanceof Error?e.message:"3D preview failed"});}
  })(),130);
  return ()=>{controller.abort();window.clearTimeout(timer);};
 },[source,scope,offset,safeMode]);
 return visiblePreview(status,source,scope);
}
// Original neutral pixel surface detail, not a copy of Minecraft texture files.
// Faces are tinted from the saved block's actual material; common non-cube
// state geometries are represented in the exact-resolution mesh.
function pixelTexture(){
 const data=new Uint8Array(16*16*4);
 for(let y=0;y<16;y++)for(let x=0;x<16;x++){
  const at=(y*16+x)*4,value=226+((Math.imul(x+37,73856093)^Math.imul(y+19,19349663))>>>0)%30;
  data.set([value,value,value,255],at);
 }
 const t=new THREE.DataTexture(data,16,16,THREE.RGBAFormat);
 t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.NearestFilter;t.minFilter=THREE.NearestMipmapNearestFilter;t.generateMipmaps=true;t.needsUpdate=true;
 return t;
}
function MeshTile({part,material}:{part:PreviewMeshPart;material:THREE.Material}){
 const tile=useMemo(()=>{
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.BufferAttribute(part.position,3));g.setAttribute("normal",new THREE.BufferAttribute(part.normal,3));g.setAttribute("color",new THREE.BufferAttribute(part.color,3));g.setAttribute("uv",new THREE.BufferAttribute(part.uv,2));g.setIndex(new THREE.BufferAttribute(part.index,1));g.computeBoundingBox();const center=g.boundingBox!.getCenter(new THREE.Vector3());g.translate(-center.x,-center.y,-center.z);g.computeBoundingSphere();return {geometry:g,center};
 },[part]);
 useEffect(()=>()=>tile.geometry.dispose(),[tile]);
 return <mesh geometry={tile.geometry} position={tile.center} material={material} frustumCulled/>;
}
function SceneMeshes({mesh,offset}:{mesh:PreviewMesh;offset:number}){
 const materials=useMemo(()=>{
  const texture=pixelTexture();
  const solid=new THREE.MeshLambertMaterial({vertexColors:true,map:texture});
  const translucent=new THREE.MeshLambertMaterial({vertexColors:true,map:texture,transparent:true,opacity:.65,depthWrite:false,side:THREE.DoubleSide});
  return {solid,translucent,texture};
 },[]);
 useEffect(()=>()=>{materials.solid.dispose();materials.translucent.dispose();materials.texture.dispose();},[materials]);
 return <group position={[0,offset,0]}>{mesh.parts.map((p,i)=><MeshTile key={i} part={p} material={p.transparent?materials.translucent:materials.solid}/>)}</group>;
}
function ViewCanvas({status,frame,grid=true,cameraKey=0,safeMode=false}:{status:PreviewStatus;frame:Vec3;grid?:boolean;cameraKey?:number;safeMode?:boolean}){
 const [contextLost,setContextLost]=useState(false);
 const listener=useRef<(()=>void)|null>(null);
 useEffect(()=>()=>listener.current?.(),[]);
 // Context loss itself is an asynchronous native browser event. Surface it
 // in React so the enclosing recovery boundary can preserve the workspace.
 if(contextLost)throw new Error("WebGL context lost");
 const distance=Math.max(...frame)*1.5+5;
 const display=status.display,mesh=display?.mesh,offset=display?.offset??0,size=mesh?.size??frame;
 const showingPrevious=!!display&&display.source!==status.source;
 return <>
 <Canvas key={cameraKey} frameloop="demand" fallback={<p className="viewer-loading">3D needs WebGL. The exact export remains available.</p>} dpr={safeMode?1:[1,1.5]} gl={{antialias:!safeMode,powerPreference:safeMode?"low-power":"high-performance",logarithmicDepthBuffer:!safeMode}} onCreated={({gl})=>{
   listener.current?.();const canvas=gl.domElement;const lost=(event:Event)=>{event.preventDefault();setContextLost(true);};
   canvas.addEventListener("webglcontextlost",lost);listener.current=()=>canvas.removeEventListener("webglcontextlost",lost);
  }} style={{width:"100%",height:"100%"}}>
  <color attach="background" args={["#9ed0ed"]}/><ambientLight intensity={1.3}/><directionalLight position={[12,22,8]} intensity={1.7}/><directionalLight position={[-12,10,-8]} intensity={.5}/>
  <PerspectiveCamera makeDefault position={[distance*.85,distance*.7,distance]} fov={44} near={.1} far={Math.max(2000,distance*10)}/>
  {mesh&&mesh.faces>0&&<SceneMeshes mesh={mesh} offset={offset}/>}
  {grid&&<Grid position={[0,offset-size[1]/2-.05,0]} args={[Math.max(frame[0],20),Math.max(frame[2],20)]} cellSize={Math.max(1,mesh?.step??1)} sectionSize={Math.max(10,(mesh?.step??1)*10)} cellColor="#739eaf" sectionColor="#678d9e" fadeDistance={distance*2.5} infiniteGrid/>}
  <OrbitControls makeDefault enableDamping minDistance={.3} maxDistance={distance*7}/>
 </Canvas>
 <div className="region-preview-status" role="status" aria-live="polite" data-preview-state={status.error?"error":showingPrevious?"updating":status.message?"loading":"ready"}>
  {safeMode&&<b>Safe mode · reduced preview resolution</b>}{status.message&&<><b>{status.message}</b>{showingPrevious?<span>Showing the previous height until the new preview is ready.</span>:!mesh&&<span>Native blocks will appear here when the preview is ready.</span>}</>}
  {status.error&&<b className="region-preview-error">{status.error}</b>}
  {display&&<>{display.partial&&<b>Partial preview · more terrain is loading</b>}<b>{display.grid.step===1?"Block-resolution preview":`Whole-region overview · ${display.grid.step} blocks per voxel`}</b><span>{display.grid.step>1?"Coarse visual detail only; exports retain original blocks.": "Actual native block coordinates; materials and some shapes are approximate."}</span>{display.grid.unreadable>0&&<span>{display.grid.unreadable.toLocaleString()} unreadable saved records omitted from preview.</span>}{!display.partial&&display.grid.savedPositions<display.grid.size[0]*display.grid.size[1]*display.grid.size[2]&&<span>Unstored positions remain empty in this preview.</span>}{!showingPrevious&&!display.partial&&mesh?.faces===0&&<span>No non-air blocks in this height range.</span>}</>}
 </div>
 </>;
}
export default function Viewer({structure,layer,range,grid=true,cameraKey=0,safeMode=false}:{structure:Structure;layer?:number|null;range?:HeightRange;grid?:boolean;cameraKey?:number;safeMode?:boolean}){
 const low=layer!=null?layer:range?.[0]??0,high=layer!=null?layer:range?.[1]??structure.size[1]-1;
 const source=useMemo<GridSource>(()=>(signal,step)=>structurePreviewGrid(structure,low,high,signal,step),[structure,low,high]);
 const status=usePreview(source,structure,(low+high+1-structure.size[1])/2,safeMode);
 return <ViewCanvas status={status} frame={structure.size} grid={grid} cameraKey={cameraKey} safeMode={safeMode}/>;
}
/** Opens the whole selected bounds in 3D directly. Resolution adapts to the
 * region's volume instead of imposing the native single-file size constraint. */
export function RegionViewer({dimension,bounds,crop,grid=true,cameraKey=0,safeMode=false}:{dimension:WorldDimension;bounds:Bounds;crop:HeightRange;grid?:boolean;cameraKey?:number;safeMode?:boolean}){
 const low=crop[0],high=crop[1];
 const scope=useMemo(()=>({dimension,bounds:{...bounds}}),[dimension,bounds.minX,bounds.maxX,bounds.minY,bounds.maxY,bounds.minZ,bounds.maxZ]);
 const source=useMemo<GridSource>(()=>(signal,step,progress,partial)=>readPreviewGrid(scope.dimension,{...scope.bounds,minY:low,maxY:high},signal,progress,step,partial),[scope,low,high]);
 const status=usePreview(source,scope,(low+high-bounds.minY-bounds.maxY)/2,safeMode),frame:Vec3=[bounds.maxX-bounds.minX+1,bounds.maxY-bounds.minY+1,bounds.maxZ-bounds.minZ+1];
 return <ViewCanvas status={status} frame={frame} grid={grid} cameraKey={cameraKey} safeMode={safeMode}/>;
}

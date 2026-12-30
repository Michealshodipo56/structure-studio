"use client";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, Grid, PerspectiveCamera } from "@react-three/drei";
import { useEffect,useMemo,useState } from "react";
import * as THREE from "three";
import type {Structure} from "@/lib/structure";
import type {Bounds,WorldDimension} from "@/lib/world";
import {readPreviewGrid,structurePreviewGrid,type PreviewGrid,type Vec3} from "@/lib/preview-grid";
import {buildPreviewMesh,PreviewBudgetError,type PreviewMesh,type PreviewMeshPart} from "@/lib/preview-mesh";

export type HeightRange=readonly [number,number];
type Status={message:string;grid?:PreviewGrid;mesh?:PreviewMesh;error?:string;partial?:boolean};
type GridSource=(signal:AbortSignal,step:number,progress:(done:number,total:number)=>void,partial:(grid:PreviewGrid)=>void)=>Promise<PreviewGrid>;
function usePreview(source:GridSource){
 const [status,setStatus]=useState<Status>({message:"Preparing saved voxels…"});
 useEffect(()=>{
  const controller=new AbortController();
  const signal=controller.signal;
  setStatus({message:"Preparing saved voxels…"});
  // Debounce sliders; cancel obsolete work when the crop, section or view changes.
  const timer=window.setTimeout(()=>void(async()=>{
   try{
    let step=1;
    for(;;){
     let finalReading=false;const partialAbort=new AbortController();
     const stopPartial=()=>partialAbort.abort();signal.addEventListener("abort",stopPartial,{once:true});
     const grid=await source(signal,step,(done,total)=>{if(!signal.aborted)setStatus(previous=>({...previous,message:"Reading saved terrain · "+done.toLocaleString()+" / "+total.toLocaleString()}));},partial=>{
      // The snapshot has its own copied IDs; the full scan can continue safely.
      // Only one incomplete mesh is attempted per resolution.
      void buildPreviewMesh(partial,partialAbort.signal,undefined,100_000).then(mesh=>{
       if(!signal.aborted&&!finalReading)setStatus(previous=>({...previous,mesh,grid:{...partial,values:new Uint32Array(0),palette:[]},partial:true}));
      }).catch(()=>{/* If the partial mesh is too complex, wait for the full adaptive result. */});
     });
     finalReading=true;partialAbort.abort();signal.removeEventListener("abort",stopPartial);
     signal.throwIfAborted();
     setStatus(previous=>({...previous,message:"Building exposed voxel faces…"}));
     try{
      const mesh=await buildPreviewMesh(grid,signal,(done,total)=>{if(!signal.aborted)setStatus(previous=>({...previous,message:"Building voxel faces · "+done.toLocaleString()+" / "+total.toLocaleString()}));});
      signal.throwIfAborted();
      // Retain only summary data once the mesh is ready; release dense values.
      setStatus({message:"",grid:{...grid,values:new Uint32Array(0),palette:[]},mesh});
      return;
     }catch(e){if(!(e instanceof PreviewBudgetError))throw e;step=grid.step*2;setStatus({message:"Reducing preview resolution to fit device memory; export remains exact."});}
    }
   }catch(e){if(!signal.aborted)setStatus({message:"",error:e instanceof Error?e.message:"3D preview failed"});}
  })(),130);
  return ()=>{controller.abort();window.clearTimeout(timer);};
 },[source]);
 return status;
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
function ViewCanvas({status,frame,offset=0,grid=true,cameraKey=0}:{status:Status;frame:Vec3;offset?:number;grid?:boolean;cameraKey?:number}){
 const distance=Math.max(...frame)*1.5+5;
 const size=status.mesh?.size??frame;
 return <>
 <Canvas key={cameraKey} frameloop="demand" fallback={<p className="viewer-loading">3D needs WebGL. The exact export remains available.</p>} dpr={[1,1.5]} gl={{antialias:true,powerPreference:"high-performance",logarithmicDepthBuffer:true}} style={{width:"100%",height:"100%"}}>
  <color attach="background" args={["#9ed0ed"]}/><ambientLight intensity={1.3}/><directionalLight position={[12,22,8]} intensity={1.7}/><directionalLight position={[-12,10,-8]} intensity={.5}/>
  <PerspectiveCamera makeDefault position={[distance*.85,distance*.7,distance]} fov={44} near={.1} far={Math.max(2000,distance*10)}/>
  {status.mesh?<SceneMeshes mesh={status.mesh} offset={offset}/>:<mesh position={[0,offset,0]}><boxGeometry args={[...frame]}/><meshBasicMaterial color="#527a54" wireframe transparent opacity={.35}/></mesh>}
  {grid&&<Grid position={[0,offset-size[1]/2-.05,0]} args={[Math.max(frame[0],20),Math.max(frame[2],20)]} cellSize={Math.max(1,status.mesh?.step??1)} sectionSize={Math.max(10,(status.mesh?.step??1)*10)} cellColor="#739eaf" sectionColor="#678d9e" fadeDistance={distance*2.5} infiniteGrid/>}
  <OrbitControls makeDefault enableDamping minDistance={.3} maxDistance={distance*7}/>
 </Canvas>
 <div className="region-preview-status" role="status" aria-live="polite">
  {status.message&&<><b>{status.message}</b>{!status.mesh&&<span>Outline shows the selection extent, not generated terrain.</span>}</>}
  {status.error&&<b className="region-preview-error">{status.error}</b>}
  {status.grid&&<>{status.partial&&<b>Partial preview · more terrain is loading</b>}<b>{status.grid.step===1?"Block-resolution preview":`Whole-region overview · ${status.grid.step} blocks per voxel`}</b><span>{status.grid.step>1?"Coarse visual detail only; exports retain original blocks.": "Actual saved block coordinates; materials and some shapes are approximate."}</span>{status.grid.unreadable>0&&<span>{status.grid.unreadable.toLocaleString()} unreadable saved records omitted from preview.</span>}{!status.partial&&status.grid.savedPositions<status.grid.size[0]*status.grid.size[1]*status.grid.size[2]&&<span>Unstored positions remain empty in this preview.</span>}{status.mesh?.faces===0&&<span>No non-air blocks in this height range.</span>}</>}
 </div>
 </>;
}
export default function Viewer({structure,layer,range,grid=true,cameraKey=0}:{structure:Structure;layer?:number|null;range?:HeightRange;grid?:boolean;cameraKey?:number}){
 const low=layer!=null?layer:range?.[0]??0,high=layer!=null?layer:range?.[1]??structure.size[1]-1;
 const source=useMemo<GridSource>(()=>(signal,step)=>structurePreviewGrid(structure,low,high,signal,step),[structure,low,high]);
 const status=usePreview(source);
 return <ViewCanvas status={status} frame={structure.size} offset={(low+high+1-structure.size[1])/2} grid={grid} cameraKey={cameraKey}/>;
}
/** Opens the whole selected bounds in 3D directly. Resolution adapts to the
 * region's volume instead of imposing the native single-file size constraint. */
export function RegionViewer({dimension,bounds,crop,grid=true,cameraKey=0}:{dimension:WorldDimension;bounds:Bounds;crop:HeightRange;grid?:boolean;cameraKey?:number}){
 const low=crop[0],high=crop[1];
 const source=useMemo<GridSource>(()=>(signal,step,progress,partial)=>readPreviewGrid(dimension,{...bounds,minY:low,maxY:high},signal,progress,step,partial),[dimension,bounds,low,high]);
 const status=usePreview(source),frame:Vec3=[bounds.maxX-bounds.minX+1,bounds.maxY-bounds.minY+1,bounds.maxZ-bounds.minZ+1];
 return <ViewCanvas status={status} frame={frame} offset={(low+high-bounds.minY-bounds.maxY)/2} grid={grid} cameraKey={cameraKey}/>;
}
